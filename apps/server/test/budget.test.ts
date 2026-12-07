import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import type { GameEvent, GameView } from "@chess-tutor/chess-core";
import type { TutorOutcome } from "@chess-tutor/tutor";
import { buildServer, DEMO_TOKEN_HEADER } from "../src/app.ts";
import { AUTH_REASON } from "../src/coaching.ts";
import { loadMonthlyCapUsd } from "../src/config.ts";
import { createGameManager, type GameManager } from "../src/games.ts";
import type { Pricing } from "../src/stats.ts";
import { createSqliteGameStore, type SqliteGameStore, type UsageEvent, type UsageLedger } from "../src/store.ts";
import {
  createFakeAnalyzer,
  createFakeBot,
  createFakeTutor,
  eventCollector,
  failOutcome,
  fenAfter,
  NO_USAGE,
  okOutcome,
  type FakeAnalyzer,
  type FakeBot,
  type FakeTutor,
} from "./helpers.ts";

/*
 * The monthly budget guard (#9: NFR-4, NFR-5, NFR-9). The test model costs $1 per million input
 * tokens, so a row of 25 million is exactly the $25 cap.
 */

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const MODEL = "test-model";
const PRICING: Pricing = { [MODEL]: { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 } };
const DEMO = "demo-test-token";
const REASON = "Coaching is paused: this month's $25 budget is used up. You can keep playing; coaching comes back on 1 December.";
const PAUSED = { available: false, reason: REASON };
const ON = { available: true, reason: null };
/** Scholar's mate: the player (White) wins after four moves. */
const MATE_BOT = ["e7e5", "b8c6", "g8f6"];
const MATE_PLAYER = ["e2e4", "d1h5", "f1c4", "h5f7"];

interface Server {
  app: FastifyInstance;
  games: GameManager;
  store: SqliteGameStore;
  bot: FakeBot;
  analyzer: FakeAnalyzer;
  tutor: FakeTutor;
  logs: Record<string, unknown>[];
  close(): Promise<void>;
}

interface BootOptions {
  prefix?: string;
  script?: string[];
  cap?: number;
  model?: string | null;
  noKey?: boolean;
  /** Wraps the store's ledger (to make it fail). */
  ledger?: (store: SqliteGameStore) => UsageLedger;
}

let dir: string;
let dbPath: string;
let clock: Date;
const open: Server[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "chess-tutor-budget-"));
  dbPath = join(dir, "games.sqlite");
  clock = new Date("2026-11-15T12:00:00.000Z");
});

afterEach(async () => {
  for (const s of open.splice(0)) await s.close();
  rmSync(dir, { recursive: true, force: true });
});

function boot(opts: BootOptions = {}): Server {
  const store = createSqliteGameStore(dbPath);
  const bot = createFakeBot(opts.script ?? MATE_BOT);
  const analyzer = createFakeAnalyzer();
  const tutor = createFakeTutor();
  const logs: Record<string, unknown>[] = [];
  let n = 0;
  const { app, games } = buildServer({
    bot,
    store,
    newId: () => `${opts.prefix ?? "g"}${++n}`,
    now: () => clock,
    logger: { level: "info", stream: { write: (line: string) => void logs.push(JSON.parse(line) as Record<string, unknown>) } },
    demoToken: DEMO,
    pricing: PRICING,
    monthlyCapUsd: opts.cap ?? 25,
    ...(opts.ledger ? { ledger: opts.ledger(store) } : {}),
    coaching: opts.noKey
      ? { analyzer, tutor: null, offReason: "Coaching is off: no API key is set." }
      : { analyzer, tutor, model: opts.model === undefined ? MODEL : opts.model },
  });
  let closed = false;
  const server: Server = {
    app,
    games,
    store,
    bot,
    analyzer,
    tutor,
    logs,
    async close() {
      if (closed) return;
      closed = true;
      await app.close();
      store.close();
    },
  };
  open.push(server);
  return server;
}

