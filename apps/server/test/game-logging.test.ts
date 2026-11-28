import { afterEach, describe, expect, it, vi } from "vitest";
import { Chess } from "chess.js";
import type { BotMove, KeyMomentThresholds, SparringBot } from "@chess-tutor/chess-core";
import { createGameManager, type GameLog, type GameManager } from "../src/games.ts";
import { createSqliteGameStore, type GameStore } from "../src/store.ts";
import { createFakeAnalyzer, createFakeTutor, fenAfter, okOutcome, type FakeAnalyzer, type FakeTutor } from "./helpers.ts";

/*
 * The numbers behind each bot move and key-moment decision reach the log (#101, #102;
 * FR-2, FR-3, FR-4, FR-6, NFR-3, NFR-17, IR-11): flat fields, so a Loki "| json" filter can use them.
 */

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

/** Distinct values, so each kind's thresholdCp is visibly the right one. */
const THRESHOLDS: KeyMomentThresholds = { blunderCp: 100, missedWinCp: 120, punishCp: 140, stillWinningCp: 500 };

interface Line {
  level: "info" | "warn" | "error";
  obj: Record<string, unknown>;
  msg: string;
}

function captureLog(): GameLog & { lines: Line[]; byMsg(msg: string): Line[] } {
  const lines: Line[] = [];
  const at = (level: Line["level"]) => (obj: object, msg: string) => {
    lines.push({ level, obj: { ...(obj as Record<string, unknown>) }, msg });
  };
  return { lines, info: at("info"), warn: at("warn"), error: at("error"), byMsg: (msg) => lines.filter((l) => l.msg === msg) };
}

/** Plays the first legal move (or the next scripted one) with the metadata the test sets. */
function scriptedBot(script: string[] = []) {
  const queue = [...script];
  const state = {
    meta: { source: "engine", fallbackReason: "unavailable" } as Omit<BotMove, "uci" | "san">,
    /** Called inside chooseMove, before it resolves (to advance a fake clock). */
    during: () => {},
  };
  const bot: SparringBot = {
    async chooseMove(fen) {
      state.during();
      const legal = new Chess(fen).moves({ verbose: true });
      const next = queue.shift();
      const move = legal.find((m) => m.from + m.to + (m.promotion ?? "") === next) ?? legal[0]!;
      return { uci: move.from + move.to + (move.promotion ?? ""), san: move.san, ...state.meta };
    },
  };
  return { bot, state };
}

let store: GameStore;
let games: GameManager;
let log: ReturnType<typeof captureLog>;
let analyzer: FakeAnalyzer;
let tutor: FakeTutor;

function setup(opts: { script?: string[]; coaching?: boolean; repertoire?: unknown; strength?: number } = {}) {
  store = createSqliteGameStore(":memory:");
  log = captureLog();
  analyzer = createFakeAnalyzer();
  tutor = createFakeTutor();
  tutor.auto = () => okOutcome();
  const { bot, state } = scriptedBot(opts.script ?? ["e7e5", "b8c6"]);
  let n = 0;
  games = createGameManager({
    bot,
    store,
    log,
    newId: () => `g${++n}`,
    ...(opts.coaching
      ? {
          coaching: {
            analyzer,
            tutor,
            thresholds: THRESHOLDS,
            attemptToleranceCp: 50,
            ...(opts.repertoire ? { repertoire: opts.repertoire as never } : {}),
          },
        }
      : {}),
  });
  return state;
}

afterEach(() => {
  vi.restoreAllMocks();
  games?.close();
  store?.close();
});

async function playAndSettle(id: string, uci: string) {
  games.play(id, uci);
  await games.idle(id);
}

