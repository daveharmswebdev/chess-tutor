import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { FastifyInstance } from "fastify";
import { OPS_EVENT_CODES, type BotFallbackReason, type BotMove, type GameView, type OpsEvents, type SparringBot } from "@chess-tutor/chess-core";
import type { TutorUsage } from "@chess-tutor/tutor";
import { buildServer, DEMO_TOKEN_HEADER } from "../src/app.ts";
import type { GameManager } from "../src/games.ts";
import { runningCommit } from "../src/health.ts";
import { computeOpsEvents } from "../src/ops-events.ts";
import type { DailyStats, Pricing } from "../src/stats.ts";
import { createSqliteGameStore, SCHEMA_VERSION, type SqliteGameStore, type UsageEvent } from "../src/store.ts";
import { createFakeAnalyzer, createFakeBot, createFakeTutor, failOutcome, okOutcome, type FakeBot, type FakeTutor } from "./helpers.ts";

/*
 * GET /ops/events (#82: FR-31, NFR-15, FR-28, IR-10, IR-7): one UTC day's events from the fixed
 * code list, from SQLite, behind OPS_STATS_TOKEN, demo marked.
 */

const TOKEN = "ops-test-token-0123456789";
const DEMO = "demo-test-token";
const SONNET = "claude-sonnet-5-5";
const SHA_A = "0123456789abcdef0123456789abcdef01234567";
const SHA_B = "89abcdef0123456789abcdef0123456789abcdef";
const PRICING: Pricing = { [SONNET]: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 } };

/** NFR-15: the only keys each code may carry. */
const ALLOWED_KEYS: Record<(typeof OPS_EVENT_CODES)[number], string[]> = {
  "deploy.live": ["at", "code", "commit", "demo"],
  "tutor.reply": ["at", "code", "demo", "latencyMs"],
  "tutor.failed": ["at", "category", "code", "demo"],
  "explorer.unreachable": ["at", "code", "demo"],
};

let dir: string;
let dbPath: string;
let app: FastifyInstance;
let games: GameManager;
let store: SqliteGameStore;
let bot: FakeBot & { reason: BotFallbackReason | null };
let tutor: FakeTutor;
let clock: Date;
let logLines: string[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "chess-tutor-ops-events-"));
  dbPath = join(dir, "games.sqlite");
  clock = new Date("2026-11-15T12:00:00.000Z");
});

afterEach(async () => {
  await app?.close();
  try {
    store?.close();
  } catch {
    // already closed by the test
  }
  rmSync(dir, { recursive: true, force: true });
});

/** A fake bot whose moves carry `reason` as fallbackReason (null: an explorer move). */
function fallbackBot(): FakeBot & { reason: BotFallbackReason | null } {
  const inner = createFakeBot(["e7e5", "b8c6", "g8f6", "d7d6", "f8e7"]);
  const wrapped = Object.assign(inner, { reason: "few_games" as BotFallbackReason | null });
  const choose = inner.chooseMove.bind(inner);
  wrapped.chooseMove = async (fen, opts): Promise<BotMove> => {
    const m = await choose(fen, opts);
    if (wrapped.reason === null) return { uci: m.uci, san: m.san, source: "explorer", explorer: { games: 10, totalGames: 20, share: 0.5 } };
    return { uci: m.uci, san: m.san, source: "engine", fallbackReason: wrapped.reason };
  };
  return wrapped;
}

function setup(
  opts: { token?: string | undefined; commit?: string | null; engineOnly?: boolean; bot?: SparringBot } = {},
) {
  bot = fallbackBot();
  tutor = createFakeTutor();
  store = createSqliteGameStore(dbPath);
  let n = 0;
  logLines = [];
  const token = "token" in opts ? opts.token : TOKEN;
  ({ app, games } = buildServer({
    bot: opts.bot ?? bot,
    store,
    newId: () => `game-id-${++n}-${Math.random().toString(36).slice(2, 6)}`,
    now: () => clock,
    logger: { level: "trace", stream: { write: (line: string) => void logLines.push(line) } },
    demoToken: DEMO,
    coaching: { analyzer: createFakeAnalyzer(), tutor, model: SONNET },
    pricing: PRICING,
    commit: "commit" in opts ? opts.commit! : null,
    engineOnly: opts.engineOnly ?? false,
    ...(token === undefined ? {} : { opsStatsToken: token }),
  }));
}