function spendRow(usd: number, over: Partial<UsageEvent> = {}): UsageEvent {
  return {
    at: "2026-11-10T10:00:00.000Z",
    gameId: "old",
    source: "player",
    kind: "hint",
    ok: true,
    reason: null,
    ms: 100,
    requests: 1,
    inputTokens: Math.round(usd * 1e6),
    outputTokens: 0,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0,
    model: MODEL,
    ...over,
  };
}

/** Puts rows in the database before a server starts. */
function seed(...rows: UsageEvent[]) {
  const store = createSqliteGameStore(dbPath);
  for (const r of rows) store.recordUsage(r);
  store.close();
}

function costing(usd: number, outcome: TutorOutcome = okOutcome({ reveal: "d4 was better.", revealMove: "d2d4" })): TutorOutcome {
  return { ...outcome, usage: { ...NO_USAGE, inputTokens: Math.round(usd * 1e6) } };
}

const ledgerOf = (store: SqliteGameStore): UsageLedger => ({
  recordUsage: (e) => store.recordUsage(e),
  usageBetween: (a, b) => store.usageBetween(a, b),
  gamesStartedBetween: (a, b) => store.gamesStartedBetween(a, b),
});

async function post(s: Server, url: string, body?: unknown) {
  const res = await s.app.inject({ method: "POST", url, ...(body === undefined ? {} : { payload: body as object }) });
  return { status: res.statusCode, body: res.json() as Record<string, unknown>, raw: res.body };
}

async function newGame(s: Server, source: "player" | "demo" = "player") {
  const res = await s.app.inject({
    method: "POST",
    url: "/api/games",
    payload: { playerColor: "w" },
    headers: source === "demo" ? { [DEMO_TOKEN_HEADER]: DEMO } : {},
  });
  expect(res.statusCode, res.body).toBe(201);
  const game = res.json() as GameView;
  const events = eventCollector();
  s.games.subscribe(game.id, events.push);
  return { id: game.id, game, events };
}

async function play(s: Server, id: string, uci: string): Promise<GameView> {
  const res = await post(s, `/api/games/${id}/moves`, { uci });
  expect(res.status, res.raw).toBe(200);
  await s.games.idle(id);
  return s.games.view(id)!;
}

const hint = (s: Server, id: string) => post(s, `/api/games/${id}/tutor/hint`);
const settle = () => new Promise((r) => setTimeout(r, 10));

/** 1. e4 loses 300 cp (d4 was best): a player_blunder. */
function scriptBlunder(s: Server) {
  s.analyzer.set(START, 0, "d2d4");
  s.analyzer.set(fenAfter(["e2e4"]), -300);
  s.analyzer.set(fenAfter(["e2e4", "e7e5"]), -300);
}

/** The "state" events after the first tutor_reply or tutor_failed. */
function statesAfterOutcome(events: GameEvent[]) {
  const i = events.findIndex((e) => e.type === "tutor_reply" || e.type === "tutor_failed");
  expect(i).toBeGreaterThanOrEqual(0);
  return events.slice(i + 1).filter((e) => e.type === "state");
}

/** A player game paused by its own blunder question (which cost the whole budget), taken back to START. */
async function pausedWithQuestion(s: Server) {
  scriptBlunder(s);
  const { id, events } = await newGame(s);
  await play(s, id, "e2e4");
  (await s.tutor.ask(0)).resolve(costing(25));
  const reply = await events.next("tutor_reply");
  if (reply.type !== "tutor_reply") throw new Error("unreachable");
  await s.games.idle(id);
  expect((await post(s, `/api/games/${id}/takeback`)).status).toBe(200);
  expect(s.games.view(id)!.tutor).toEqual({ ...PAUSED, thinking: false, question: reply.question, reveal: null });
  return { id, events, question: reply.question };
}

