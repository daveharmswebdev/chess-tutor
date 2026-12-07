import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import type { Analysis, GameEvent, GameView } from "@chess-tutor/chess-core";
import { buildServer } from "../src/app.ts";
import type { GameManager } from "../src/games.ts";
import { createSqliteGameStore, type GameSource, type GameStore, type SavedGame } from "../src/store.ts";
import {
  createFakeAnalyzer,
  createFakeBot,
  createFakeTutor,
  eventCollector,
  fenAfter,
  okOutcome,
  ucis,
  type FakeAnalyzer,
  type FakeBot,
  type FakeTutor,
} from "./helpers.ts";

/*
 * Rare moments (#50: NFR-14, FR-8, FR-25, FR-28). Server "A" closes the way a deploy closes it
 * and server "B" starts on the same database file.
 */

const START = fenAfter([]);
const E4 = fenAfter(["e2e4"]);
const E4E5 = fenAfter(["e2e4", "e7e5"]);

interface Server {
  app: FastifyInstance;
  games: GameManager;
  store: GameStore;
  bot: FakeBot;
  analyzer: FakeAnalyzer;
  tutor: FakeTutor;
  /** Positions whose analysis never arrives on this server (until rejectHung). */
  hang: Set<string>;
  rejectHung(): void;
  /** Messages logged at error level. */
  errors: string[];
  close(): Promise<void>;
}

interface BootOptions {
  script?: string[];
  /** "noTutor": no API key, the engine still works; "none": no coaching dependencies at all. */
  coaching?: "on" | "noTutor" | "none";
  prepare?: (a: FakeAnalyzer, bot: FakeBot) => void;
  wrap?: (real: GameStore) => GameStore;
}

let dir: string;
let dbPath: string;
const open: Server[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "chess-tutor-rare-"));
  dbPath = join(dir, "games.sqlite");
});

afterEach(async () => {
  for (const s of open.splice(0)) await s.close();
  rmSync(dir, { recursive: true, force: true });
});

function boot(prefix: string, opts: BootOptions = {}): Server {
  const real = createSqliteGameStore(dbPath);
  const store = opts.wrap ? opts.wrap(real) : real;
  const bot = createFakeBot(opts.script ?? ["e7e5", "b8c6"]);
  const analyzer = createFakeAnalyzer();
  opts.prepare?.(analyzer, bot);
  const tutor = createFakeTutor();
  const hang = new Set<string>();
  const hung: ((err: Error) => void)[] = [];
  const gated = {
    analyze(fen: string): Promise<Analysis> {
      if (hang.has(fen)) return new Promise((_, reject) => hung.push(reject));
      return analyzer.analyze(fen);
    },
  };
  const errors: string[] = [];
  let n = 0;
  const mode = opts.coaching ?? "on";
  const { app, games } = buildServer({
    bot,
    store,
    newId: () => `${prefix}${++n}`,
    logger: {
      level: "error",
      stream: { write: (line: string) => void errors.push((JSON.parse(line) as { msg: string }).msg) },
    },
    ...(mode === "none" ? {} : { coaching: { analyzer: gated, tutor: mode === "on" ? tutor : null } }),
  });
  let closed = false;
  const s: Server = {
    app,
    games,
    store,
    bot,
    analyzer,
    tutor,
    hang,
    rejectHung: () => hung.splice(0).forEach((r) => r(new Error("engine stopped"))),
    errors,
    async close() {
      if (closed) return;
      closed = true;
      await app.close();
      real.close();
    },
  };
  open.push(s);
  return s;
}

async function post(s: Server, url: string, body?: unknown) {
  const res = await s.app.inject({ method: "POST", url, ...(body === undefined ? {} : { payload: body as object }) });
  return { status: res.statusCode, view: res.json() as GameView, raw: res.body };
}

async function newGame(s: Server, playerColor: "w" | "b" = "w") {
  const res = await post(s, "/api/games", { playerColor });
  expect(res.status, res.raw).toBe(201);
  const events = eventCollector();
  s.games.subscribe(res.view.id, events.push);
  return { id: res.view.id, events };
}

async function move(s: Server, id: string, uci: string) {
  const res = await post(s, `/api/games/${id}/moves`, { uci });
  expect(res.status, res.raw).toBe(200);
  return res.view;
}

const settle = () => new Promise((r) => setTimeout(r, 30));

function onDisk(id: string) {
  const fresh = createSqliteGameStore(dbPath);
  try {
    return fresh.get(id)!;
  } finally {
    fresh.close();
  }
}

interface Pending {
  ply: number;
  uci: string;
  ask: boolean;
}