describe("bot move log line (#101: FR-2, FR-3, NFR-3)", () => {
  it("an explorer move carries strength, source and the explorer numbers as flat fields", async () => {
    const bot = setup();
    bot.meta = { source: "explorer", explorer: { games: 300, totalGames: 1000, share: 0.3 } };
    const { id } = games.create("w", { strength: 1600 });
    await playAndSettle(id, "e2e4");
    const [line] = log.byMsg("bot move");
    expect(line).toBeDefined();
    expect(line!.level).toBe("info");
    expect(line!.obj).toEqual({
      gameId: id,
      ms: expect.any(Number),
      source: "explorer",
      uci: "e7e5",
      san: "e5",
      strength: 1600,
      games: 300,
      totalGames: 1000,
      share: 0.3,
    });
  });

  it("an engine fallback move carries fallbackReason and no explorer or weakening fields", async () => {
    const bot = setup();
    bot.meta = { source: "engine", fallbackReason: "few_games" };
    const { id } = games.create("w");
    await playAndSettle(id, "e2e4");
    const [line] = log.byMsg("bot move");
    expect(line!.obj).toEqual({
      gameId: id,
      ms: expect.any(Number),
      source: "engine",
      uci: "e7e5",
      san: "e5",
      strength: 1400,
      fallbackReason: "few_games",
    });
  });

  it("a weakened engine move carries lossCp, blunder and candidates", async () => {
    const bot = setup();
    bot.meta = {
      source: "engine",
      fallbackReason: "no_moves",
      weakening: { lossCp: 240, blunder: true, candidates: 9, temperatureCp: 300, blunderRate: 0.2 },
    };
    const { id } = games.create("w", { strength: 800 });
    await playAndSettle(id, "e2e4");
    const [line] = log.byMsg("bot move");
    expect(line!.obj).toMatchObject({
      gameId: id,
      source: "engine",
      strength: 800,
      fallbackReason: "no_moves",
      lossCp: 240,
      blunder: true,
      candidates: 9,
    });
    expect(line!.obj).not.toHaveProperty("weakening");
  });

  it("a bot move over 2000 ms is logged at warn with the same msg and fields; 2000 ms exactly stays info", async () => {
    let clock = 1_000;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const bot = setup();
    bot.meta = { source: "engine", fallbackReason: "unavailable" };
    const { id } = games.create("w");

    bot.during = () => {
      clock += 2000;
    };
    await playAndSettle(id, "e2e4");
    bot.during = () => {
      clock += 2001;
    };
    await playAndSettle(id, "g1f3");

    const lines = log.byMsg("bot move");
    expect(lines.map((l) => [l.level, l.obj.ms])).toEqual([
      ["info", 2000],
      ["warn", 2001],
    ]);
    expect(lines[1]!.obj).toEqual({
      gameId: id,
      ms: 2001,
      source: "engine",
      uci: "b8c6",
      san: "Nc6",
      strength: 1400,
      fallbackReason: "unavailable",
    });
  });
});

describe("takeback log line (#101: FR-4)", () => {
  it("logs the number of plies undone", async () => {
    setup();
    const { id } = games.create("w");
    await playAndSettle(id, "e2e4");
    games.takeback(id);
    expect(log.byMsg("takeback").map((l) => [l.level, l.obj])).toEqual([["info", { gameId: id, plies: 2 }]]);
  });

  it("one ply when the bot has not replied (bot failed); nothing on a refused takeback", async () => {
    const bot = setup();
    const { id } = games.create("w");
    expect(() => games.takeback(id)).toThrow(); // 409: no player move yet
    expect(log.byMsg("takeback")).toEqual([]);
    bot.during = () => {
      throw new Error("engine down");
    };
    await playAndSettle(id, "e2e4");
    expect(log.byMsg("bot failed to choose a move")).toHaveLength(1);
    games.takeback(id);
    expect(() => games.takeback(id)).toThrow(); // 409: nothing left to take back
    expect(log.byMsg("takeback").map((l) => l.obj)).toEqual([{ gameId: id, plies: 1 }]);
  });
});