describe("the cap (NFR-4)", () => {
  it("below the cap: asks run", async () => {
    seed(spendRow(24.99));
    const s = boot();
    scriptBlunder(s);
    const { id, game } = await newGame(s);
    expect(game.tutor).toMatchObject(ON);
    await play(s, id, "e2e4");
    (await s.tutor.ask(0)).resolve(costing(0));
    await settle();
    expect((await hint(s, id)).status).toBe(202);
  });

  for (const [name, usd] of [["exactly at", 25], ["above", 40]] as const) {
    it(`${name} the cap: no tutor call, Hint is 503 with the reason, and the game plays to its end`, async () => {
      seed(spendRow(usd));
      const s = boot();
      scriptBlunder(s);
      const { id, game } = await newGame(s);
      expect(game.tutor).toEqual({ ...PAUSED, thinking: false, question: null, reveal: null });
      let view = game;
      for (const uci of MATE_PLAYER) {
        const res = await hint(s, id);
        expect(res.status).toBe(503);
        expect(res.body).toEqual({ error: REASON });
        view = await play(s, id, uci);
      }
      expect(view).toMatchObject({ status: "finished", result: "1-0", endReason: "checkmate", tutor: PAUSED });
      expect(s.tutor.asks).toHaveLength(0);
    });
  }

  it("many small rows that add up to the cap reach it (no floating-point shortfall)", async () => {
    seed(...Array.from({ length: 250 }, () => spendRow(0.1)));
    const s = boot();
    expect((await newGame(s)).game.tutor).toMatchObject(PAUSED);
  });

  it("takeback and resign work while paused", async () => {
    seed(spendRow(25));
    const s = boot();
    const { id } = await newGame(s);
    await play(s, id, "e2e4");
    expect((await post(s, `/api/games/${id}/takeback`)).status).toBe(200);
    expect((await post(s, `/api/games/${id}/resign`)).body).toMatchObject({ status: "finished", endReason: "resigned" });
  });

  it("demo, failed and cancelled rows count; bot failures cost nothing and need no price", async () => {
    seed(
      spendRow(10, { source: "demo" }),
      spendRow(10, { ok: false, reason: "rate_limited" }),
      spendRow(5, { ok: false, reason: "cancelled" }),
      spendRow(0, { kind: "bot_failed", ok: false, model: null }),
    );
    const s = boot();
    expect((await newGame(s)).game.tutor).toMatchObject(PAUSED);
    expect(s.logs.filter((l) => String(l["msg"]).startsWith("budget: "))).toEqual([]);
  });

  it("last month's and next month's rows do not count", async () => {
    seed(spendRow(40, { at: "2026-10-31T23:59:59.999Z" }), spendRow(40, { at: "2026-12-01T00:00:00.000Z" }));
    expect((await newGame(boot())).game.tutor).toMatchObject(ON);
  });

  it("the month's first instant counts", async () => {
    seed(spendRow(25, { at: "2026-11-01T00:00:00.000Z" }));
    expect((await newGame(boot())).game.tutor).toMatchObject(PAUSED);
  });

  it("a cap that is not a whole number of dollars is shown with cents", async () => {
    seed(spendRow(13));
    const s = boot({ cap: 12.5 });
    expect((await newGame(s)).game.tutor.reason).toContain("this month's $12.50 budget");
  });
});