async function events(query = "?date=2026-11-15", auth: string | null = `Bearer ${TOKEN}`) {
  const res = await app.inject({
    method: "GET",
    url: `/ops/events${query}`,
    headers: auth === null ? {} : { authorization: auth },
  });
  return { status: res.statusCode, body: res.json() as OpsEvents & { error?: string }, raw: res.body };
}

async function stats(query = "?date=2026-11-15") {
  const res = await app.inject({ method: "GET", url: `/ops/daily-stats${query}`, headers: { authorization: `Bearer ${TOKEN}` } });
  return res.json() as DailyStats;
}

async function newGame(source: "player" | "demo" = "player", color: "w" | "b" = "w"): Promise<GameView> {
  const res = await app.inject({
    method: "POST",
    url: "/api/games",
    payload: { playerColor: color },
    headers: source === "demo" ? { [DEMO_TOKEN_HEADER]: DEMO } : {},
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json() as GameView;
}

async function move(id: string, uci: string) {
  const res = await app.inject({ method: "POST", url: `/api/games/${id}/moves`, payload: { uci } });
  expect(res.statusCode, res.body).toBe(200);
  await games.idle(id);
}

const usage = (over: Partial<TutorUsage> = {}): TutorUsage => ({
  requests: 1,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadInputTokens: 0,
  cacheCreationInputTokens: 0,
  ...over,
});

async function hintWith(id: string, outcome: ReturnType<typeof okOutcome>) {
  const before = tutor.asks.length;
  const res = await app.inject({ method: "POST", url: `/api/games/${id}/tutor/hint` });
  expect(res.statusCode, res.body).toBe(202);
  const ask = await tutor.ask(before);
  ask.resolve(outcome);
  await new Promise((r) => setTimeout(r, 5));
}

function row(over: Partial<UsageEvent> = {}): UsageEvent {
  return {
    at: "2026-11-15T10:00:00.000Z",
    gameId: "g",
    source: "player",
    kind: "hint",
    ok: true,
    reason: null,
    ms: 100,
    requests: 1,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0,
    model: SONNET,
    ...over,
  };
}

const codes = (b: OpsEvents) => b.events.map((e) => e.code);

describe("GET /ops/events auth (IR-10)", () => {
  for (const token of [undefined, "", "   "]) {
    it(`OPS_STATS_TOKEN ${JSON.stringify(token)}: off, the usual JSON 404`, async () => {
      setup({ token });
      const res = await events();
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "no route GET /ops/events?date=2026-11-15" });
    });
  }

  it("no authorization header: 401", async () => {
    setup();
    const res = await events("", null);
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: expect.any(String) });
  });

  for (const [name, auth] of [
    ["a wrong token of the same length", `Bearer ${TOKEN.slice(0, -1)}X`],
    ["a shorter token", "Bearer ops"],
    ["no Bearer scheme", TOKEN],
    ["another scheme", `Basic ${TOKEN}`],
  ] as const) {
    it(`${name}: 401, and the token never appears in the reply or the log`, async () => {
      setup();
      const res = await events("", auth);
      expect(res.status).toBe(401);
      expect(res.raw).not.toContain(TOKEN);
      expect(logLines.join("\n")).not.toContain(TOKEN);
    });
  }

  it("the right token: 200 OpsEvents version 1", async () => {
    setup();
    const res = await events();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ version: 1, date: "2026-11-15", generatedAt: clock.toISOString(), events: [] });
  });

  it("auth is checked before the date (401, not 400)", async () => {
    setup();
    expect((await events("?date=abc", null)).status).toBe(401);
  });
});

describe("GET /ops/events date (same rules as /ops/daily-stats)", () => {
  for (const bad of ["2026-11-16", "2026-02-30", "abc", "", "2026-1-5"]) {
    it(`date=${JSON.stringify(bad)}: 400`, async () => {
      setup();
      const res = await events(`?date=${encodeURIComponent(bad)}`);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: expect.any(String) });
    });
  }

  it("omitted: yesterday (UTC)", async () => {
    setup();
    clock = new Date("2026-11-16T00:30:00.000Z");
    const res = await events("");
    expect(res.status).toBe(200);
    expect(res.body.date).toBe("2026-11-15");
  });
});

