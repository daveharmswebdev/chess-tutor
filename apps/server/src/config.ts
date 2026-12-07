import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { BotConfig, KeyMomentThresholds } from "@chess-tutor/chess-core";
import type { TutorConfig } from "@chess-tutor/tutor";

export const TUTOR_CONFIG_PATH = fileURLToPath(new URL("../../../config/tutor.json", import.meta.url));
export const MODELS_CONFIG_PATH = fileURLToPath(new URL("../../../config/models.json", import.meta.url));

interface TutorJson {
  engine?: { threads?: number; depth?: number; movetimeCapMs?: number; multiPv?: number };
  keyMoments?: KeyMomentThresholds;
  bot?: BotConfig;
  tutor?: { effort?: TutorConfig["effort"]; maxToolRounds?: number; attemptToleranceCp?: number };
  budget?: { monthlySoftCapUsd?: number };
}

function readConfig(path: string): TutorJson {
  return JSON.parse(readFileSync(path, "utf8")) as TutorJson;
}

/** The `bot` block of config/tutor.json (validated by createSparringBot). */
export function loadBotConfig(path: string = TUTOR_CONFIG_PATH): BotConfig {
  const bot = readConfig(path).bot;
  if (!bot) throw new Error(`no "bot" block in ${path}`);
  return bot;
}

/**
 * Engine thread count (NFR-2, NFR-3, #36). ENGINE_THREADS, when set and not blank, wins and
 * must be a positive integer (anything else throws, so a bad deploy fails at startup);
 * otherwise config/tutor.json `engine.threads`.
 */
export function loadEngineThreads(
  path: string = TUTOR_CONFIG_PATH,
  env: Record<string, string | undefined> = process.env,
): number | undefined {
  const raw = env.ENGINE_THREADS;
  if (raw !== undefined && raw.trim() !== "") {
    const value = raw.trim();
    const n = Number(value);
    if (!/^[1-9][0-9]*$/.test(value) || !Number.isSafeInteger(n)) {
      throw new Error(`ENGINE_THREADS must be a positive integer, got ${JSON.stringify(raw)}`);
    }
    return n;
  }
  return readConfig(path).engine?.threads;
}

/** Engine settings for the server's own analysis (key-moment detection, attempt grading). */
export interface AnalysisSettings {
  depth: number;
  movetimeCapMs: number;
  multiPv: number;
}

export function loadAnalysisSettings(path: string = TUTOR_CONFIG_PATH): AnalysisSettings {
  const e = readConfig(path).engine;
  if (!e || typeof e.depth !== "number" || typeof e.movetimeCapMs !== "number" || typeof e.multiPv !== "number") {
    throw new Error(`"engine" in ${path} needs depth, movetimeCapMs and multiPv`);
  }
  return { depth: e.depth, movetimeCapMs: e.movetimeCapMs, multiPv: e.multiPv };
}

/** config/tutor.json `keyMoments` (FR-6). */
export function loadKeyMomentThresholds(path: string = TUTOR_CONFIG_PATH): KeyMomentThresholds {
  const k = readConfig(path).keyMoments;
  const fields = ["blunderCp", "missedWinCp", "punishCp", "stillWinningCp"] as const;
  if (!k || fields.some((f) => typeof k[f] !== "number")) {
    throw new Error(`"keyMoments" in ${path} needs ${fields.join(", ")}`);
  }
  return { blunderCp: k.blunderCp, missedWinCp: k.missedWinCp, punishCp: k.punishCp, stillWinningCp: k.stillWinningCp };
}

/** config/tutor.json `tutor.attemptToleranceCp`: an attempt within this loss of the best move is correct. */
export function loadAttemptToleranceCp(path: string = TUTOR_CONFIG_PATH): number {
  const cp = readConfig(path).tutor?.attemptToleranceCp;
  if (typeof cp !== "number" || cp < 0) throw new Error(`"tutor.attemptToleranceCp" in ${path} must be a number >= 0`);
  return cp;
}

/**
 * config/tutor.json `budget.monthlySoftCapUsd` (NFR-4, #9): once a UTC month's Claude spend
 * reaches it, coaching is paused until the next month.
 */
export function loadMonthlyCapUsd(path: string = TUTOR_CONFIG_PATH): number {
  const usd = readConfig(path).budget?.monthlySoftCapUsd;
  if (typeof usd !== "number" || !Number.isFinite(usd) || usd <= 0) {
    throw new Error(`"budget.monthlySoftCapUsd" in ${path} must be a number > 0`);
  }
  return usd;
}

/** USD per million tokens for one model (config/models.json pricingPerMTok; NFR-5, FR-29). */
export interface ModelPrice {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/**
 * config/models.json `pricingPerMTok`, by model id. Entries that are not four numbers are left
 * out (their tokens are then counted at 0 spend, with a warning); a missing block is {}.
 */
export function loadPricing(path: string = MODELS_CONFIG_PATH): Record<string, ModelPrice> {
  const json = JSON.parse(readFileSync(path, "utf8")) as { pricingPerMTok?: Record<string, Partial<ModelPrice>> };
  const out: Record<string, ModelPrice> = {};
  for (const [model, p] of Object.entries(json.pricingPerMTok ?? {})) {
    const fields = [p?.input, p?.output, p?.cacheRead, p?.cacheWrite];
    if (fields.every((f) => typeof f === "number" && Number.isFinite(f) && f >= 0)) {
      out[model] = { input: p.input!, output: p.output!, cacheRead: p.cacheRead!, cacheWrite: p.cacheWrite! };
    }
  }
  return out;
}

const EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);

/**
 * The tutor's settings: model from config/models.json for `appEnv` (IR-9), effort and
 * maxToolRounds from config/tutor.json `tutor`, engine settings from `engine`, explorer
 * ratings and speeds from `bot`. Throws on a missing environment or a malformed block.
 */
export function loadTutorConfig(
  appEnv: string,
  paths: { tutor?: string; models?: string } = {},
): TutorConfig {
  const tutorPath = paths.tutor ?? TUTOR_CONFIG_PATH;
  const modelsPath = paths.models ?? MODELS_CONFIG_PATH;
  const models = JSON.parse(readFileSync(modelsPath, "utf8")) as Record<string, { tutor?: unknown } | undefined>;
  const model = models[appEnv]?.tutor;
  if (typeof model !== "string" || model === "") {
    throw new Error(`no tutor model for environment "${appEnv}" in ${modelsPath}`);
  }
  const json = readConfig(tutorPath);
  const t = json.tutor;
  if (!t || typeof t.effort !== "string" || !EFFORTS.has(t.effort) || typeof t.maxToolRounds !== "number") {
    throw new Error(`"tutor" in ${tutorPath} needs effort and maxToolRounds`);
  }
  const bot = loadBotConfig(tutorPath);
  return {
    model,
    effort: t.effort,
    maxToolRounds: t.maxToolRounds,
    engine: loadAnalysisSettings(tutorPath),
    explorer: { ratings: [...bot.explorerRatings], speeds: [...bot.explorerSpeeds] },
  };
}
