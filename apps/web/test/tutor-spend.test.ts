// The tutor's cost readout (#9: NFR-4, NFR-5): its wording, the "spend" event, and which figure wins
// when an HTTP reply and a "spend" event cross.
import type { GameEvent, GameView } from "@chess-tutor/chess-core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ApiClient } from "../src/api.ts";
import { createGameController, type EventSourceLike } from "../src/controller.ts";
import { gameReducer, initialGameState, type GameAction, type GameState } from "../src/game-state.ts";
import { TutorPanel } from "../src/TutorPanel.tsx";
import { AFTER_D4_D5_FEN, AFTER_D4_FEN, BF4, D4, D5, question, tutorStatus, view } from "./fixtures.ts";

type Spend = NonNullable<GameView["spend"]>;

const spend = (overrides: Partial<Spend> = {}): Spend => ({ gameUsd: 0.0412, monthUsd: 3.2149, monthlyCapUsd: 25, ...overrides });
const OLD = spend({ gameUsd: 0.01, monthUsd: 3.18 });
const NEW = spend();
const NEWER = spend({ gameUsd: 0.09, monthUsd: 3.26 });

const afterD5 = (overrides: Partial<GameView> = {}) => view({ fen: AFTER_D4_D5_FEN, moves: [D4, D5], spend: OLD, ...overrides });
const ev = (event: GameEvent): GameAction => ({ type: "server_event", event });
const spent = (s: Spend): GameAction => ev({ type: "spend", spend: s });
const run = (from: GameState, ...actions: GameAction[]) => actions.reduce(gameReducer, from);
const at = (game: GameView, ...actions: GameAction[]) => run(initialGameState, { type: "game_started", game }, ...actions);

function html(state: GameState): string {
  const controller = { hint: async () => {}, reveal: async () => {} };
  return renderToStaticMarkup(createElement(TutorPanel, { state, controller }));
}

/** The readout's text, or null when there is no line. */
function line(state: GameState): string | null {
  return html(state).match(/<p[^>]*data-testid="tutor-spend"[^>]*>([^<]*)<\/p>/)?.[1] ?? null;
}

describe("spend readout wording", () => {
  const cases: Array<[string, Partial<Spend>, string | null]> = [
    ["both halves", {}, "Tutor cost: $0.04 this game, $3.21 of $25 this month"],
    ["no game figure", { gameUsd: null }, "Tutor cost: $3.21 of $25 this month"],
    ["no month figure", { monthUsd: null }, "Tutor cost: $0.04 this game"],
    ["neither", { gameUsd: null, monthUsd: null }, null],
    ["zero", { gameUsd: 0, monthUsd: 0 }, "Tutor cost: $0.00 this game, $0.00 of $25 this month"],
    ["the smallest amount", { gameUsd: 0.0001, monthUsd: 0.0049 }, "Tutor cost: under $0.01 this game, under $0.01 of $25 this month"],
    ["half a cent", { gameUsd: 0.005 }, "Tutor cost: $0.01 this game, $3.21 of $25 this month"],
    ["half cents round up", { gameUsd: 1.005, monthUsd: 0.015 }, "Tutor cost: $1.01 this game, $0.02 of $25 this month"],
    ["a cap with cents", { monthlyCapUsd: 12.5 }, "Tutor cost: $0.04 this game, $3.21 of $12.50 this month"],
    ["over the cap", { monthUsd: 25.1 }, "Tutor cost: $0.04 this game, $25.10 of $25 this month"],
  ];
  for (const [name, figures, text] of cases) {
    it(name, () => expect(line(at(afterD5({ spend: spend(figures) })))).toBe(text));
  }

  it("no line without a game, or when spend is null or absent", () => {
    expect(line(initialGameState)).toBeNull();
    expect(line(at(afterD5({ spend: null })))).toBeNull();
    expect(line(at(view()))).toBeNull();
  });

  it("a malformed spend in a GameView shows no line and does not crash", () => {
    for (const bad of [{}, "3", { gameUsd: "1", monthUsd: 2, monthlyCapUsd: 25 }, { gameUsd: 1, monthUsd: 2 }]) {
      expect(line(at(afterD5({ spend: bad as unknown as Spend })))).toBeNull();
    }
  });

  it("stays when coaching is paused or off, while thinking, and after the game ends", () => {
    const text = "Tutor cost: $0.04 this game, $3.21 of $25 this month";
    const paused = tutorStatus({ available: false, reason: "Coaching is paused: this month's $25 budget is used up." });
    expect(line(at(afterD5({ spend: NEW, tutor: paused })))).toBe(text);
    expect(line(at(afterD5({ spend: NEW, tutor: tutorStatus({ thinking: true }) })))).toBe(text);
    expect(line(at(afterD5({ spend: NEW, status: "finished", result: "0-1", endReason: "resigned" })))).toBe(text);
  });

  it("is the panel's last line, muted, and not announced", () => {
    const out = html(at(afterD5({ spend: NEW })));
    expect(out).toMatch(/<p class="muted" data-testid="tutor-spend">[^<]*<\/p><\/div>$/);
    expect(out).not.toContain("aria-live");
  });
});