describe("reaching the cap", () => {
  it("the ask that crosses it shows its reply, then every playing game gets state; another game's ask goes on", async () => {
    seed(spendRow(24));
    const s = boot({ script: ["e7e5", "e7e5"] });
    scriptBlunder(s);
    const ended = await newGame(s);
    const a = await newGame(s); // abandons `ended`
    const b = await newGame(s, "demo");
    await play(s, a.id, "e2e4");
    const askA = await s.tutor.ask(0);
    expect((await hint(s, b.id)).status).toBe(202);
    const askB = await s.tutor.ask(1);
    const [bBefore, endedBefore] = [b.events.events.length, ended.events.events.length];

    askA.resolve(costing(1));
    await a.events.next("tutor_reply");
    await settle();
    expect(statesAfterOutcome(a.events.events)).toMatchObject([
      { game: { id: a.id, tutor: { ...PAUSED, thinking: false, question: { kind: "player_blunder" } } } },
    ]);
    expect(b.events.events.slice(bBefore)).toMatchObject([{ type: "state", game: { id: b.id, tutor: { ...PAUSED, thinking: true } } }]);
    expect(ended.events.events).toHaveLength(endedBefore);
    expect(askB.signal?.aborted).toBe(false);

    // The running ask is shown too, and the crossing is announced and logged only once.
    askB.resolve(costing(3));
    await b.events.next("tutor_reply");
    await settle();
    expect(statesAfterOutcome(b.events.events)).toEqual([]);
    expect(s.games.view(b.id)!.tutor).toMatchObject({ ...PAUSED, question: { kind: "hint" } });
    expect(a.events.events.filter((e) => e.type === "tutor_reply" || e.type === "tutor_failed")).toHaveLength(1);
    const lines = s.logs.filter((l) => l["capUsd"] !== undefined);
    expect(lines).toMatchObject([{ spentUsd: 25, capUsd: 25 }]);
    expect((await hint(s, a.id)).status).toBe(503);
  });

  it("a failed ask that crosses it: one tutor_failed, then state", async () => {
    const s = boot();
    const { id, events } = await newGame(s);
    await hint(s, id);
    (await s.tutor.ask(0)).resolve(costing(25, failOutcome("rate_limited")));
    await events.next("tutor_failed");
    await settle();
    expect(statesAfterOutcome(events.events)).toMatchObject([{ game: { tutor: PAUSED } }]);
    expect(events.events.filter((e) => e.type === "tutor_failed" || e.type === "tutor_reply")).toHaveLength(1);
  });

  it("a reply the player moved past still counts, and the page is told", async () => {
    const s = boot();
    const { id, events } = await newGame(s);
    await hint(s, id);
    const ask = await s.tutor.ask(0);
    await play(s, id, "e2e4");
    expect(ask.signal?.aborted).toBe(true);
    ask.resolve(costing(25));
    await settle();
    expect(events.events.at(-1)).toMatchObject({ type: "state", game: { tutor: PAUSED } });
    expect(events.events.some((e) => e.type === "tutor_reply")).toBe(false);
  });

  it("a detection already running when the cap is reached asks nothing", async () => {
    const s = boot();
    scriptBlunder(s);
    const a = await newGame(s);
    const b = await newGame(s, "demo");
    await hint(s, b.id);
    s.analyzer.hold();
    await post(s, `/api/games/${a.id}/moves`, { uci: "e2e4" });
    await a.events.next("bot_move");
    (await s.tutor.ask(0)).resolve(costing(25));
    await b.events.next("tutor_reply");
    s.analyzer.release();
    await s.games.idle(a.id);
    expect(s.tutor.asks).toHaveLength(1);
    expect(JSON.parse(s.store.get(a.id)!.state!)).toMatchObject({ tutor: { detecting: [] } });
  });
});

describe("an open question while paused", () => {
  it("Show me, then the note when the player moves on", async () => {
    const s = boot();
    const { id, question } = await pausedWithQuestion(s);
    const res = await post(s, `/api/games/${id}/tutor/reveal`);
    expect(res).toMatchObject({ status: 200, body: { questionId: question.id, text: "d4 was better." } });
    expect(s.games.view(id)!.tutor).toMatchObject({ ...PAUSED, question, reveal: { text: "d4 was better." } });
    const view = await play(s, id, "g1f3");
    expect(view.notes).toMatchObject([{ questionId: question.id, reveal: "d4 was better.", bestMove: { uci: "d2d4" }, attempt: null }]);
  });

  it("a correct try", async () => {
    const s = boot();
    const { id, events, question } = await pausedWithQuestion(s);
    await play(s, id, "d2d4");
    expect(await events.next("tutor_attempt")).toMatchObject({ questionId: question.id, correct: true });
    expect(events.events.some((e) => e.type === "tutor_reveal")).toBe(false);
    expect(s.games.view(id)!.notes).toMatchObject([{ questionId: question.id, bestMove: { uci: "d2d4" }, attempt: { correct: true } }]);
    expect(s.tutor.asks).toHaveLength(1);
  });

  it("a wrong try", async () => {
    const s = boot();
    const { id, events, question } = await pausedWithQuestion(s);
    await play(s, id, "e2e4");
    expect(await events.next("tutor_attempt")).toMatchObject({ questionId: question.id, correct: false, cpLoss: 300 });
    expect(await events.next("tutor_reveal")).toMatchObject({ reveal: { text: "d4 was better." } });
    expect(s.games.view(id)!.notes).toMatchObject([
      { questionId: question.id, reveal: "d4 was better.", bestMove: { uci: "d2d4" }, attempt: { correct: false } },
    ]);
    expect(s.tutor.asks).toHaveLength(1);
  });

  it("is still there, and still graded, after a restart", async () => {
    const a = boot({ prefix: "a" });
    const { id, question } = await pausedWithQuestion(a);
    await a.close();
    const b = boot({ prefix: "b" });
    b.analyzer.set(START, 0, "d2d4");
    expect(b.games.view(id)!.tutor).toMatchObject({ ...PAUSED, question });
    const view = await play(b, id, "d2d4");
    expect(view.notes).toMatchObject([{ questionId: question.id, attempt: { correct: true } }]);
    expect(b.tutor.asks).toHaveLength(0);
  });
});

