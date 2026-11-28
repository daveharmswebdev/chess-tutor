/**
 * Game server entry point (#6, #7). Wires the real pieces into buildServer:
 * repertoire files (checked at startup), config/tutor.json, Stockfish (WASM, or native via
 * STOCKFISH_PATH), the Lichess explorer (or engine-only without LICHESS_TOKEN), SQLite, and
 * coaching: key-moment detection plus the tutor (Claude) when ANTHROPIC_API_KEY is set.
 *
 * Env: PORT (default 3001), DB_PATH (default <repo>/data/chess-tutor.sqlite, ":memory:" ok),
 * LICHESS_TOKEN (empty => engine-only bot), REPERTOIRE_DIR (default <repo>/repertoire),
 * HOST (default localhost: IPv4 and IPv6 loopback), LOG_LEVEL (default info).
 *
 * Deploy (#12, NFR-13, architecture §6.1):
 *   WEB_DIST  unset or empty => API only (local dev uses the Vite proxy). Otherwise the built
 *             apps/web served at / with an SPA fallback; a relative path resolves against the
 *             repository root. A missing directory or index.html stops the server at startup.
 *   GET /api/health  200 once Stockfish answers a depth-1 search (5 s cap) and the store is open.
 *   Game survival (#47, NFR-14): a deploy restarts the process. Games in progress are saved on
 *             every change and loaded again on startup (in buildServer); shutdown does not
 *             abandon them. DB_PATH must therefore be on the persistent disk.
 *
 * Coaching (#7, NFR-9):
 *   ANTHROPIC_API_KEY  unset or empty => coaching off ("Coaching is off: no API key is set."), the
 *                      game still works. Read by the Anthropic SDK; never logged.
 *   APP_ENV            default "development": picks the tutor model in config/models.json.
 *   TUTOR_PROMPT_PATH  default <repo>/prompts/tutor-system.v3.md; a missing file turns coaching
 *                      off with a reason, never a crash.
 * Usage stats (#60, FR-29, IR-10):
 *   OPS_STATS_TOKEN  unset or blank => GET /ops/daily-stats is off (404). Otherwise callers send
 *                    `authorization: Bearer <token>`. Never logged. Counts come from the usage
 *                    ledger in DB_PATH (schema v4), priced by config/models.json pricingPerMTok.
 * Demo games (#64, FR-28, IR-10):
 *   DEMO_TOKEN       unset or blank => every game is a player game. Otherwise POST /api/games with a
 *                    matching x-demo-token header starts a demo game (a wrong one: 403). Never logged.
 * Engine and deploy:
 *   ENGINE_THREADS     positive integer; overrides config's engine thread count (NFR-2, NFR-3).
 *   RENDER_GIT_COMMIT  set by Render: the commit /api/health reports and deploy.live records (#82).
 * Logs to Grafana Cloud (#81, IR-11, NFR-17): pino JSON on stdout always (see logger.ts).
 *   GRAFANA_LOKI_URL    Loki origin, e.g. https://logs-prod-XXX.grafana.net (any path is ignored).
 *   GRAFANA_LOKI_USER   Loki instance (tenant) ID, the basic-auth user.
 *   GRAFANA_LOKI_TOKEN  access-policy token with logs:write, the basic-auth password. Never logged.
 *                       All three set => the same lines also go to Loki (app="chess-tutor",
 *                       env=APP_ENV). None set => nothing is sent. Some set => one warning naming
 *                       the missing ones, nothing is sent. A failure to ship never stops the server.
 * Detection, attempt grading, the bot and the tutor's tools share the one Stockfish process
 * (one search at a time, queued). The server's analysis waits for the bot's search, and the
 * tutor's tool calls go through a per-game wrapper that submits one search at a time, after
 * the bot's (see games.ts), so at most one tutor search can be ahead of the bot (NFR-3).
 */
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { createSparringBot } from "@chess-tutor/chess-core";
import { createEngineFromEnv, type StockfishEngine } from "@chess-tutor/engine";
import { buildServer } from "./app.ts";
import {
  loadAnalysisSettings,
  loadAttemptToleranceCp,
  loadBotConfig,
  loadEngineThreads,
  loadKeyMomentThresholds,
  loadPricing,
  loadTutorConfig,
} from "./config.ts";
import { withEngineLog } from "./engine-log.ts";
import { createBotExplorer, type BotExplorerSetup } from "./explorer-env.ts";
import { logExplorerLookup } from "./explorer-log.ts";
import { createHealthProbe } from "./health.ts";
import { createLogger, loggerSetupFromEnv } from "./logger.ts";
import { createShutdown } from "./shutdown.ts";
import { resolveWebDist } from "./static.ts";
import { defaultRepertoireFiles, loadRepertoire, RepertoireLoadError } from "./repertoire.ts";
import { createSqliteGameStore, resolveDbPath, type GameStore } from "./store.ts";
import { NO_KEY_REASON, setupTutor, type TutorSetup } from "./tutor-setup.ts";

export const DEFAULT_PORT = 3001;
export const DEFAULT_PROMPT_PATH = fileURLToPath(new URL("../../../prompts/tutor-system.v3.md", import.meta.url));

function parsePort(value: string | undefined): number {
  if (value === undefined || value === "") return DEFAULT_PORT;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`PORT must be 0-65535 (got "${value}")`);
  return port;
}