describe("spend event", () => {
  it("updates the figures, also when the game had none", () => {
    expect(at(afterD5(), spent(NEW)).game?.spend).toEqual(NEW);
    expect(at(view(), spent(NEW)).game?.spend).toEqual(NEW);
  });

  it("changes nothing without a game", () => {
    expect(run(initialGameState, spent(NEW))).toBe(initialGameState);
  });

  it("leaves the error, notice, failure, selection, try pop-up and ordering flags alone", () => {
    const q = question();
    const s0 = at(
      afterD5({ tutor: tutorStatus({ question: q }) }),
      { type: "move_attempted", uci: BF4.uci, fen: AFTER_D4_FEN },
      ev({ type: "tutor_attempt", questionId: q.id, move: BF4, correct: true, cpLoss: 0 }),
      ev({ type: "tutor_failed", message: "The tutor could not answer." }),
      { type: "tutor_notice", message: "Not possible right now." },
      { type: "request_failed", message: "nope" },
      { type: "select", square: "c1" },
    );
    const s: GameState = { ...s0, sseSinceRequest: false, tutorSinceRequest: false };
    expect(s.tryResult).not.toBeNull();
    expect(s.tutor.failed).not.toBeNull();
    expect(s.tutor.notice).not.toBeNull();
    expect(s.error).toBe("nope");
    const after = run(s, spent(NEW));
    expect(after).toEqual({ ...s, game: { ...s.game, spend: NEW }, spendSinceRequest: true });
  });
});

describe("spend ordering: HTTP reply and event", () => {
  const attempt: GameAction = { type: "move_attempted", uci: BF4.uci, fen: AFTER_D4_FEN };
  const moved = (s: Spend | null = OLD) => afterD5({ fen: AFTER_D4_FEN, moves: [D4, D5, BF4], botThinking: true, spend: s });
  const thinking: GameAction = ev({ type: "tutor_thinking", kind: "hint" });

  const requests: Array<[string, GameAction, (game: GameView) => GameAction]> = [
    ["move", attempt, (game) => ({ type: "move_accepted", game })],
    ["takeback", { type: "request_started" }, (game) => ({ type: "request_succeeded", game })],
  ];
  const paths: Array<[string, GameAction[]]> = [
    ["", []],
    [" after a tutor event", [thinking]],
  ];
  for (const [name, start, reply] of requests) {
    for (const [path, extra] of paths) {
      it(`${name}${path}: event then reply keeps the event's figure and takes the reply's game`, () => {
        const s = at(afterD5(), start, ...extra, spent(NEW), reply(moved()));
        expect(s.game?.spend).toEqual(NEW);
        expect(s.game?.moves).toHaveLength(3);
        expect(s.busy).toBe(false);
      });

      it(`${name}${path}: reply then event shows the event's figure`, () => {
        expect(at(afterD5(), start, ...extra, reply(moved()), spent(NEW)).game?.spend).toEqual(NEW);
      });

      it(`${name}${path}: without an event the reply's own figure applies`, () => {
        expect(at(afterD5(), start, ...extra, reply(moved(NEW))).game?.spend).toEqual(NEW);
      });
    }

    it(`${name}: an event before the request does not hold back its reply`, () => {
      expect(at(afterD5(), spent(NEW), start, reply(moved(NEWER))).game?.spend).toEqual(NEWER);
    });

    it(`${name}: event, then state, then the older reply keeps the state's figure`, () => {
      const s = at(afterD5(), start, spent(NEW), ev({ type: "state", game: moved(NEWER) }), reply(moved()));
      expect(s.game?.spend).toEqual(NEWER);
    });

    it(`${name}: state, then event, then the older reply keeps the event's figure`, () => {
      const s = at(afterD5(), start, ev({ type: "state", game: moved() }), spent(NEW), reply(moved()));
      expect(s.game?.spend).toEqual(NEW);
    });
  }

  it("a state over SSE replaces the figure, lower (a new month) or null too", () => {
    expect(at(afterD5(), spent(NEW), ev({ type: "state", game: afterD5() })).game?.spend).toEqual(OLD);
    expect(at(afterD5(), spent(NEW), ev({ type: "state", game: afterD5({ spend: null }) })).game?.spend).toBeNull();
  });

  it("a fresh view after reconnecting replaces it, and a request older than that does not put it back", () => {
    const s = at(
      afterD5(),
      { type: "request_started" },
      spent(NEW),
      { type: "reconnecting", message: null },
      { type: "reconnected", game: afterD5({ spend: NEWER }) },
    );
    expect(s.game?.spend).toEqual(NEWER);
    expect(run(s, { type: "request_succeeded", game: afterD5() }).game?.spend).toEqual(NEWER);
  });

  it("a different game's view replaces it outright", () => {
    const s = at(afterD5(), { type: "request_started" }, spent(NEW), { type: "game_started", game: view({ id: "g2", spend: OLD }) });
    expect(s.game?.spend).toEqual(OLD);
    expect(run(s, { type: "request_succeeded", game: view({ id: "g2", spend: NEWER }) }).game?.spend).toEqual(NEWER);
  });
});