describe("the month", () => {
  it("coaching comes back when the next month starts, with no restart, and can pause again (December to January)", async () => {
    seed(spendRow(25));
    const s = boot();
    const { id } = await newGame(s);
    clock = new Date("2026-11-30T23:59:59.999Z");
    expect((await hint(s, id)).status).toBe(503);
    clock = new Date("2026-12-01T00:00:00.000Z");
    expect(s.games.view(id)!.tutor).toMatchObject(ON);
    expect((await hint(s, id)).status).toBe(202);
    (await s.tutor.ask(0)).resolve(costing(25));
    await settle();
    expect(s.games.view(id)!.tutor.reason).toBe(REASON.replace("1 December", "1 January"));
    clock = new Date("2027-01-01T00:00:00.000Z");
    expect(s.games.view(id)!.tutor).toMatchObject(ON);
  });

  it("an ask that ends in the new month counts there", async () => {
    seed(spendRow(24));
    const s = boot();
    const { id, events } = await newGame(s);
    await hint(s, id);
    const ask = await s.tutor.ask(0);
    clock = new Date("2026-12-01T00:00:01.000Z");
    ask.resolve(costing(2));
    await events.next("tutor_reply");
    expect(s.games.view(id)!.tutor).toMatchObject(ON);
  });

  it("the month is read from the ledger once, not for every view", async () => {
    let reads = 0;
    const s = boot({
      ledger: (store) => ({
        ...ledgerOf(store),
        usageBetween(a, b) {
          reads++;
          return store.usageBetween(a, b);
        },
      }),
    });
    const { id } = await newGame(s);
    await play(s, id, "e2e4");
    await hint(s, id);
    (await s.tutor.ask(0)).resolve(costing(1));
    await settle();
    s.games.view(id);
    expect(reads).toBe(1);
    clock = new Date("2026-12-01T00:00:00.000Z");
    s.games.view(id);
    s.games.view(id);
    expect(reads).toBe(2);
  });
});

describe("restart while paused", () => {
  it("stays paused, and a saved ask is not started again", async () => {
    const a = boot({ prefix: "a" });
    scriptBlunder(a);
    const { id } = await newGame(a);
    await play(a, id, "e2e4");
    await a.tutor.ask(0);
    await a.close();
    seed(spendRow(25));

    const b = boot({ prefix: "b", script: ["b8c6"] });
    expect(b.games.view(id)!.tutor).toEqual({ ...PAUSED, thinking: false, question: null, reveal: null });
    await b.games.idle(id);
    expect(b.tutor.asks).toHaveLength(0);
    expect(JSON.parse(b.store.get(id)!.state!)).toMatchObject({ tutor: { ask: null, detecting: [] } });
    expect((await play(b, id, "g1f3")).moves).toHaveLength(4);
  });

  it("spend recorded before the restart is counted after it", async () => {
    const a = boot({ prefix: "a" });
    const { id, events } = await newGame(a);
    await hint(a, id);
    (await a.tutor.ask(0)).resolve(costing(25));
    await events.next("tutor_reply");
    await a.close();
    const b = boot({ prefix: "b" });
    expect(b.games.view(id)!.tutor).toMatchObject({ ...PAUSED, question: { kind: "hint" } });
  });
});