interface SavedState {
  tutor: { ask: unknown; question: unknown; grading: unknown; detecting?: Pending[] };
}

const stateOf = (id: string) => JSON.parse(onDisk(id).state!) as SavedState;
const pendingOnDisk = (id: string) => stateOf(id).tutor.detecting;

/** Writes rows behind the server's back (or with none running). */
function seed(...rows: SavedGame[]) {
  const s = createSqliteGameStore(dbPath);
  for (const r of rows) s.save(r);
  s.close();
}

interface RowOptions {
  hour?: number;
  source?: GameSource;
  moves?: string[];
  tutor?: object;
  over?: Partial<SavedGame>;
}

/** A White player's game, playing, 1. e4 e5, created at `hour` o'clock. */
function row(id: string, o: RowOptions = {}): SavedGame {
  const at = `2026-11-20T${String(o.hour ?? 10).padStart(2, "0")}:00:00.000Z`;
  const moves = (o.moves ?? ["e2e4", "e7e5"]).map((uci, i) => ({ uci, by: i % 2 === 0 ? "player" : "bot" }));
  return {
    id,
    playerColor: "w",
    status: "playing",
    result: "*",
    endReason: null,
    pgn: "1. e4 e5 *",
    createdAt: at,
    updatedAt: at,
    state: JSON.stringify({ v: 1, moves, botThinking: false, tutor: { ask: null, question: null, shown: null, ...o.tutor } }),
    ...(o.source ? { source: o.source } : {}),
    ...o.over,
  };
}

/** 1. e4 loses 300 cp (d4 best): a player_blunder; e5 keeps it (quiet). */
function blunder(a: FakeAnalyzer) {
  a.set(START, 0, "d2d4");
  a.set(E4, -300);
  a.set(E4E5, -300);
}

const REVEAL = "d4 holds the centre.";
const question = {
  view: { id: "q1", kind: "player_blunder", message: "What did e4 leave?", arrows: [], attemptFen: START, canReveal: true },
  reveal: REVEAL,
  revealMove: "d2d4",
  bestMove: { uci: "d2d4", san: "d4", by: "player" },
};

/** 1. e4? e5 with the question answered by the tutor and open, on a live server. */
async function openQuestion(s: Server) {
  const { id, events } = await newGame(s);
  await move(s, id, "e2e4");
  (await s.tutor.ask(0)).resolve(okOutcome({ reveal: REVEAL, revealMove: "d2d4" }));
  await events.next("tutor_reply");
  await s.games.idle(id);
  return { id, events };
}