describe("spend over the event stream", () => {
  class FakeSource implements EventSourceLike {
    readyState = 1;
    readonly listeners = new Map<string, (ev: { data?: unknown }) => void>();
    addEventListener(type: string, listener: (ev: { data?: unknown }) => void): void {
      this.listeners.set(type, listener);
    }
    close(): void {}
    emit(data: string): void {
      this.listeners.get("spend")?.({ data });
    }
  }

  async function start() {
    let state = initialGameState;
    let n = 0;
    const sources: FakeSource[] = [];
    const controller = createGameController({
      api: {
        newGame: async () => afterD5({ id: `g${++n}` }),
        eventsUrl: (id: string) => `/api/games/${id}/events`,
      } as unknown as ApiClient,
      openEvents: () => {
        const s = new FakeSource();
        sources.push(s);
        return s;
      },
      dispatch: (a) => {
        state = gameReducer(state, a);
      },
      getState: () => state,
    });
    await controller.newGame("w", 1400);
    return { controller, sources, state: () => state };
  }

  it("reaches the readout", async () => {
    const h = await start();
    h.sources[0]!.emit(JSON.stringify({ type: "spend", spend: NEW }));
    expect(line(h.state())).toBe("Tutor cost: $0.04 this game, $3.21 of $25 this month");
    h.sources[0]!.emit(JSON.stringify({ type: "spend", spend: { gameUsd: null, monthUsd: null, monthlyCapUsd: 25 } }));
    expect(line(h.state())).toBeNull();
  });

  it("ignores a malformed event", async () => {
    const h = await start();
    expect(h.sources[0]!.listeners.has("spend")).toBe(true);
    const before = h.state();
    const bad = [
      undefined,
      null,
      "3",
      {},
      { gameUsd: "0.04", monthUsd: 3, monthlyCapUsd: 25 },
      { gameUsd: 0.04, monthUsd: "3", monthlyCapUsd: 25 },
      { monthUsd: 3, monthlyCapUsd: 25 },
      { gameUsd: 0.04, monthUsd: 3 },
      { gameUsd: 0.04, monthUsd: 3, monthlyCapUsd: null },
      { gameUsd: -1, monthUsd: 3, monthlyCapUsd: 25 },
    ];
    for (const s of bad) h.sources[0]!.emit(JSON.stringify({ type: "spend", spend: s }));
    h.sources[0]!.emit('{"type":"spend","spend":{"gameUsd":1e999,"monthUsd":3,"monthlyCapUsd":25}}');
    h.sources[0]!.emit("{nope");
    expect(h.state()).toBe(before);
  });

  it("from the game left behind changes nothing", async () => {
    const h = await start();
    await h.controller.newGame("w", 1400);
    h.sources[0]!.emit(JSON.stringify({ type: "spend", spend: NEW }));
    expect(h.state().game?.id).toBe("g2");
    expect(h.state().game?.spend).toEqual(OLD);
  });
});

describe("a Hint refused because coaching is paused (NFR-9)", () => {
  const reason = "Coaching is paused: this month's $25 budget is used up.";
  const paused = afterD5({ tutor: tutorStatus({ available: false, reason }) });
  const notice: GameAction = { type: "tutor_notice", message: reason };

  it("says it once, whether the refusal or the pause's state comes first", () => {
    const state = ev({ type: "state", game: paused });
    for (const s of [at(afterD5(), notice), at(afterD5(), notice, state), at(afterD5(), state, notice)]) {
      expect(html(s).split("Coaching is paused").length - 1).toBe(1);
    }
  });

  it("still shows another notice while paused", () => {
    expect(html(at(paused, { type: "tutor_notice", message: "Not possible right now." }))).toContain("Not possible right now.");
  });
});