async function main(): Promise<void> {
  const env = process.env;
  const port = parsePort(env["PORT"]);
  // IR-11, NFR-17 (#81): stdout, plus Grafana Loki when all three GRAFANA_LOKI_* vars are set.
  const { logger } = createLogger(loggerSetupFromEnv(env));

  // Repertoire first: a missing or broken file stops the server before anything starts.
  const repertoireDir = env["REPERTOIRE_DIR"];
  const repertoire = loadRepertoire(defaultRepertoireFiles(repertoireDir || undefined));
  const botConfig = loadBotConfig();
  const analysis = loadAnalysisSettings();
  const thresholds = loadKeyMomentThresholds();
  const attemptToleranceCp = loadAttemptToleranceCp();
  // Before the engine starts: a deploy without its web build fails here.
  const webDist = resolveWebDist(env["WEB_DIST"]);
  // IR-10, FR-28: unset or blank (after trimming) turns demo marking off.
  const demoToken = env["DEMO_TOKEN"]?.trim() ?? "";
  // IR-10, FR-29 (#60): unset or blank (after trimming) turns GET /ops/daily-stats off (404). Never logged.
  const opsStatsToken = env["OPS_STATS_TOKEN"]?.trim() ?? "";
  // Read at startup so a broken config/models.json stops the server, not the first stats call.
  const pricing = loadPricing();

  const dbPath = resolveDbPath(env);
  let store: GameStore | undefined;
  let explorer: BotExplorerSetup | undefined;
  let engine: StockfishEngine | undefined;
  try {
    store = createSqliteGameStore(dbPath);
    const threads = loadEngineThreads();
    engine = createEngineFromEnv(threads === undefined ? {} : { threads });
    const warnings: string[] = [];
    explorer = createBotExplorer({
      token: env["LICHESS_TOKEN"],
      dbPath,
      warn: (m) => warnings.push(m),
      // #104 (IR-8, NFR-17): one "explorer lookup" line per lookup; the event carries no token.
      onLookup: logExplorerLookup(logger),
    });
    const bot = createSparringBot({ explorer: explorer.explorer, engine, config: botConfig });

    const sharedEngine = engine;
    // #104 (NFR-2): one "engine analysis" line per key-moment analysis and per tutor tool call.
    const analyzer = withEngineLog(
      {
        analyze: (fen: string) =>
          sharedEngine.analyze(fen, { depth: analysis.depth, movetimeMs: analysis.movetimeCapMs, multiPv: analysis.multiPv }),
      },
      logger,
      "coaching",
    );
    const tutorEngine = withEngineLog(sharedEngine, logger, "tutor");
    const tutor = tutorFromEnv(env, { explorer, repertoire, warn: (m) => warnings.push(m) });

    const { app } = buildServer({
      bot,
      store,
      // engine: tool calls go through a per-game wrapper that yields to the bot (NFR-3).
      coaching: { analyzer, engine: tutorEngine, ...tutor, thresholds, attemptToleranceCp, repertoire },
      health: createHealthProbe({ engine, store }),
      ...(webDist ? { webDist } : {}),
      // Trimmed above (review 081): a value pasted with a trailing newline still matches the header.
      ...(demoToken ? { demoToken } : {}),
      // The SQLite store is also the usage ledger (IR-7); buildServer picks it up from `store`.
      ...(opsStatsToken ? { opsStatsToken } : {}),
      pricing,
      loggerInstance: logger,
    });
    for (const w of warnings) app.log.warn(w);
    if (tutor.offReason) app.log.warn(tutor.offReason);

    const [liveEngine, liveExplorer, liveStore] = [engine, explorer, store];
    const shutdown = createShutdown({
      app,
      resources: [
        { name: "engine", close: () => liveEngine.quit() },
        { name: "explorer cache", close: () => liveExplorer.close() },
        { name: "game store", close: () => liveStore.close() },
      ],
      log: app.log,
      exit: (code) => process.exit(code),
    });
    process.on("SIGINT", () => void shutdown("SIGINT"));
    process.on("SIGTERM", () => void shutdown("SIGTERM"));

    await app.listen({ port, host: env["HOST"] || "localhost" });
    app.log.info({ dbPath, engineOnly: explorer.engineOnly, coaching: tutor.tutor !== null, webDist }, "game server ready");
  } catch (err) {
    await engine?.quit();
    explorer?.close();
    store?.close();
    throw err;
  }
}

/** The tutor from the environment. Never throws: any problem turns coaching off with a reason. */
function tutorFromEnv(
  env: NodeJS.ProcessEnv,
  deps: {
    explorer: BotExplorerSetup;
    repertoire: ReturnType<typeof loadRepertoire>;
    warn: (message: string) => void;
  },
): TutorSetup {
  const apiKey = env["ANTHROPIC_API_KEY"];
  if (apiKey === undefined || apiKey.trim() === "") return { tutor: null, offReason: NO_KEY_REASON };
  try {
    return setupTutor({
      apiKey,
      promptPath: env["TUTOR_PROMPT_PATH"] || DEFAULT_PROMPT_PATH,
      makeClient: () => new Anthropic(),
      explorer: deps.explorer.tutorExplorer,
      repertoire: deps.repertoire,
      config: loadTutorConfig(env["APP_ENV"] || "development"),
    });
  } catch (err) {
    deps.warn(`tutor settings: ${err instanceof Error ? err.message : String(err)}`);
    return { tutor: null, offReason: "Coaching is off: the tutor settings could not be read." };
  }
}

main().catch((err: unknown) => {
  if (err instanceof RepertoireLoadError) {
    console.error(`Cannot start the server: ${err.message}`);
  } else {
    console.error("Cannot start the server:", err instanceof Error ? err.message : err);
  }
  process.exit(1);
});