describe("(A) a detection in flight at shutdown is redone after the restart (NFR-14)", () => {
  it("the player's move: pending on disk with the acknowledged move, coached after the restart", async () => {
    const a = boot("a", { prepare: blunder });
    a.bot.hold();
    const { id } = await newGame(a);
    await move(a, id, "e2e4");
    expect(pendingOnDisk(id)).toEqual([{ ply: 0, uci: "e2e4", ask: true }]);
    await a.close();

    const b = boot("b", { prepare: blunder });
    const ask = await b.tutor.ask(0);
    expect(ask.request).toMatchObject({ kind: "key_moment", moment: { kind: "player_blunder" }, fen: E4, attemptFen: START, history: ["e2e4"] });
    await b.games.idle(id);
    expect(b.tutor.asks).toHaveLength(1);
    expect(pendingOnDisk(id)).toEqual([]);
  });

  it("is already in the save that announces the move (state, bot_move)", async () => {
    const a = boot("a");
    a.hang.add(START);
    const { id } = await newGame(a);
    const seen: Record<string, Pending[] | undefined> = {};
    a.games.subscribe(id, (e: GameEvent) => {
      seen[e.type] ??= pendingOnDisk(id);
    });
    await move(a, id, "e2e4");
    await settle();
    expect(seen["state"]).toEqual([{ ply: 0, uci: "e2e4", ask: true }]);
    expect(seen["bot_move"]).toEqual([
      { ply: 0, uci: "e2e4", ask: true },
      { ply: 1, uci: "e7e5", ask: true },
    ]);
  });

  const punish = (a: FakeAnalyzer) => a.set(E4E5, 400, "d2d4");

  it("the bot's move", async () => {
    const a = boot("a", { prepare: punish });
    a.hang.add(E4E5);
    const { id, events } = await newGame(a);
    await move(a, id, "e2e4");
    await events.next("bot_move");
    await settle();
    expect(pendingOnDisk(id)).toEqual([{ ply: 1, uci: "e7e5", ask: true }]);
    await a.close();

    const b = boot("b", { prepare: punish });
    const ask = await b.tutor.ask(0);
    expect(ask.request).toMatchObject({ moment: { kind: "punish_opponent" }, fen: E4E5, attemptFen: E4E5 });
    expect(b.analyzer.calls).toEqual([E4, E4E5]);
  });

  it("both pending: redone in order, and the player's lesson still outranks the bot's", async () => {
    const both = (a: FakeAnalyzer) => {
      a.set(START, 0, "d2d4");
      a.set(E4, -300);
      a.set(E4E5, 400, "d2d4");
    };
    const a = boot("a", { prepare: both });
    a.hang.add(START);
    const { id, events } = await newGame(a);
    await move(a, id, "e2e4");
    await events.next("bot_move");
    await a.close();
    expect(pendingOnDisk(id)!.map((p) => p.uci)).toEqual(["e2e4", "e7e5"]);

    const b = boot("b", { prepare: both });
    expect((await b.tutor.ask(0)).request).toMatchObject({ moment: { kind: "player_blunder" } });
    await b.games.idle(id);
    expect(b.analyzer.calls).toEqual([START, E4, E4E5]);
    expect(b.tutor.asks).toHaveLength(1);
    expect(pendingOnDisk(id)).toEqual([]);
  });

  it("the player's move pending and the bot still due: the bot's new move is detected after it", async () => {
    const a = boot("a");
    a.bot.hold();
    const { id } = await newGame(a);
    await move(a, id, "e2e4");
    await a.close();
    const b = boot("b", { prepare: punish });
    expect((await b.tutor.ask(0)).request).toMatchObject({ moment: { kind: "punish_opponent" }, fen: E4E5 });
    expect(b.analyzer.calls).toEqual([START, E4, E4E5]);
  });

  it("a hint asked for before the shutdown is kept (FR-8)", async () => {
    const a = boot("a", { prepare: punish });
    a.hang.add(START);
    const { id, events } = await newGame(a);
    await move(a, id, "e2e4");
    await events.next("bot_move");
    expect((await post(a, `/api/games/${id}/tutor/hint`)).status).toBe(202);
    await a.close();
    const b = boot("b", { prepare: punish });
    await b.games.idle(id);
    expect(b.tutor.asks.map((x) => x.request.kind)).toEqual(["hint"]);
  });

  it("a graded try is graded but not coached", async () => {
    const F3 = fenAfter(["f2f3"]);
    const prep = (a: FakeAnalyzer) => {
      blunder(a);
      a.set(F3, -500);
      a.set(fenAfter(["f2f3", "e7e5"]), -500);
    };
    const a = boot("a", { prepare: prep, script: ["e7e5", "e7e5"] });
    const { id, events } = await openQuestion(a);
    await post(a, `/api/games/${id}/takeback`);
    a.hang.add(F3);
    await move(a, id, "f2f3");
    await events.next("bot_move", 1);
    await a.close();
    expect(pendingOnDisk(id)![0]).toEqual({ ply: 0, uci: "f2f3", ask: false });

    const b = boot("b", { prepare: prep });
    await b.games.idle(id);
    expect(b.games.view(id)!.notes).toMatchObject([{ attempt: { correct: false, cpLoss: 500 } }]);
    expect(b.tutor.asks).toHaveLength(0);
    expect(pendingOnDisk(id)).toEqual([]);
  });

  it("taken back: the removed moves' entries are dropped", async () => {
    const a = boot("a", { prepare: blunder });
    a.hang.add(START);
    const { id, events } = await newGame(a);
    await move(a, id, "e2e4");
    await events.next("bot_move");
    await settle();
    await post(a, `/api/games/${id}/takeback`);
    expect(pendingOnDisk(id)).toEqual([]);
    await a.close();
    const b = boot("b", { prepare: blunder });
    await b.games.idle(id);
    expect(b.analyzer.calls).toEqual([]);
    expect(b.tutor.asks).toHaveLength(0);
  });

  it("saved entries that match no move, or are damaged, are ignored", async () => {
    seed(
      row("g", {
        tutor: {
          detecting: [null, 7, { ply: 0, uci: "d2d4", ask: true }, { ply: 9, uci: "e2e4", ask: true }, { ply: "0", uci: "e2e4", ask: true }],
        },
      }),
      row("d", { source: "demo", tutor: { detecting: "x" } }),
    );
    const b = boot("b", { prepare: blunder });
    await b.games.idle("g");
    expect(b.games.view("g")!.status).toBe("playing");
    expect(b.games.view("d")!.status).toBe("playing");
    expect(b.analyzer.calls).toEqual([]);
    expect(b.errors).toEqual([]);
  });

  it("a finished detection is not redone: quiet, failed, and coached (no second ask)", async () => {
    const a = boot("a", { prepare: blunder });
    const { id } = await openQuestion(a);
    expect(pendingOnDisk(id)).toEqual([]);
    a.hang.add(fenAfter(["e2e4", "e7e5", "g1f3"])); // its detection fails
    await move(a, id, "g1f3");
    await settle();
    a.rejectHung();
    await settle();
    a.rejectHung();
    await a.games.idle(id);
    expect(pendingOnDisk(id)).toEqual([]);
    await a.close();

    const b = boot("b", { prepare: blunder });
    await b.games.idle(id);
    await settle();
    expect(b.analyzer.calls).toEqual([]);
    expect(b.tutor.asks).toHaveLength(0);
  });

  it("an ask in flight is the only thing started again, and is made once", async () => {
    const a = boot("a", { prepare: blunder });
    const { id } = await newGame(a);
    await move(a, id, "e2e4");
    await a.tutor.ask(0);
    await a.games.idle(id);
    await a.close();
    const b = boot("b", { prepare: blunder });
    await b.games.idle(id);
    await settle();
    expect(b.tutor.asks).toHaveLength(1);
    expect(b.analyzer.calls).toEqual([]);
  });

  it("from the move to the reply, every saved state has the pending detection or the ask", async () => {
    const saved: SavedState[] = [];
    const a = boot("a", {
      prepare: blunder,
      wrap: (real) => ({
        ...real,
        save(g) {
          real.save(g);
          saved.push(JSON.parse(g.state!) as SavedState);
        },
      }),
    });
    const { id } = await newGame(a);
    saved.length = 0;
    await move(a, id, "e2e4");
    await a.tutor.ask(0);
    await a.games.idle(id);
    expect(saved.length).toBeGreaterThan(2);
    for (const s of saved) {
      const pending = s.tutor.detecting!.some((p) => p.uci === "e2e4");
      expect([pending, s.tutor.ask !== null].filter(Boolean)).toHaveLength(1);
    }
  });

  it("a detection that fails because of the shutdown stays pending", async () => {
    const a = boot("a", { prepare: blunder });
    a.hang.add(START);
    const { id, events } = await newGame(a);
    await move(a, id, "e2e4");
    await events.next("bot_move");
    await settle();
    await a.app.close();
    a.rejectHung();
    await settle();
    expect(pendingOnDisk(id)!.map((p) => p.ply)).toEqual([0, 1]);
  });

  for (const coaching of ["noTutor", "none"] as const) {
    it(`coaching off at the restart (${coaching}): dropped`, async () => {
      seed(row("g", { tutor: { detecting: [{ ply: 0, uci: "e2e4", ask: true }] } }));
      const b = boot("b", { coaching });
      await b.games.idle("g");
      expect(b.analyzer.calls).toEqual([]);
      expect(pendingOnDisk("g")).toEqual([]);
      await b.close();
      const c = boot("c", { prepare: blunder });
      await c.games.idle("g");
      expect(c.tutor.asks).toHaveLength(0);
    });
  }

  it("an old row without the field loads with none pending", async () => {
    seed(row("g"));
    const b = boot("b", { prepare: blunder, script: ["b8c6"] });
    await b.games.idle("g");
    expect(b.analyzer.calls).toEqual([]);
    await move(b, "g", "g1f3");
    await b.games.idle("g");
    expect(ucis(b.games.view("g")!)).toEqual(["e2e4", "e7e5", "g1f3", "b8c6"]);
  });

  it("a finished game has nothing pending", async () => {
    const a = boot("a", { prepare: blunder });
    a.hang.add(START);
    const { id } = await newGame(a);
    await move(a, id, "e2e4");
    await post(a, `/api/games/${id}/resign`);
    await a.close();
    expect(pendingOnDisk(id)).toEqual([]);
  });
});