describe("key-moment detection log line (#102: FR-6, FR-7, NFR-17)", () => {
  const detection = (uci: string) => {
    const lines = log.byMsg("key-moment detection").filter((l) => l.obj.uci === uci);
    expect(lines).toHaveLength(1);
    return lines[0]!.obj;
  };

  it("player_blunder carries cpLoss and thresholdCp = blunderCp; the quiet reply carries its measured loss (#106)", async () => {
    setup({ coaching: true });
    analyzer.set(START, 0, "d2d4");
    analyzer.set(fenAfter(["e2e4"]), -300);
    analyzer.set(fenAfter(["e2e4", "e7e5"]), -300);
    const { id } = games.create("w");
    await playAndSettle(id, "e2e4");
    expect(detection("e2e4")).toEqual({
      gameId: id,
      uci: "e2e4",
      keyMoment: "player_blunder",
      by: "player",
      cpLoss: 300,
      thresholdCp: 100,
    });
    // #106: a quiet move now carries the detector's measured loss (0 here) and the bar it stayed under.
    expect(detection("e7e5")).toEqual({ gameId: id, uci: "e7e5", keyMoment: null, by: "bot", cpLoss: 0, thresholdCp: 140 });
  });

  it("a quiet player move carries the detector's cpLoss and thresholdCp = blunderCp (#106)", async () => {
    setup({ coaching: true });
    analyzer.set(START, 0, "d2d4");
    analyzer.set(fenAfter(["e2e4"]), -40); // e4 loses 40 for White: under blunderCp 100
    analyzer.set(fenAfter(["e2e4", "e7e5"]), -40); // the reply loses nothing
    const { id } = games.create("w");
    await playAndSettle(id, "e2e4");
    const obj = detection("e2e4");
    expect(obj).toEqual({ gameId: id, uci: "e2e4", keyMoment: null, by: "player", cpLoss: 40, thresholdCp: 100 });
    expect(JSON.stringify(obj)).not.toMatch(/\//); // NFR-17: no FEN
    expect(tutor.asks).toHaveLength(0); // FR-7: still quiet, the tutor is not asked
  });

  it("a quiet bot move carries the detector's cpLoss and thresholdCp = punishCp (#106)", async () => {
    setup({ coaching: true });
    analyzer.set(fenAfter(["e2e4", "e7e5"]), 60); // e5 loses 60 for Black: under punishCp 140
    const { id } = games.create("w");
    await playAndSettle(id, "e2e4");
    expect(detection("e7e5")).toEqual({ gameId: id, uci: "e7e5", keyMoment: null, by: "bot", cpLoss: 60, thresholdCp: 140 });
    expect(tutor.asks).toHaveLength(0);
  });

  it("a quiet move the detector could not measure carries neither cpLoss nor thresholdCp (#106)", async () => {
    setup({ coaching: true });
    const analyze = analyzer.analyze.bind(analyzer);
    // No lines for the start position: the detector has no best eval, so its lossCp is null.
    analyzer.analyze = async (fen) => (fen === START ? { ...(await analyze(fen)), lines: [] } : analyze(fen));
    const { id } = games.create("w");
    await playAndSettle(id, "e2e4");
    expect(detection("e2e4")).toEqual({ gameId: id, uci: "e2e4", keyMoment: null, by: "player" });
  });

  it("punish_opponent carries gainCp and thresholdCp = punishCp; missed_win carries gainCp and thresholdCp = missedWinCp", async () => {
    setup({ coaching: true });
    analyzer.set(fenAfter(["e2e4", "e7e5"]), 300, "d1h5"); // the bot's e5 loses 300: punish_opponent
    analyzer.set(fenAfter(["e2e4", "e7e5", "g1f3"]), 0); // the player misses it: missed_win
    const { id } = games.create("w");
    await playAndSettle(id, "e2e4");
    await playAndSettle(id, "g1f3");
    expect(detection("e7e5")).toEqual({
      gameId: id,
      uci: "e7e5",
      keyMoment: "punish_opponent",
      by: "bot",
      gainCp: 300,
      thresholdCp: 140,
    });
    expect(detection("g1f3")).toEqual({
      gameId: id,
      uci: "g1f3",
      keyMoment: "missed_win",
      by: "player",
      gainCp: 300,
      thresholdCp: 120,
    });
  });

  it("opponent_left_book carries the line name and expectedCount, no PGN, FEN or move list", async () => {
    const repertoire = {
      continuations: (history: string[]) =>
        history.join(" ") === "e2e4"
          ? {
              line: "Test line",
              moves: [
                { uci: "c7c5", san: "c5" },
                { uci: "e7e6", san: "e6" },
              ],
            }
          : null,
    };
    setup({ coaching: true, repertoire });
    const { id } = games.create("w");
    await playAndSettle(id, "e2e4");
    const obj = detection("e7e5");
    expect(obj).toEqual({
      gameId: id,
      uci: "e7e5",
      keyMoment: "opponent_left_book",
      by: "bot",
      line: "Test line",
      expectedCount: 2,
    });
    expect(JSON.stringify(obj)).not.toMatch(/c5|e6|\//);
  });
});