describe("tutor.reply and tutor.failed come from the usage ledger (decision 1)", () => {
  it("a reply -> tutor.reply with latencyMs; a failure -> tutor.failed with its category", async () => {
    setup();
    const g = await newGame();
    await hintWith(g.id, { ...okOutcome({ kind: "hint" }), usage: usage(), ms: 321 });
    clock = new Date("2026-11-15T12:01:00.000Z");
    await hintWith(g.id, { ...failOutcome("invalid_reply"), usage: usage() });
    const res = await events();
    expect(res.body.events).toEqual([
      { at: "2026-11-15T12:00:00.000Z", demo: false, code: "tutor.reply", latencyMs: 321 },
      { at: "2026-11-15T12:01:00.000Z", demo: false, code: "tutor.failed", category: "invalid_reply" },
    ]);
  });

  it("a cancelled ask and a bot failure make no event", async () => {
    setup();
    const g = await newGame("player", "b");
    await games.idle(g.id);
    await app.inject({ method: "POST", url: `/api/games/${g.id}/tutor/hint` });
    const ask = await tutor.ask(0);
    bot.failNext("engine crashed");
    await move(g.id, "e7e5"); // the player moves on: the ask is cancelled; the bot then fails
    ask.resolve({ ...failOutcome("api_unavailable", "aborted"), usage: usage() });
    await new Promise((r) => setTimeout(r, 5));
    const rows = store.usageBetween("2026-11-15T00:00:00.000Z", "2026-11-16T00:00:00.000Z");
    expect(rows.map((r) => [r.kind, r.reason]).sort()).toEqual([
      ["bot_failed", null],
      ["hint", "cancelled"],
    ]);
    expect((await events()).body.events).toEqual([]);
  });

  it("agrees with /ops/daily-stats for the same seeded day", async () => {
    setup();
    store.recordUsage(row({ at: "2026-11-15T01:00:00.000Z", ok: true, ms: 100 }));
    store.recordUsage(row({ at: "2026-11-15T02:00:00.000Z", ok: true, ms: 300, source: "demo" }));
    store.recordUsage(row({ at: "2026-11-15T03:00:00.000Z", ok: false, reason: "rate_limited" }));
    store.recordUsage(row({ at: "2026-11-15T04:00:00.000Z", ok: false, reason: "rate_limited", source: "demo" }));
    store.recordUsage(row({ at: "2026-11-15T05:00:00.000Z", ok: false, reason: "refusal" }));
    store.recordUsage(row({ at: "2026-11-15T06:00:00.000Z", ok: false, reason: "cancelled" }));
    store.recordUsage(row({ at: "2026-11-15T07:00:00.000Z", kind: "bot_failed", ok: false, reason: null, model: null }));
    store.recordUsage(row({ at: "2026-11-15T08:00:00.000Z", ok: false, reason: null }));
    const s = await stats();
    const e = (await events()).body.events;
    for (const source of ["player", "demo"] as const) {
      const mine = e.filter((x) => x.demo === (source === "demo"));
      expect(mine.filter((x) => x.code === "tutor.reply").length).toBe(s[source].tutorReplies);
      const failed: Record<string, number> = {};
      for (const x of mine) if (x.code === "tutor.failed") failed[x.category] = (failed[x.category] ?? 0) + 1;
      const { bot_failed: _bot, ...tutorErrors } = s[source].errors;
      expect(failed).toEqual(tutorErrors);
      const latencies = mine.flatMap((x) => (x.code === "tutor.reply" ? [x.latencyMs] : []));
      expect(latencies.length === 0 ? null : Math.max(...latencies)).toBe(s[source].tutorLatencyMs.p95);
    }
    expect(e.length).toBe(6);
  });
});