describe("ledger and price trouble", () => {
  for (const model of ["mystery-model", null]) {
    it(`no price for model ${model}: adds 0, warned about once`, async () => {
      seed(spendRow(100, { model }), spendRow(100, { model }));
      const s = boot({ model });
      const { id, events } = await newGame(s);
      await hint(s, id);
      (await s.tutor.ask(0)).resolve(costing(100));
      await events.next("tutor_reply");
      expect(s.games.view(id)!.tutor).toMatchObject(ON);
      const warned = s.logs.filter((l) => String(l["msg"]).startsWith("budget: ") && l["model"] === model);
      expect(warned).toMatchObject([{ level: 40 }]);
    });
  }

  /** A ledger whose reads fail while `fail.reads` is true and whose writes fail while `fail.writes` is. */
  function flaky(fail: { reads: boolean; writes?: boolean }) {
    return (store: SqliteGameStore): UsageLedger => ({
      ...ledgerOf(store),
      recordUsage(e) {
        if (fail.writes) throw new Error("disk full");
        store.recordUsage(e);
      },
      usageBetween(a, b) {
        if (fail.reads) throw new Error("disk trouble");
        return store.usageBetween(a, b);
      },
    });
  }

  it("a failing read: a warning, coaching on, games play; a later check tries again", async () => {
    seed(spendRow(25));
    const fail = { reads: true };
    const s = boot({ ledger: flaky(fail) });
    const { id, game, events } = await newGame(s);
    expect(game.tutor).toMatchObject(ON);
    expect((await play(s, id, "e2e4")).moves).toHaveLength(2);
    expect(s.logs.filter((l) => String(l["msg"]).startsWith("budget: could not read"))).toMatchObject([{ level: 40 }]);
    fail.reads = false;
    const n = events.events.length;
    expect(await hint(s, id)).toMatchObject({ status: 503, body: { error: REASON } });
    await settle();
    // Found out late: the page is told, as at a crossing.
    expect(events.events.slice(n)).toMatchObject([{ type: "state", game: { tutor: PAUSED } }]);
    expect(s.logs.filter((l) => l["capUsd"] !== undefined)).toHaveLength(1);
  });

  it("a failing read never stops a saved game resuming at startup", async () => {
    const a = boot({ prefix: "a" });
    const { id } = await newGame(a);
    await play(a, id, "e2e4");
    await a.close();
    const b = boot({ prefix: "b", ledger: flaky({ reads: true }) });
    expect(b.games.view(id)).toMatchObject({ status: "playing", tutor: ON });
    expect((await play(b, id, "g1f3")).moves).toHaveLength(4);
  });

  it("reads that fail and recover in the middle of a move leave no detection waiting for ever", async () => {
    seed(spendRow(25));
    // Wherever in the create-and-move sequence the reads recover.
    for (let failures = 1; failures <= 12; failures++) {
      let left = failures;
      const s = boot({
        prefix: `f${failures}-`,
        ledger: (store) => ({
          ...ledgerOf(store),
          usageBetween(a, b) {
            if (left-- > 0) throw new Error("disk trouble");
            return store.usageBetween(a, b);
          },
        }),
      });
      const { id } = await newGame(s);
      await play(s, id, "e2e4");
      await settle();
      expect(JSON.parse(s.store.get(id)!.state!), `${failures} failures`).toMatchObject({ tutor: { detecting: [] } });
      await s.close();
    }
  });

  it("the read recovers just as an ask is recorded: its row counts once", async () => {
    const fail = { reads: true };
    const s = boot({ ledger: flaky(fail) });
    const { id, events } = await newGame(s);
    await hint(s, id);
    fail.reads = false;
    (await s.tutor.ask(0)).resolve(costing(13));
    await events.next("tutor_reply");
    expect(s.games.view(id)!.tutor).toMatchObject(ON); // 26 if it were counted twice
  });

  for (const recovers of [false, true]) {
    it(`a row written while reads fail counts once${recovers ? ", after they recover" : ""}`, async () => {
      const fail = { reads: true };
      const s = boot({ ledger: flaky(fail) });
      const { id, events } = await newGame(s);
      await hint(s, id);
      (await s.tutor.ask(0)).resolve(costing(13));
      await events.next("tutor_reply");
      fail.reads = !recovers;
      expect(s.games.view(id)!.tutor).toMatchObject(ON);
      await hint(s, id);
      (await s.tutor.ask(1)).resolve(costing(12));
      await settle();
      expect(s.games.view(id)!.tutor).toMatchObject(PAUSED);
    });
  }

  for (const reads of [false, true]) {
    it(`a failing write still counts${reads ? ", also when the month is read only later" : ""}`, async () => {
      seed(spendRow(5));
      const fail = { reads, writes: true };
      const s = boot({ ledger: flaky(fail) });
      const { id, events } = await newGame(s);
      await hint(s, id);
      (await s.tutor.ask(0)).resolve(costing(20));
      await events.next("tutor_reply");
      fail.reads = false;
      expect(s.games.view(id)!.tutor).toMatchObject(PAUSED);
      await settle();
      expect(events.events.at(-1)).toMatchObject({ type: "state", game: { tutor: PAUSED } });
    });
  }
});

