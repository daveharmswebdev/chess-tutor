import { afterEach, describe, expect, it, vi } from "vitest";
import type { Analysis } from "@chess-tutor/chess-core";
import { ENGINE_SLOW_MS, withEngineLog, type EngineLog } from "../src/engine-log.ts";
import { createBotExplorer, type BotExplorerSetup } from "../src/explorer-env.ts";
import { logExplorerLookup } from "../src/explorer-log.ts";

/*
 * #104: every engine analysis and explorer lookup the server runs gets a log line, so Grafana
 * shows whether Stockfish or Lichess is the slow part (NFR-2, IR-8, NFR-12, NFR-17, IR-11).
 */

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

interface Line {
  level: "debug" | "info" | "warn";
  obj: Record<string, unknown>;
  msg: string;
}

function captureLog(): EngineLog & { lines: Line[] } {
  const lines: Line[] = [];
  const at = (level: Line["level"]) => (obj: object, msg: string) => {
    lines.push({ level, obj: { ...(obj as Record<string, unknown>) }, msg });
  };
  return { lines, debug: at("debug"), info: at("info"), warn: at("warn") };
}

function analysis(timeMs: number): Analysis {
  return {
    fen: START,
    depth: 14,
    bestMove: "e2e4",
    timeMs,
    lines: [
      { moves: ["e2e4"], score: { kind: "cp", value: 30 } },
      { moves: ["d2d4"], score: { kind: "cp", value: 25 } },
    ],
  } as unknown as Analysis;
}

describe("withEngineLog (#104, NFR-2)", () => {
  it("logs a fast analysis at debug with ms, depth, multiPv and source, and no FEN", async () => {
    const log = captureLog();
    const result = analysis(420);
    const engine = withEngineLog({ analyze: async () => result }, log, "coaching");
    await expect(engine.analyze(START)).resolves.toBe(result);
    expect(log.lines).toEqual([
      { level: "debug", msg: "engine analysis", obj: { source: "coaching", ms: 420, depth: 14, multiPv: 2 } },
    ]);
    expect(log.lines[0]!.obj).not.toHaveProperty("fen");
  });

  it("logs an analysis over 1000 ms at info", async () => {
    expect(ENGINE_SLOW_MS).toBe(1000);
    const log = captureLog();
    const engine = withEngineLog({ analyze: async () => analysis(1001) }, log, "tutor");
    await engine.analyze(START);
    expect(log.lines).toEqual([
      { level: "info", msg: "engine analysis", obj: { source: "tutor", ms: 1001, depth: 14, multiPv: 2 } },
    ]);
  });

  it("logs exactly 1000 ms at debug (over, not at)", async () => {
    const log = captureLog();
    await withEngineLog({ analyze: async () => analysis(1000) }, log, "coaching").analyze(START);
    expect(log.lines[0]!.level).toBe("debug");
  });

  it("passes search options through unchanged, and none when none were given", async () => {
    const calls: unknown[][] = [];
    const engine = withEngineLog(
      {
        analyze: async (...args: [string, { depth?: number; multiPv?: number }?]) => {
          calls.push(args);
          return analysis(5);
        },
      },
      captureLog(),
      "tutor",
    );
    await engine.analyze(START, { depth: 12, multiPv: 3 });
    await engine.analyze(START);
    expect(calls).toEqual([[START, { depth: 12, multiPv: 3 }], [START]]);
  });

  it("logs a rejected analysis at warn with the FEN and rethrows the same error", async () => {
    const log = captureLog();
    const boom = new Error("engine crashed");
    const engine = withEngineLog({ analyze: async () => Promise.reject(boom) }, log, "coaching");
    await expect(engine.analyze(START)).rejects.toBe(boom);
    expect(log.lines).toEqual([
      { level: "warn", msg: "engine analysis failed", obj: { source: "coaching", fen: START, error: "engine crashed" } },
    ]);
  });

  it("turns a synchronous throw into a rejection with the same error, logged the same way", async () => {
    const log = captureLog();
    const boom = new Error("not ready");
    const engine = withEngineLog(
      {
        analyze: () => {
          throw boom;
        },
      },
      log,
      "tutor",
    );
    await expect(engine.analyze(START)).rejects.toBe(boom);
    expect(log.lines.map((l) => [l.level, l.msg])).toEqual([["warn", "engine analysis failed"]]);
  });

  it("a throwing logger never changes the analysis result", async () => {
    const result = analysis(5);
    const throwing: EngineLog = {
      debug: () => {
        throw new Error("log down");
      },
      info: () => {
        throw new Error("log down");
      },
      warn: () => {
        throw new Error("log down");
      },
    };
    await expect(withEngineLog({ analyze: async () => result }, throwing, "tutor").analyze(START)).resolves.toBe(result);
    const boom = new Error("engine crashed");
    await expect(
      withEngineLog({ analyze: async () => Promise.reject(boom) }, throwing, "tutor").analyze(START),
    ).rejects.toBe(boom);
  });
});