describe("(B) a new event stream of a bot-failed game gets the error again", () => {
  /** Everything a new connection receives within 80 ms. */
  async function connect(s: Server, id: string): Promise<GameEvent[]> {
    if (!s.app.server.listening) await s.app.listen({ port: 0, host: "127.0.0.1" });
    const port = (s.app.server.address() as AddressInfo).port;
    const controller = new AbortController();
    const res = await fetch(`http://127.0.0.1:${port}/api/games/${id}/events`, { signal: controller.signal });
    const decoder = new TextDecoder();
    let text = "";
    const timer = setTimeout(() => controller.abort(), 80);
    try {
      for await (const chunk of res.body!) text += decoder.decode(chunk, { stream: true });
    } catch {
      // aborted: the connection would stay open otherwise
    }
    clearTimeout(timer);
    return [...text.matchAll(/^data: (.*)$/gm)].map((m) => JSON.parse(m[1]!) as GameEvent);
  }

  /** A game whose bot failed to answer 1. e4. */
  async function failed(s: Server) {
    const { id } = await newGame(s);
    s.bot.failNext("engine crashed");
    await move(s, id, "e2e4");
    await s.games.idle(id);
    return id;
  }

  it("state first, then error, each once, on every connection", async () => {
    const s = boot("a");
    const id = await failed(s);
    for (let i = 0; i < 2; i++) {
      const events = await connect(s, id);
      expect(events.map((e) => e.type)).toEqual(["state", "error"]);
      expect(events[0]).toMatchObject({ game: { id, botThinking: false } });
      expect(events[1]).toEqual({ type: "error", message: "The bot could not choose a move: engine crashed" });
    }
  });

  it("not once the retry succeeded, after a takeback or a resignation", async () => {
    const s = boot("a");
    const id = await failed(s);
    expect((await post(s, `/api/games/${id}/bot-retry`)).status).toBe(200);
    await s.games.idle(id);
    expect((await connect(s, id)).map((e) => e.type)).toEqual(["state"]);

    const id2 = await failed(s);
    await post(s, `/api/games/${id2}/takeback`);
    expect((await connect(s, id2)).map((e) => e.type)).toEqual(["state"]);

    const id3 = await failed(s);
    await post(s, `/api/games/${id3}/resign`);
    expect((await connect(s, id3)).map((e) => e.type)).toEqual(["state"]);
  });

  it("after a restart the bot is asked again; a new failure's message reaches a new connection", async () => {
    const a = boot("a");
    const id = await failed(a);
    await a.close();
    const b = boot("b", { prepare: (_, bot) => bot.failNext("still broken") });
    await b.games.idle(id);
    const events = await connect(b, id);
    expect(events.map((e) => e.type)).toEqual(["state", "error"]);
    expect(events[1]).toEqual({ type: "error", message: "The bot could not choose a move: still broken" });
  });
});