describe("deploy.live at startup (decision 3)", () => {
  const deploys = async () => (await events()).body.events.filter((e) => e.code === "deploy.live");

  it("a new commit: one deploy.live, demo false", async () => {
    setup({ commit: SHA_A });
    expect(await deploys()).toEqual([{ at: clock.toISOString(), demo: false, code: "deploy.live", commit: SHA_A }]);
  });

  it("a restart on the same commit: nothing new; a new commit after it: one more", async () => {
    setup({ commit: SHA_A });
    await app.close();
    store.close();
    clock = new Date("2026-11-15T13:00:00.000Z");
    setup({ commit: SHA_A });
    expect((await deploys()).map((e) => e.commit)).toEqual([SHA_A]);
    await app.close();
    store.close();
    clock = new Date("2026-11-15T14:00:00.000Z");
    setup({ commit: SHA_B });
    expect((await deploys()).map((e) => [e.at, e.commit])).toEqual([
      ["2026-11-15T12:00:00.000Z", SHA_A],
      ["2026-11-15T14:00:00.000Z", SHA_B],
    ]);
    // Back to A (a rollback) is a new deploy too: it differs from the latest stored one.
    await app.close();
    store.close();
    clock = new Date("2026-11-15T15:00:00.000Z");
    setup({ commit: SHA_A });
    expect((await deploys()).map((e) => e.commit)).toEqual([SHA_A, SHA_B, SHA_A]);
  });

  it("an unknown commit (local run): nothing", async () => {
    setup({ commit: null });
    expect(await deploys()).toEqual([]);
  });

  it("defaults to RENDER_GIT_COMMIT, trimmed, through the shared helper", async () => {
    const saved = process.env.RENDER_GIT_COMMIT;
    try {
      process.env.RENDER_GIT_COMMIT = `  ${SHA_B}\n`;
      expect(runningCommit()).toBe(SHA_B);
      bot = fallbackBot();
      tutor = createFakeTutor();
      store = createSqliteGameStore(dbPath);
      ({ app, games } = buildServer({ bot, store, now: () => clock, opsStatsToken: TOKEN, engineOnly: true }));
      expect((await deploys()).map((e) => e.commit)).toEqual([SHA_B]);
      process.env.RENDER_GIT_COMMIT = "  ";
      expect(runningCommit()).toBeNull();
    } finally {
      if (saved === undefined) delete process.env.RENDER_GIT_COMMIT;
      else process.env.RENDER_GIT_COMMIT = saved;
    }
  });

  it("a commit that is not a hex hash is not recorded (NFR-15: IDs only)", async () => {
    setup({ commit: "main; rm -rf" });
    expect(await deploys()).toEqual([]);
    expect(logLines.join("\n")).toContain("deploy.live");
  });

  it("a failed write logs a warning and the server still starts", async () => {
    store = createSqliteGameStore(dbPath);
    store.recordOpsEvent = () => {
      throw new Error("disk full");
    };
    logLines = [];
    ({ app, games } = buildServer({
      bot: fallbackBot(),
      store,
      now: () => clock,
      commit: SHA_A,
      engineOnly: true,
      logger: { level: "trace", stream: { write: (line: string) => void logLines.push(line) } },
    }));
    expect(logLines.join("\n")).toContain("could not record ops event");
    const res = await app.inject({ method: "POST", url: "/api/games", payload: { playerColor: "w" } });
    expect(res.statusCode).toBe(201);
  });
});

describe("explorer.unreachable (decision 4)", () => {
  const unreachable = async () => (await events()).body.events.filter((e) => e.code === "explorer.unreachable");

  for (const reason of ["unavailable", "lookup_failed"] as const) {
    it(`${reason}: once per game, however many moves fall back`, async () => {
      setup();
      bot.reason = reason;
      const g = await newGame();
      await move(g.id, "e2e4");
      await move(g.id, "d2d4");
      await move(g.id, "g1f3");
      expect(await unreachable()).toEqual([{ at: clock.toISOString(), demo: false, code: "explorer.unreachable" }]);
      const g2 = await newGame();
      await move(g2.id, "e2e4");
      expect((await unreachable()).length).toBe(2);
    });
  }

  for (const reason of ["few_games", "no_moves", "illegal_explorer_move", null] as const) {
    it(`${String(reason)}: no event`, async () => {
      setup();
      bot.reason = reason;
      const g = await newGame();
      await move(g.id, "e2e4");
      await move(g.id, "d2d4");
      expect(await unreachable()).toEqual([]);
    });
  }

  it("the no-token stub (engineOnly): never, it is configuration, not an outage", async () => {
    setup({ engineOnly: true });
    bot.reason = "unavailable";
    const g = await newGame();
    await move(g.id, "e2e4");
    expect(await unreachable()).toEqual([]);
  });

  it("the bot moving first (player Black) counts too", async () => {
    setup();
    bot.reason = "lookup_failed";
    const g = await newGame("player", "b");
    await games.idle(g.id);
    expect((await unreachable()).length).toBe(1);
  });

  it("a failed write logs a warning; the bot's move still arrives", async () => {
    setup();
    bot.reason = "unavailable";
    store.recordOpsEvent = () => {
      throw new Error("disk full");
    };
    const g = await newGame();
    await move(g.id, "e2e4");
    expect(games.view(g.id)!.moves.length).toBe(2);
    expect(logLines.join("\n")).toContain("could not record ops event");
  });
});