const TOKEN = "lip_secret-token-for-test-104";
const BODY = JSON.stringify({
  white: 10,
  draws: 2,
  black: 8,
  moves: [{ uci: "e2e4", san: "e4", averageRating: 1500, white: 10, draws: 2, black: 8, game: null, opening: null }],
  opening: null,
});
const OPTS = { ratings: [1000, 1200], speeds: ["blitz", "rapid"] };

describe("explorer lookup lines (#104, IR-8, NFR-12, NFR-17)", () => {
  let setup: BotExplorerSetup | undefined;
  afterEach(() => {
    setup?.close();
    setup = undefined;
    vi.unstubAllGlobals();
  });

  function explorerWith(respond: () => Response) {
    const log = captureLog();
    const warnings: string[] = [];
    vi.stubGlobal("fetch", async () => respond());
    setup = createBotExplorer({
      token: TOKEN,
      dbPath: ":memory:",
      warn: (m) => warnings.push(m),
      onLookup: logExplorerLookup(log),
    });
    return { log, warnings, explorer: setup.explorer };
  }

  function expectNoToken(lines: Line[], warnings: string[]) {
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(JSON.stringify(line)).not.toContain(TOKEN);
    for (const w of warnings) expect(w).not.toContain(TOKEN);
  }

  it("logs a 200 miss at info with cache, ms and status, then a cache hit at debug", async () => {
    const { log, warnings, explorer } = explorerWith(() => new Response(BODY));
    await explorer.lookup(START, OPTS);
    await explorer.lookup(START, OPTS);
    expect(log.lines).toHaveLength(2);
    const [miss, hit] = log.lines as [Line, Line];
    expect(miss).toMatchObject({ level: "info", msg: "explorer lookup", obj: { cache: "miss", status: 200 } });
    expect(typeof miss.obj["ms"]).toBe("number");
    expect(miss.obj).not.toHaveProperty("unavailable");
    expect(hit).toMatchObject({ level: "debug", msg: "explorer lookup", obj: { cache: "hit" } });
    expect(Object.keys(hit.obj).sort()).toEqual(["cache", "ms"]);
    expectNoToken(log.lines, warnings);
  });

  it("logs a 429 at warn with status, unavailable and backoffMs, then the cooldown", async () => {
    const { log, warnings, explorer } = explorerWith(
      () => new Response("", { status: 429, headers: { "Retry-After": "120" } }),
    );
    await explorer.lookup(START, OPTS);
    await explorer.lookup(START, OPTS);
    expect(log.lines).toHaveLength(2);
    const [limited, cooldown] = log.lines as [Line, Line];
    expect(limited).toMatchObject({
      level: "warn",
      msg: "explorer lookup",
      obj: { cache: "miss", status: 429, unavailable: "rate_limited", backoffMs: 120_000 },
    });
    // A cooldown still returns an unavailable result: warn, since unavailable is set.
    expect(cooldown).toMatchObject({ level: "warn", obj: { cache: "cooldown", unavailable: "rate_limited" } });
    expectNoToken(log.lines, warnings);
  });

  it("puts only the event's fields on the line, flat", () => {
    const log = captureLog();
    logExplorerLookup(log)({ cache: "shared", ms: 3 });
    logExplorerLookup(log)({ cache: "cooldown", ms: 0 });
    logExplorerLookup(log)({ cache: "miss", ms: 5000, unavailable: "timeout" });
    expect(log.lines).toEqual([
      { level: "debug", msg: "explorer lookup", obj: { cache: "shared", ms: 3 } },
      { level: "debug", msg: "explorer lookup", obj: { cache: "cooldown", ms: 0 } },
      { level: "warn", msg: "explorer lookup", obj: { cache: "miss", ms: 5000, unavailable: "timeout" } },
    ]);
  });

  it("the no-token stub never reports a lookup", async () => {
    const log = captureLog();
    setup = createBotExplorer({ token: undefined, dbPath: ":memory:", warn: () => {}, onLookup: logExplorerLookup(log) });
    await setup.explorer.lookup(START, OPTS);
    await setup.tutorExplorer.lookup(START, OPTS);
    expect(log.lines).toEqual([]);
  });
});
