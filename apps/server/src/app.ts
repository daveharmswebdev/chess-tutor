import Fastify, { type FastifyBaseLogger, type FastifyInstance, type FastifyReply, type FastifyRequest, type FastifyServerOptions } from "fastify";
import type { ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { relative, sep } from "node:path";
import fastifyStatic from "@fastify/static";
import type { ApiError, GameEvent, SparringBot } from "@chess-tutor/chess-core";
import type { CoachingDeps } from "./coaching.ts";
import { createGameManager, GameError, type GameManager } from "./games.ts";
import type { HealthProbe } from "./health.ts";
import { isValidStrength, STRENGTH_RANGE_MESSAGE } from "./strength.ts";
import { checkWebDist, isApiPath } from "./static.ts";
import { loadMonthlyCapUsd, loadPricing } from "./config.ts";
import { lichessTokenSet } from "./explorer-env.ts";
import { runningCommit } from "./health.ts";
import { opsEventsFromStore, recordDeployLive } from "./ops-events.ts";
import { dailyStatsFromLedger, parseStatsDate, type Pricing } from "./stats.ts";
import {
  isOpsEventLog,
  isUsageLedger,
  type GameSource,
  type GameStore,
  type OpsEventLog,
  type UsageLedger,
} from "./store.ts";

export type { CoachingDeps } from "./coaching.ts";

export interface ServerDeps {
  bot: SparringBot;
  store: GameStore;
  /**
   * Key-moment detection and the tutor (#7). Without it, GameView.tutor reports coaching off. With
   * it, GameView.tutor still reports coaching paused once the month's budget is used up (#9, NFR-4).
   */
  coaching?: CoachingDeps;
  newId?: () => string;
  now?: () => Date;
  /** Fastify logger option: false in tests, true or pino options in main. */
  logger?: FastifyServerOptions["logger"];
  /**
   * A prebuilt pino logger (main: createLogger, #81 IR-11, NFR-17). Takes the place of `logger`;
   * Fastify does not accept both. Unset in tests, so they keep logging off.
   */
  loggerInstance?: FastifyBaseLogger;
  /** SSE keep-alive comment interval. */
  keepAliveMs?: number;
  /** GET /api/health (NFR-13). Without it, health reports 503 "no health probe configured". */
  health?: HealthProbe;
  /**
   * Absolute directory of the built web app (see resolveWebDist). When set, it is served
   * at / with an SPA fallback to index.html for non-/api GETs. Must hold index.html.
   */
  webDist?: string;
  /**
   * DEMO_TOKEN (IR-10, FR-28, #64). When set (not blank), POST /api/games with a matching
   * `x-demo-token` header starts a demo game, and a wrong one is refused with 403. Unset or
   * blank: the header is ignored and every game is a player game. Never logged or stored.
   */
  demoToken?: string;
  /**
   * OPS_STATS_TOKEN (IR-10, FR-29, #60). When set (not blank after trimming), GET /ops/daily-stats
   * answers callers with `authorization: Bearer <token>`. Unset or blank: the route answers the
   * usual JSON 404. Never logged or returned.
   */
  opsStatsToken?: string;
  /**
   * The stored usage ledger (FR-29, NFR-5). Default: `store`, when it keeps one (the SQLite store
   * does). Without one, nothing is recorded, /ops/daily-stats answers 503 and there is no monthly
   * budget guard (#9).
   */
  ledger?: UsageLedger;
  /**
   * Prices per model for the stats' spendUsd and the budget guard. Default: config/models.json
   * pricingPerMTok, read at startup for the guard, else on first use.
   */
  pricing?: Pricing;
  /**
   * The month's Claude budget in USD (NFR-4, #9): once the ledger's spend reaches it, no new tutor
   * ask starts until the next UTC month. Default: config/tutor.json budget.monthlySoftCapUsd.
   */
  monthlyCapUsd?: number;
  /**
   * The stored ops events (#82, FR-31): deploy.live and explorer.unreachable. Default: `store`,
   * when it keeps them (the SQLite store does). Without them nothing is recorded and
   * /ops/events answers 503.
   */
  opsLog?: OpsEventLog;
  /**
   * The commit this process runs (deploy.live at startup, #82). Default: runningCommit()
   * (RENDER_GIT_COMMIT, the same value /api/health reports). Null: unknown, nothing recorded.
   */
  commit?: string | null;
  /**
   * True when the bot plays with the no-token explorer stub, so its "unavailable" fallbacks are
   * configuration, not an outage (no explorer.unreachable). Default: from LICHESS_TOKEN's presence
   * (lichessTokenSet, the same rule createBotExplorer uses).
   */
  engineOnly?: boolean;
}

export const DEMO_TOKEN_HEADER = "x-demo-token";

/**
 * True when an authorization header carries `Bearer <configured>` (IR-10). The scheme is
 * case-insensitive (RFC 7235), the token is not. The configured token must be non-blank
 * (trimmed). Constant-time comparison of equal-length buffers; unequal lengths do not match.
 */
export function bearerMatches(configured: string, header: string | string[] | undefined): boolean {
  const token = configured.trim();
  if (token === "" || typeof header !== "string") return false;
  const match = /^Bearer (.+)$/i.exec(header);
  if (!match) return false;
  const expected = Buffer.from(token, "utf8");
  const given = Buffer.from(match[1]!, "utf8");
  if (given.length !== expected.length) return false;
  return timingSafeEqual(given, expected);
}

/**
 * The source of a new game from its x-demo-token header (FR-28). Returns null for a header that
 * does not match a configured token. Constant-time comparison; unequal lengths do not match.
 * The configured token is trimmed (review 081): Node delivers header values trimmed, so a token
 * pasted with a trailing newline must still match. Blank after trimming means off.
 */
export function demoSource(configured: string | undefined, header: string | string[] | undefined): GameSource | null {
  const token = configured?.trim() ?? "";
  if (token === "") return "player";
  if (header === undefined) return "player";
  if (typeof header !== "string") return null;
  const expected = Buffer.from(token, "utf8");
  const given = Buffer.from(header, "utf8");
  if (given.length !== expected.length) return null;
  return timingSafeEqual(given, expected) ? "demo" : null;
}

const DEFAULT_KEEP_ALIVE_MS = 15_000;

function apiError(message: string): ApiError {
  return { error: message };
}

/**
 * True when a GET for `url` that matched no file should get index.html (NFR-13, #36): not
 * /api or /ops, not under /assets/, no dotfile segment, and a last segment with no file
 * extension. So /games/abc?x=1 falls back, while /assets/x.js, /missing.css and /.env are 404.
 */
export function isSpaRoute(url: string): boolean {
  if (isApiPath(url)) return false;
  const path = url.split(/[?#]/, 1)[0]!;
  if (path === "/assets" || path.startsWith("/assets/")) return false;
  const segments = path.split("/").map((s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  });
  if (segments.some((s) => s.startsWith("."))) return false;
  return !/\.[^.]+$/.test(segments.at(-1)!);
}

function sseMessage(event: GameEvent): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

/**
 * The game API (#6: FR-1, FR-4, FR-5, IR-5; #7: FR-7 to FR-12, NFR-9) over injected
 * dependencies, so tests use a fake bot, analyzer and tutor, and fastify.inject. On start,
 * the newest game of each source still playing in the store resumes (#47, #50: NFR-14). On close, games stay
 * saved as they are (not abandoned), tutor asks are aborted, and open event streams are
 * ended. The caller owns bot/engine and store lifetimes.
 */
export function buildServer(deps: ServerDeps): { app: FastifyInstance; games: GameManager } {
  const app: FastifyInstance = deps.loggerInstance
    ? Fastify({ loggerInstance: deps.loggerInstance })
    : Fastify({ logger: deps.logger ?? false });
  const ledger = deps.ledger ?? (isUsageLedger(deps.store) ? deps.store : undefined);
  const opsLog = deps.opsLog ?? (isOpsEventLog(deps.store) ? deps.store : undefined);
  const now = deps.now ?? (() => new Date());
  const engineOnly = deps.engineOnly ?? !lichessTokenSet(process.env["LICHESS_TOKEN"]);
  // deploy.live (#82, FR-31): once per new commit, before any game is loaded or served.
  if (opsLog) recordDeployLive(opsLog, deps.commit !== undefined ? deps.commit : runningCommit(), now(), app.log);
  let pricing: Pricing | undefined = deps.pricing;
  // The budget guard (#9, NFR-4) needs a ledger to count and a tutor to pause.
  const budget =
    ledger && deps.coaching?.tutor
      ? { capUsd: deps.monthlyCapUsd ?? loadMonthlyCapUsd(), pricing: (pricing ??= loadPricing()) }
      : undefined;
  const games = createGameManager({
    bot: deps.bot,
    store: deps.store,
    ...(deps.coaching ? { coaching: deps.coaching } : {}),
    ...(deps.newId ? { newId: deps.newId } : {}),
    ...(deps.now ? { now: deps.now } : {}),
    ...(ledger ? { ledger } : {}),
    ...(budget ? { budget } : {}),
    ...(opsLog ? { opsLog } : {}),
    explorerConfigured: !engineOnly,
    log: app.log,
  });
  const streams = new Set<ServerResponse>();

  // Accept an empty JSON body (e.g. POST /takeback sent with a JSON content type).
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) => {
    const text = String(body);
    if (text.trim() === "") return done(null, undefined);
    try {
      done(null, JSON.parse(text));
    } catch {
      const err = new Error("request body is not valid JSON") as Error & { statusCode: number };
      err.statusCode = 400;
      done(err, undefined);
    }
  });

  app.setErrorHandler((err: Error & { statusCode?: number }, request, reply) => {
    if (err instanceof GameError) return reply.status(err.statusCode).send(apiError(err.message));
    const status = err.statusCode ?? 500;
    if (status >= 500) {
      request.log.error({ err }, "request failed");
      return reply.status(500).send(apiError("internal server error"));
    }
    return reply.status(status).send(apiError(err.message));
  });

  // Static web build (architecture §6.1, NFR-13, #36): files at /, index.html for any other
  // non-/api GET or HEAD that looks like a client route (SPA fallback). /api/*, other methods,
  // missing files (under /assets/ or with an extension) and dotfiles keep the JSON 404.
  // Hashed /assets/* files are cached for a year; index.html must be revalidated.
  const webDist = deps.webDist;
  if (webDist !== undefined) {
    checkWebDist(webDist);
    void app.register(fastifyStatic, {
      root: webDist,
      dotfiles: "ignore",
      setHeaders: (reply, path) => {
        const rel = relative(webDist, path).split(sep);
        if (rel[0] === "assets" && rel.length > 1) {
          reply.header("cache-control", "public, max-age=31536000, immutable");
        } else if (rel.length === 1 && rel[0] === "index.html") {
          reply.header("cache-control", "no-cache");
        }
      },
    });
  }

  app.setNotFoundHandler((request, reply) => {
    const method = request.method;
    if (webDist !== undefined && (method === "GET" || method === "HEAD") && isSpaRoute(request.url)) {
      return reply.status(200).sendFile("index.html");
    }
    return reply.status(404).send(apiError(`no route ${method} ${request.url}`));
  });

  // Render calls this every 5 s (#100, IR-11): the route logs at warn, so a 200 writes no request
  // lines, and a 503 is one warn line with the probe's reason (server text, not player text,
  // NFR-17). The HEAD route Fastify derives from this one inherits the level.
  app.get("/api/health", { logLevel: "warn" }, async (request, reply) => {
    const status = deps.health ? await deps.health() : { ok: false as const, reason: "no health probe configured" };
    if (!status.ok) request.log.warn({ statusCode: 503, reason: status.reason }, "health check failed");
    return reply.status(status.ok ? 200 : 503).send(status);
  });

  // Daily usage counts for the ops dashboard (FR-29, #60; IR-10, NFR-15). Counts only.
  const opsToken = deps.opsStatsToken?.trim() ?? "";
  const warnedModels = new Set<string | null>();
  /**
   * The shared gate of the /ops routes (IR-10): 404 when OPS_STATS_TOKEN is off, 401 for a missing
   * or wrong bearer (constant time), 400 for a malformed or future date. Returns the UTC day, or
   * null once the error reply is sent.
   */
  function opsGate(request: FastifyRequest, reply: FastifyReply): { date: string } | null {
    if (opsToken === "") {
      void reply.status(404).send(apiError(`no route ${request.method} ${request.url}`));
      return null;
    }
    if (!bearerMatches(opsToken, request.headers.authorization)) {
      void reply.status(401).send(apiError("a valid bearer token is required"));
      return null;
    }
    const parsed = parseStatsDate((request.query as Record<string, unknown> | undefined)?.["date"], now());
    if ("error" in parsed) {
      void reply.status(400).send(apiError(parsed.error));
      return null;
    }
    return parsed;
  }

  // One UTC day's events from the fixed code list for the ops dashboard (#82: FR-31, NFR-15).
  app.get("/ops/events", async (request, reply) => {
    const parsed = opsGate(request, reply);
    if (!parsed) return reply;
    if (!ledger || !opsLog) return reply.status(503).send(apiError("the ops event store is not configured"));
    return reply.status(200).send(opsEventsFromStore(ledger, opsLog, { date: parsed.date, now: now() }));
  });

  app.get("/ops/daily-stats", async (request, reply) => {
    const parsed = opsGate(request, reply);
    if (!parsed) return reply;
    if (!ledger) return reply.status(503).send(apiError("the usage ledger is not configured"));
    pricing ??= loadPricing();
    return reply.status(200).send(
      dailyStatsFromLedger(ledger, {
        date: parsed.date,
        now: now(),
        pricing,
        warnUnknownModel: (model) => {
          if (warnedModels.has(model)) return;
          warnedModels.add(model);
          if (model === null) {
            request.log.warn("usage stats: rows with an unknown model (none recorded); their tokens count at 0 spend");
          } else {
            request.log.warn({ model }, "usage stats: no price for this model; its tokens count at 0 spend");
          }
        },
      }),
    );
  });

  app.post("/api/games", async (request, reply) => {
    const body = request.body as { playerColor?: unknown; strength?: unknown } | undefined;
    const color = body?.playerColor;
    if (color !== "w" && color !== "b") {
      throw new GameError(400, 'playerColor must be "w" or "b"');
    }
    // #84, FR-1: omitted means the default; anything else must be on the scale (null included).
    const strength = body?.strength;
    if (strength !== undefined && !isValidStrength(strength)) throw new GameError(400, STRENGTH_RANGE_MESSAGE);
    const source = demoSource(deps.demoToken, request.headers[DEMO_TOKEN_HEADER]);
    // A wrong token fails loudly (no game, nothing abandoned) rather than count as a player game.
    if (source === null) return reply.status(403).send(apiError("the demo token is not valid"));
    return reply.status(201).send(games.create(color, { source, ...(strength === undefined ? {} : { strength }) }));
  });

  app.get<{ Params: { id: string } }>("/api/games/:id", async (request) => {
    const view = games.view(request.params.id);
    if (!view) throw new GameError(404, `no game with id "${request.params.id}"`);
    return view;
  });

  app.post<{ Params: { id: string } }>("/api/games/:id/moves", async (request) => {
    const { id } = request.params;
    if (!games.view(id)) throw new GameError(404, `no game with id "${id}"`);
    const uci = (request.body as { uci?: unknown } | undefined)?.uci;
    if (typeof uci !== "string") throw new GameError(400, "uci must be a string such as \"e2e4\"");
    return games.play(id, uci);
  });

  app.post<{ Params: { id: string } }>("/api/games/:id/takeback", async (request) => games.takeback(request.params.id));

  app.post<{ Params: { id: string } }>("/api/games/:id/bot-retry", async (request) => games.botRetry(request.params.id));

  app.post<{ Params: { id: string } }>("/api/games/:id/resign", async (request) => games.resign(request.params.id));

  // Tutor (#7, FR-12). The hint reply arrives over SSE; reveal makes no Claude call.
  app.post<{ Params: { id: string } }>("/api/games/:id/tutor/hint", async (request, reply) => {
    games.hint(request.params.id);
    return reply.status(202).send({});
  });

  app.post<{ Params: { id: string } }>("/api/games/:id/tutor/reveal", async (request) => games.reveal(request.params.id));

  app.get<{ Params: { id: string } }>("/api/games/:id/events", (request, reply) => {
    const { id } = request.params;
    // The current state, and the bot's error while the game is bot-failed (#50). Subscribed below
    // in the same tick, so no event is lost or doubled.
    const first = games.snapshot(id);
    if (!first) {
      reply.status(404).send(apiError(`no game with id "${id}"`));
      return;
    }
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    for (const event of first) res.write(sseMessage(event));
    const unsubscribe = games.subscribe(id, (event) => res.write(sseMessage(event)));
    const keepAlive = setInterval(() => res.write(": keep-alive\n\n"), deps.keepAliveMs ?? DEFAULT_KEEP_ALIVE_MS);
    streams.add(res);
    const cleanup = () => {
      clearInterval(keepAlive);
      unsubscribe();
      streams.delete(res);
    };
    request.raw.on("close", cleanup);
    res.on("close", cleanup);
  });

  // Before the server stops accepting (#47, NFR-14): games in progress stay saved as they are
  // (not abandoned), tutor asks are aborted in memory only, and open streams are ended so
  // close() does not wait on them. The browser reconnects to the next process.
  app.addHook("preClose", async () => {
    games.close();
    for (const res of streams) res.end();
    streams.clear();
  });

  return { app, games };
}