describe("(C) a try still being graded when its game ends is graded after a restart (NFR-14, FR-25)", () => {
  /** A question at START, taken back, and the try f2f3 hanging in grading. */
  async function tryHanging(s: Server) {
    const { id, events } = await openQuestion(s);
    await post(s, `/api/games/${id}/takeback`);
    s.hang.add(fenAfter(["f2f3"]));
    await move(s, id, "f2f3");
    await events.next("bot_move", 1);
    return id;
  }
  const prep = (a: FakeAnalyzer) => {
    blunder(a);
    a.set(fenAfter(["f2f3"]), -500);
  };
  const graded = { ply: 0, attempt: { move: { uci: "f2f3" }, correct: false, cpLoss: 500 }, reveal: REVEAL };

  it("resigned", async () => {
    const a = boot("a", { prepare: prep });
    const id = await tryHanging(a);
    await post(a, `/api/games/${id}/resign`);
    await a.close();
    expect(onDisk(id).pgn).not.toContain("{");

    const b = boot("b", { prepare: prep });
    const events = eventCollector();
    b.games.subscribe(id, events.push); // the same object as the grading
    expect(await events.next("state")).toMatchObject({ game: { status: "finished", notes: [graded] } });
    await b.games.idle(id);
    expect(b.bot.calls).toEqual([]);
    expect(b.tutor.asks).toHaveLength(0);
    expect(b.analyzer.calls).toEqual([START, fenAfter(["f2f3"])]);
    const disk = onDisk(id);
    expect(disk).toMatchObject({ status: "finished", result: "0-1", endReason: "resigned" });
    expect(disk.pgn).toContain(REVEAL);
    expect(stateOf(id).tutor.grading).toBeNull();
    await b.close();

    const c = boot("c", { prepare: prep });
    await settle();
    expect(c.analyzer.calls).toEqual([]);
    expect(c.games.view(id)!.notes).toMatchObject([graded]);
  });

  it("abandoned by a new game", async () => {
    const a = boot("a", { prepare: prep });
    const id = await tryHanging(a);
    const next = await newGame(a);
    await a.close();
    const b = boot("b", { prepare: prep });
    await b.games.idle(id);
    expect(b.games.view(id)).toMatchObject({ status: "abandoned", endReason: "abandoned", notes: [graded] });
    expect(onDisk(id)).toMatchObject({ status: "abandoned", result: "*", endReason: "abandoned" });
    expect(b.games.view(next.id)!.status).toBe("playing");
  });

  it("the try ended the game", async () => {
    // 1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6: the question is here and the try is Qxf7#.
    const before = ["e2e4", "e7e5", "f1c4", "b8c6", "d1h5", "g8f6"];
    const fen = fenAfter(before);
    const mate = { uci: "h5f7", san: "Qxf7#", by: "player" };
    const q = { ...question, view: { ...question.view, kind: "punish_opponent", attemptFen: fen }, bestMove: mate };
    seed(row("g", { moves: before, tutor: { question: q } }));
    const a = boot("a");
    a.hang.add(fen);
    expect(await move(a, "g", "h5f7")).toMatchObject({ status: "finished", result: "1-0" });
    await a.close();

    const b = boot("b", { prepare: (x) => x.set(fen, 900, "h5f7") });
    await b.games.idle("g");
    expect(b.games.view("g")!.notes).toMatchObject([{ questionId: "q1", ply: 6, attempt: { correct: true, cpLoss: 0 } }]);
    expect(onDisk("g")).toMatchObject({ status: "finished", result: "1-0", endReason: "checkmate" });
    expect(onDisk("g").pgn).toContain(REVEAL);
  });

  const pendingRow = (id: string, over: Partial<SavedGame> = {}, tutor: object = {}, moves = ["f2f3", "e7e5"]) =>
    row(id, {
      moves,
      tutor: { grading: { q: question, ply: 0, uci: "f2f3" }, ...tutor },
      over: { status: "finished", result: "0-1", endReason: "resigned", ...over },
    });

  it("no engine (coaching off): the note is added ungraded", async () => {
    seed(pendingRow("g"));
    const b = boot("b", { coaching: "none" });
    expect(b.games.view("g")!.notes).toMatchObject([{ questionId: "q1", ply: 0, attempt: null }]);
    expect(onDisk("g").pgn).toContain(REVEAL);
    expect(onDisk("g")).toMatchObject({ status: "finished", result: "0-1", endReason: "resigned" });
    expect(stateOf("g").tutor.grading).toBeNull();
  });

  it("no tutor but an engine: graded, as resume() does for a game in progress", async () => {
    seed(pendingRow("g"));
    const b = boot("b", { coaching: "noTutor", prepare: prep });
    await b.games.idle("g");
    expect(b.games.view("g")!.notes).toMatchObject([graded]);
    expect(onDisk("g").pgn).toContain(REVEAL);
  });

  it("nothing else resumes on an ended game: no bot, ask or detection", async () => {
    const F3 = fenAfter(["f2f3"]);
    const tutor = {
      ask: { kind: "hint", attemptFen: F3, request: { kind: "hint", fen: F3, history: ["f2f3"] } },
      detecting: [{ ply: 0, uci: "f2f3", ask: true }],
    };
    seed(pendingRow("g", {}, tutor, ["f2f3"])); // it is the bot's turn
    const b = boot("b", { prepare: prep });
    await b.games.idle("g");
    await settle();
    expect(b.games.view("g")!.notes).toMatchObject([graded]);
    expect(b.bot.calls).toEqual([]);
    expect(b.tutor.asks).toHaveLength(0);
    expect(b.games.view("g")!.tutor.thinking).toBe(false);
  });

  it("NULL and damaged rows beside it are left alone and stop nothing", async () => {
    const bad: [string, string | null][] = [
      ["a1", null],
      ["a2", "{not json"],
      ["a3", JSON.stringify({ v: 1, moves: [] })],
      ["a4", JSON.stringify({ v: 1, moves: [{ uci: "e1e8", by: "player" }], tutor: { grading: { q: question, ply: 0, uci: "e1e8" } } })],
      ["a5", JSON.stringify({ v: 1, moves: [{ uci: "f2f3", by: "player" }], tutor: { grading: { q: null, ply: 0, uci: "f2f3" } } })],
      ["a6", JSON.stringify({ v: 1, moves: [null], tutor: { grading: {} } })],
      ["a7", JSON.stringify([1])],
    ];
    seed(...bad.map(([id, state]) => pendingRow(id, { state })), pendingRow("z"));
    const before = bad.map(([id]) => onDisk(id));
    const b = boot("b", { prepare: prep });
    await b.games.idle("z");
    expect(b.games.view("z")!.notes).toMatchObject([graded]);
    expect(b.games.view("a1")!.status).toBe("finished");
    expect(b.games.view("a3")!.status).toBe("finished");
    expect(bad.map(([id]) => onDisk(id))).toEqual(before);
  });

  it("a failing store query at startup is logged; opening the game then grades it", async () => {
    seed(pendingRow("g"));
    const b = boot("b", {
      prepare: prep,
      wrap: (real) => ({
        ...real,
        listGrading() {
          throw new Error("database is locked");
        },
      }),
    });
    expect(b.errors).toHaveLength(1);
    expect(b.games.view("g")!.notes).toEqual([]);
    await b.games.idle("g");
    expect(b.games.view("g")!.notes).toMatchObject([graded]);
  });

  it("waits for the bot of the game in progress (NFR-3)", async () => {
    seed(pendingRow("g"), row("p", { moves: ["e2e4"] }));
    const b = boot("b", {
      prepare: (x, bot) => {
        prep(x);
        bot.hold();
      },
    });
    await settle();
    expect(b.bot.calls).toEqual([E4]);
    expect(b.analyzer.calls).toEqual([]);
    b.bot.release();
    await b.games.idle("g");
    expect(b.games.view("g")!.notes).toMatchObject([graded]);
  });
});