describe("demo marking (FR-28)", () => {
  it("demo games' events are demo true, player games' false, deploy.live false", async () => {
    setup({ commit: SHA_A });
    bot.reason = "unavailable";
    const tick = () => (clock = new Date(clock.getTime() + 1000));
    tick();
    const d = await newGame("demo");
    await move(d.id, "e2e4");
    tick();
    await hintWith(d.id, { ...okOutcome({ kind: "hint" }), usage: usage(), ms: 50 });
    tick();
    await hintWith(d.id, { ...failOutcome("refusal"), usage: usage() });
    tick();
    const p = await newGame("player");
    await move(p.id, "e2e4");
    tick();
    await hintWith(p.id, { ...okOutcome({ kind: "hint" }), usage: usage(), ms: 60 });
    const res = (await events()).body.events;
    expect(res.map((e) => [e.code, e.demo])).toEqual([
      ["deploy.live", false],
      ["explorer.unreachable", true],
      ["tutor.reply", true],
      ["tutor.failed", true],
      ["explorer.unreachable", false],
      ["tutor.reply", false],
    ]);
  });
});

describe("the day and the order", () => {
  it("other UTC days are left out, boundaries included; events in time order across both tables", async () => {
    setup();
    bot.reason = "unavailable";
    clock = new Date("2026-11-14T23:59:59.999Z");
    const a = await newGame();
    await move(a.id, "e2e4");
    await hintWith(a.id, { ...okOutcome({ kind: "hint" }), usage: usage(), ms: 1 });
    clock = new Date("2026-11-15T00:00:00.000Z");
    await hintWith(a.id, { ...okOutcome({ kind: "hint" }), usage: usage(), ms: 2 });
    clock = new Date("2026-11-15T09:00:00.000Z");
    const b = await newGame();
    await move(b.id, "e2e4");
    clock = new Date("2026-11-15T10:00:00.000Z");
    await hintWith(b.id, { ...failOutcome("max_tokens"), usage: usage() });
    clock = new Date("2026-11-16T00:00:00.000Z");
    const c = await newGame();
    await move(c.id, "e2e4");
    clock = new Date("2026-11-16T00:00:01.000Z");
    await hintWith(c.id, { ...okOutcome({ kind: "hint" }), usage: usage(), ms: 3 });
    clock = new Date("2026-11-16T08:00:00.000Z");
    const day15 = (await events("?date=2026-11-15")).body;
    expect(day15.events.map((e) => [e.at, e.code])).toEqual([
      ["2026-11-15T00:00:00.000Z", "tutor.reply"],
      ["2026-11-15T09:00:00.000Z", "explorer.unreachable"],
      ["2026-11-15T10:00:00.000Z", "tutor.failed"],
    ]);
    // Same millisecond on the 14th: the tie keeps the stable order (ledger rows, then stored events).
    expect(codes((await events("?date=2026-11-14")).body)).toEqual(["tutor.reply", "explorer.unreachable"]);
    expect(codes((await events("?date=2026-11-16")).body)).toEqual(["explorer.unreachable", "tutor.reply"]);
  });

  it("computeOpsEvents merges by time, ties stable (ledger rows first, then stored events, each in stored order)", () => {
    const out = computeOpsEvents({
      date: "2026-11-15",
      generatedAt: "2026-11-16T00:00:00.000Z",
      usage: [row({ at: "2026-11-15T02:00:00.000Z", ms: 1 }), row({ at: "2026-11-15T05:00:00.000Z", ms: 2 })],
      stored: [
        { at: "2026-11-15T01:00:00.000Z", code: "deploy.live", source: "player", commit: SHA_A },
        { at: "2026-11-15T02:00:00.000Z", code: "explorer.unreachable", source: "demo", commit: null },
        { at: "2026-11-15T06:00:00.000Z", code: "explorer.unreachable", source: "player", commit: null },
      ],
    });
    expect(out.events.map((e) => [e.at.slice(11, 13), e.code])).toEqual([
      ["01", "deploy.live"],
      ["02", "tutor.reply"],
      ["02", "explorer.unreachable"],
      ["05", "tutor.reply"],
      ["06", "explorer.unreachable"],
    ]);
  });
});