describe("when there is something else to say, or no guard", () => {
  it("no key: its reason wins over the budget", async () => {
    seed(spendRow(25));
    const s = boot({ noKey: true });
    const { id, game } = await newGame(s);
    expect(game.tutor).toMatchObject({ available: false, reason: "Coaching is off: no API key is set." });
    expect((await hint(s, id)).body).toEqual({ error: "Coaching is off: no API key is set." });
  });

  it("a rejected key: its reason wins, also when that ask crosses the cap and after the month", async () => {
    const s = boot();
    const { id, events } = await newGame(s);
    await hint(s, id);
    (await s.tutor.ask(0)).resolve(costing(25, failOutcome("auth")));
    await events.next("tutor_failed");
    await settle();
    expect(s.games.view(id)!.tutor).toMatchObject({ available: false, reason: AUTH_REASON });
    expect((await hint(s, id)).body).toEqual({ error: AUTH_REASON });
    for (const e of statesAfterOutcome(events.events)) expect(e).toMatchObject({ game: { tutor: { reason: AUTH_REASON } } });
    clock = new Date("2026-12-01T00:00:00.000Z");
    expect(s.games.view(id)!.tutor).toMatchObject({ available: false, reason: AUTH_REASON });
  });

  it("no ledger: no guard", async () => {
    const store = createSqliteGameStore(":memory:");
    const tutor = createFakeTutor();
    tutor.auto = () => costing(1000);
    const games = createGameManager({
      bot: createFakeBot(),
      store,
      budget: { capUsd: 25, pricing: PRICING },
      coaching: { analyzer: createFakeAnalyzer(), tutor, model: MODEL },
    });
    const { id } = games.create("w");
    games.hint(id);
    await settle();
    expect(games.view(id)!.tutor).toMatchObject(ON);
    games.hint(id);
    expect(tutor.asks).toHaveLength(2);
    games.close();
    store.close();
  });

  it("the server's default cap and prices come from config", async () => {
    const store = createSqliteGameStore(":memory:");
    const model = "claude-sonnet-5-5"; // $2 per million input tokens in config/models.json
    store.recordUsage(spendRow(12.5, { model }));
    const { app, games } = buildServer({
      bot: createFakeBot(),
      store,
      now: () => clock,
      logger: false,
      coaching: { analyzer: createFakeAnalyzer(), tutor: createFakeTutor(), model },
    });
    expect(games.create("w").tutor).toMatchObject(PAUSED);
    await app.close();
    store.close();
  });
});

describe("loadMonthlyCapUsd", () => {
  it("reads config/tutor.json budget.monthlySoftCapUsd", () => {
    expect(loadMonthlyCapUsd()).toBe(25);
  });

  const bad = ["0", "-1", '"25"', "null", "1e999"].map((v) => `{"budget":{"monthlySoftCapUsd":${v}}}`);
  for (const json of ["{}", '{"budget":{}}', '{"budget":null}', ...bad]) {
    it(`throws for ${json}`, () => {
      const path = join(dir, "tutor.json");
      writeFileSync(path, json);
      expect(() => loadMonthlyCapUsd(path)).toThrow(/budget\.monthlySoftCapUsd/);
    });
  }
});