describe("(D) at most one playing game per source (NFR-14, FR-28)", () => {
  const damaged = (id: string, hour: number) =>
    row(id, { hour, over: { state: JSON.stringify({ v: 1, moves: [{ uci: "e1e8", by: "player" }], tutor: {} }) } });

  /** A store that lists no playing rows while `hidden.on`, so the server has not loaded them. */
  function hiding() {
    const hidden = { on: true };
    const wrap = (real: GameStore): GameStore => ({ ...real, listPlaying: () => (hidden.on ? [] : real.listPlaying()) });
    return { hidden, wrap };
  }

  it("two playing rows at startup: the newest resumes, the older ends as abandoned with its question as a note", async () => {
    seed(row("z", { hour: 9, moves: ["e2e4"], tutor: { question } }), row("a", { hour: 11 }));
    const b = boot("b");
    await b.games.idle("a");
    expect(b.games.view("a")!.status).toBe("playing");
    expect(b.games.view("z")).toMatchObject({ status: "abandoned", endReason: "abandoned", result: "*", notes: [{ questionId: "q1", attempt: null }] });
    expect(onDisk("z")).toMatchObject({ status: "abandoned", endReason: "abandoned" });
    expect(onDisk("z").pgn).toContain(REVEAL);
    expect(onDisk("a").status).toBe("playing");
    expect(b.bot.calls).toEqual([]); // z's bot was due, but z is over
  });

  it("an older row with a grade pending is abandoned and graded", async () => {
    seed(row("z", { hour: 9, tutor: { grading: { q: question, ply: 0, uci: "e2e4" } } }), row("a", { hour: 11 }));
    const b = boot("b", { prepare: blunder });
    await b.games.idle("z");
    expect(b.games.view("z")).toMatchObject({ status: "abandoned", notes: [{ attempt: { cpLoss: 300 } }] });
    expect(onDisk("z").status).toBe("abandoned");
    expect(stateOf("z").tutor.grading).toBeNull();
  });

  it("a demo row and a player row both stay, each the newest of its kind", async () => {
    seed(row("p1", { hour: 9 }), row("d1", { hour: 10, source: "demo" }), row("p2", { hour: 11 }), row("d2", { hour: 12, source: "demo" }));
    const b = boot("b");
    expect(["p1", "d1", "p2", "d2"].map((id) => b.games.view(id)!.status)).toEqual(["abandoned", "abandoned", "playing", "playing"]);
  });

  it("a damaged row is untouched and never counts as the newest", async () => {
    seed(row("g", { hour: 9 }), damaged("x", 12));
    const before = onDisk("x");
    const b = boot("b");
    expect(b.games.view("g")!.status).toBe("playing");
    expect(b.games.view("x")!.status).toBe("playing"); // read-only
    expect(b.games.view("g")!.status).toBe("playing");
    await newGame(b);
    expect(b.games.view("g")!.status).toBe("abandoned");
    expect(onDisk("x")).toEqual(before);
  });

  it("create: a playing row only in the store ends as abandoned; the other kind and a damaged row stay", async () => {
    const { hidden, wrap } = hiding();
    seed(row("p", { hour: 9, tutor: { question } }), row("d", { hour: 9, source: "demo" }), damaged("x", 8));
    const before = onDisk("x");
    const b = boot("b", { wrap });
    hidden.on = false;
    const { id } = await newGame(b);
    expect(onDisk("p")).toMatchObject({ status: "abandoned", endReason: "abandoned" });
    expect(onDisk("p").pgn).toContain(REVEAL);
    expect(onDisk("d").status).toBe("playing");
    expect(onDisk("x")).toEqual(before);
    expect(b.games.view(id)!.status).toBe("playing");
  });

  it("create: the new game stays even when a store-only row claims a later creation time", async () => {
    const { hidden, wrap } = hiding();
    seed(row("p", { over: { createdAt: "2999-01-01T00:00:00.000Z" } }));
    const b = boot("b", { wrap });
    hidden.on = false;
    const { id } = await newGame(b);
    expect(onDisk("p").status).toBe("abandoned");
    expect(b.games.view(id)!.status).toBe("playing");
  });

  it("create that cannot save: 500, and the store-only row stays playing", async () => {
    const { hidden, wrap } = hiding();
    seed(row("p", { hour: 9 }));
    const b = boot("b", {
      wrap: (real) => ({
        ...wrap(real),
        save() {
          throw new Error("disk full");
        },
      }),
    });
    hidden.on = false;
    expect((await post(b, "/api/games", { playerColor: "w" })).status).toBe(500);
    expect(onDisk("p").status).toBe("playing");
  });

  it("create with a failing store read: the new game starts, the live one ends, the failure is logged", async () => {
    let fail = false;
    const b = boot("b", {
      wrap: (real) => ({
        ...real,
        listPlaying() {
          if (fail) throw new Error("database is locked");
          return real.listPlaying();
        },
      }),
    });
    const first = await newGame(b);
    fail = true;
    const errors = b.errors.length;
    const { id } = await newGame(b);
    expect(b.games.view(id)!.status).toBe("playing");
    expect(b.games.view(first.id)!.status).toBe("abandoned");
    expect(b.errors.length).toBe(errors + 1);
    await move(b, id, "e2e4");
  });

  it("an old store-only row opened while a newer game is live ends; the live one goes on", async () => {
    const { hidden, wrap } = hiding();
    seed(row("p", { hour: 9, moves: ["e2e4"] }));
    const b = boot("b", { wrap });
    const { id } = await newGame(b); // it cannot see p
    hidden.on = false;
    const res = await b.app.inject({ method: "GET", url: "/api/games/p" });
    expect(res.json()).toMatchObject({ id: "p", status: "abandoned", endReason: "abandoned" });
    expect(onDisk("p").status).toBe("abandoned");
    expect(b.games.view(id)!.status).toBe("playing");
    expect(b.bot.calls).toEqual([]);
  });

  it("also when the playing rows cannot be listed at that moment", async () => {
    const state = { calls: 0 };
    seed(row("p", { hour: 9 }));
    const b = boot("b", {
      wrap: (real) => ({
        ...real,
        listPlaying() {
          if (state.calls++ < 2) return [];
          throw new Error("database is locked");
        },
      }),
    });
    const { id } = await newGame(b);
    expect((await post(b, "/api/games/p/moves", { uci: "g1f3" })).status).toBe(409);
    expect(onDisk("p").status).toBe("abandoned");
    expect(b.games.view(id)!.status).toBe("playing");
  });

  it("a store-only row newer than the live game resumes, and the live one ends with game_over", async () => {
    seed(row("old", { hour: 9 }));
    const b = boot("b");
    const events = eventCollector();
    b.games.subscribe("old", events.push);
    seed(row("new", { hour: 11, moves: ["e2e4"] }));
    expect(b.games.view("new")!.status).toBe("playing");
    await b.games.idle("new");
    expect(b.bot.calls).toEqual([E4]);
    expect(await events.next("game_over")).toMatchObject({ game: { id: "old", status: "abandoned" } });
    expect(onDisk("old").status).toBe("abandoned");
  });

  it("an old store-only row opened while a newer one is also only in the store", async () => {
    const { hidden, wrap } = hiding();
    seed(row("p1", { hour: 9 }), row("p2", { hour: 11 }));
    const b = boot("b", { wrap });
    hidden.on = false;
    expect(b.games.view("p1")!.status).toBe("abandoned");
    expect(b.games.view("p2")!.status).toBe("playing");
  });

  it("opening a store-only demo row leaves the live player game alone", async () => {
    const { wrap } = hiding();
    seed(row("d", { hour: 9, source: "demo" }));
    const b = boot("b", { wrap });
    const { id } = await newGame(b);
    expect(b.games.view("d")!.status).toBe("playing");
    expect(b.games.view(id)!.status).toBe("playing");
  });
});