describe("NFR-15: fixed codes and an allowlist of keys per code", () => {
  it("every serialized event carries exactly its variant's keys, and no game id or text", async () => {
    setup({ commit: SHA_A });
    bot.reason = "unavailable";
    const g = await newGame();
    await move(g.id, "e2e4");
    await hintWith(g.id, { ...okOutcome({ kind: "hint", message: "Zanzibar-quokka" }), usage: usage(), ms: 5 });
    await hintWith(g.id, { ...failOutcome("invalid_reply", "Xylophone raw text"), usage: usage() });
    const res = await events();
    const parsed = JSON.parse(res.raw) as OpsEvents;
    expect(Object.keys(parsed).sort()).toEqual(["date", "events", "generatedAt", "version"]);
    expect(new Set(parsed.events.map((e) => e.code))).toEqual(new Set(OPS_EVENT_CODES));
    for (const e of parsed.events) {
      expect(OPS_EVENT_CODES).toContain(e.code);
      expect(Object.keys(e).sort(), e.code).toEqual(ALLOWED_KEYS[e.code]);
      expect(typeof e.at).toBe("string");
      expect(typeof e.demo).toBe("boolean");
    }
    for (const secret of [g.id, "game-id", "Zanzibar", "Xylophone", "e2e4", "hint"]) expect(res.raw).not.toContain(secret);
  });
});

describe("storage (IR-7) and the schema migration", () => {
  it("events survive a store reopen", async () => {
    setup({ commit: SHA_A });
    bot.reason = "lookup_failed";
    const g = await newGame("demo");
    await move(g.id, "e2e4");
    await hintWith(g.id, { ...okOutcome({ kind: "hint" }), usage: usage(), ms: 9 });
    const before = (await events()).body;
    expect(before.events.length).toBe(3);
    await app.close();
    store.close();
    setup({ commit: SHA_A });
    expect((await events()).body.events).toEqual(before.events);
  });

  it("schema version 6", () => {
    expect(SCHEMA_VERSION).toBe(6);
  });

  it("a v5 database migrates: its games and ledger keep working, and ops events can be stored", async () => {
    // A v5 database as the previous code wrote it.
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE games (id TEXT PRIMARY KEY, player_color TEXT NOT NULL CHECK (player_color IN ('w', 'b')),
        status TEXT NOT NULL, result TEXT NOT NULL, end_reason TEXT, pgn TEXT NOT NULL, created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL, state TEXT, source TEXT NOT NULL DEFAULT 'player' CHECK (source IN ('player', 'demo')),
        strength INTEGER);
      CREATE INDEX games_status ON games (status);
      CREATE TABLE usage_events (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, game_id TEXT,
        source TEXT NOT NULL CHECK (source IN ('player', 'demo')), kind TEXT NOT NULL, ok INTEGER NOT NULL CHECK (ok IN (0, 1)),
        reason TEXT, ms INTEGER NOT NULL, requests INTEGER NOT NULL, input_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL,
        cache_read_input_tokens INTEGER NOT NULL, cache_creation_input_tokens INTEGER NOT NULL, model TEXT);
      CREATE INDEX usage_events_at ON usage_events (at);
      INSERT INTO games VALUES ('old', 'w', 'finished', '1-0', 'resigned', '1. e4 1-0', '2026-11-15T01:00:00.000Z',
        '2026-11-15T01:10:00.000Z', NULL, 'demo', 1800);
      INSERT INTO usage_events (at, game_id, source, kind, ok, reason, ms, requests, input_tokens, output_tokens,
        cache_read_input_tokens, cache_creation_input_tokens, model)
        VALUES ('2026-11-15T01:05:00.000Z', 'old', 'demo', 'hint', 1, NULL, 77, 1, 0, 0, 0, 0, 'claude-sonnet-5-5');
      PRAGMA user_version = 5;
    `);
    db.close();
    setup({ commit: SHA_A });
    expect(store.get("old")).toMatchObject({ status: "finished", source: "demo", strength: 1800 });
    expect((await events()).body.events).toEqual([
      { at: "2026-11-15T01:05:00.000Z", demo: true, code: "tutor.reply", latencyMs: 77 },
      { at: "2026-11-15T12:00:00.000Z", demo: false, code: "deploy.live", commit: SHA_A },
    ]);
    await app.close();
    store.close();
    const check = new DatabaseSync(dbPath);
    expect(Number((check.prepare("PRAGMA user_version").get() as { user_version: number }).user_version)).toBe(6);
    const cols = check.prepare("PRAGMA table_info(ops_events)").all().map((c) => String(c["name"]));
    expect(cols.sort()).toEqual(["at", "code", "commit", "id", "source"]);
    // The table refuses codes outside its two (no free-text column either).
    expect(() => check.exec(`INSERT INTO ops_events (at, code, source) VALUES ('x', 'game.started', 'player')`)).toThrow();
    check.close();
  });
});
