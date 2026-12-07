// Starting a new game over a game in progress (#50, NFR-14): the old board stays locked until the
// create has settled, whatever the connection does meanwhile, and a failed start says what is known.
// Everything is checked through the selectors and the page (AppView), as the player would see it.
import type { GameView } from "@chess-tutor/chess-core";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ApiRequestError, createApiClient, type ApiClient } from "../src/api.ts";
import { AppView } from "../src/App.tsx";
import { ConnectionNotice } from "../src/ConnectionNotice.tsx";
import { createGameController, type EventSourceLike } from "../src/controller.ts";
import {
  canHint,
  canResign,
  canRetryBot,
  canReveal,
  canTakeback,
  gameReducer,
  initialGameState,
  isPlayersTurn,
  type GameAction,
  type GameState,
} from "../src/game-state.ts";
import { NewGameControls } from "../src/NewGameControls.tsx";
import { createStore } from "../src/store.ts";
import { AFTER_D4_D5_FEN, AFTER_D4_FEN, D4, D5, question, reveal, tutorStatus, view } from "./fixtures.ts";

class FakeEventSource implements EventSourceLike {
  readyState = 1;
  closed = false;
  private readonly listeners = new Map<string, Array<(ev: { data?: unknown }) => void>>();
  addEventListener(type: string, listener: (ev: { data?: unknown }) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  close(): void {
    this.closed = true;
  }
  emit(type: string, data?: unknown): void {
    for (const l of this.listeners.get(type) ?? []) l(data === undefined ? {} : { data: JSON.stringify(data) });
  }
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (v: T) => void;
  reject: (e: unknown) => void;
}
function deferred<T>(): Deferred<T> {
  let resolve: (v: T) => void = () => {};
  let reject: (e: unknown) => void = () => {};
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flush(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

const unexpected = async (): Promise<never> => {
  throw new Error("unexpected call");
};

/** Every action but Retry is possible on this view, so an unlocked page shows. */
const openQ = question({ attemptFen: AFTER_D4_D5_FEN });
const g1 = (o: Partial<GameView> = {}) =>
  view({ fen: AFTER_D4_D5_FEN, moves: [D4, D5], tutor: tutorStatus({ question: openQ }), ...o });
const g2 = () => view({ id: "g2" });

type El = ReactElement<Record<string, unknown>>;
function find(node: ReactNode, match: (e: El) => boolean): El[] {
  if (Array.isArray(node)) return node.flatMap((n: ReactNode) => find(n, match));
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [...(match(node) ? [node] : []), ...find(node.props["children"] as ReactNode, match)];
}

function harness(overrides: Partial<ApiClient> = {}) {
  const { getState, dispatch } = createStore<GameState, GameAction>(gameReducer, initialGameState);
  const sources: FakeEventSource[] = [];
  const pushed: string[] = [];
  const creates: Array<Deferred<GameView>> = [];
  const gets: Array<Deferred<GameView>> = [];
  const timers: Array<() => void> = [];
  const controller = createGameController({
    api: {
      newGame: () => {
        const d = deferred<GameView>();
        creates.push(d);
        return d.promise;
      },
      getGame: () => {
        const d = deferred<GameView>();
        gets.push(d);
        return d.promise;
      },
      playMove: unexpected,
      takeback: unexpected,
      resign: unexpected,
      botRetry: unexpected,
      tutorHint: unexpected,
      tutorReveal: unexpected,
      eventsUrl: (id) => `/api/games/${id}/events`,
      ...overrides,
    },
    openEvents: () => {
      const s = new FakeEventSource();
      sources.push(s);
      return s;
    },
    dispatch,
    getState,
    timers: { setTimeout: (fn) => timers.push(fn), clearTimeout: () => {} },
    pushPath: (p) => pushed.push(p),
  });
  const page = () =>
    AppView({
      state: getState(),
      controller,
      color: "w",
      strength: 1400,
      onColor: () => {},
      onStrength: () => {},
      boardOptions: {},
      doc: { getElementById: () => null },
    });
  return {
    controller,
    pushed,
    creates,
    state: getState,
    es: () => sources.at(-1)!,
    /** Settles the latest GET. */
    async get(reply: GameView | number) {
      const d = gets.at(-1)!;
      if (typeof reply === "number") d.reject(new ApiRequestError(reply, "x"));
      else d.resolve(reply);
      await flush();
    },
    async fireTimers() {
      for (const fn of timers.splice(0)) fn();
      await flush();
    },
    /** Opens `game` from its address. */
    async open(game: GameView = g1()) {
      void controller.navigate(`/games/${game.id}`);
      await this.get(game);
    },
    /** Presses Start game; the create stays pending. */
    async start() {
      void controller.newGame("w", 1400);
      await flush();
    },
    async settle(reply: GameView | Error, i = creates.length - 1) {
      if (reply instanceof Error) creates[i]!.reject(reply);
      else creates[i]!.resolve(reply);
      await flush();
    },
    message: () => {
      const [el] = find(page(), (e) => e.props["data-testid"] === "status-error");
      return el ? (el.props["children"] as string) : null;
    },
    startDisabled: () => find(page(), (e) => e.type === NewGameControls)[0]!.props["busy"] as boolean,
  };
}
type Harness = ReturnType<typeof harness>;

const can = (s: GameState) => ({
  move: isPlayersTurn(s),
  takeback: canTakeback(s),
  retry: canRetryBot(s),
  resign: canResign(s),
  hint: canHint(s),
  reveal: canReveal(s),
});
const NOTHING = { move: false, takeback: false, retry: false, resign: false, hint: false, reveal: false };

function expectLocked(h: Harness): void {
  expect(can(h.state())).toEqual(NOTHING);
  expect(h.startDisabled()).toBe(true);
}
function expectUnlocked(h: Harness): void {
  expect(can(h.state())).toEqual({ ...NOTHING, move: true, takeback: true, resign: true, hint: true, reveal: true });
  expect(h.startDisabled()).toBe(false);
}

const err = (status: number) => new ApiRequestError(status, "x");

/** The stream drops, and the reconnect's GET answers `reply`. */
async function dropAndReconnect(h: Harness, reply: GameView | number = g1()): Promise<void> {
  h.es().emit("error");
  await h.fireTimers();
  await h.get(reply);
}

describe("the old board is locked while a new game is being created (#50, NFR-14)", () => {
  it("from pressing Start game, and a retry of the bot move too", async () => {
    const h = harness();
    await h.open();
    expectUnlocked(h);
    await h.start();
    expectLocked(h);
    const r = harness();
    await r.open(g1({ fen: AFTER_D4_FEN, moves: [D4] }));
    expect(canRetryBot(r.state())).toBe(true);
    await r.start();
    expectLocked(r);
  });

  it("through a dropped stream and the reconnect, until the create fails", async () => {
    const h = harness();
    await h.open();
    await h.start();
    h.es().emit("error");
    expectLocked(h);
    await h.fireTimers();
    await h.get(g1());
    expect(h.state().reconnecting).toBe(false);
    expectLocked(h);
    expect(await h.controller.play("c1", "f4")).toBe(false); // sends nothing
    await h.settle(err(500));
    expectUnlocked(h);
  });

  it("through a state event and a server error event", async () => {
    const h = harness();
    await h.open();
    await h.start();
    h.es().emit("state", { type: "state", game: g1() });
    expectLocked(h);
    h.es().emit("error", { type: "error", message: "engine timed out" });
    expectLocked(h);
  });

  for (const request of ["move", "takeback"] as const) {
    for (const late of ["accepted", "rejected", "unreachable"] as const) {
      it(`through an earlier ${request}'s late reply (${late})`, async () => {
        const reply = deferred<GameView>();
        const h = harness({ playMove: () => reply.promise, takeback: () => reply.promise });
        await h.open();
        void (request === "move" ? h.controller.play("c1", "f4") : h.controller.takeback());
        await dropAndReconnect(h); // unlocks Start game while the request is still in flight
        await h.start();
        if (late === "accepted") reply.resolve(g1());
        else reply.reject(err(late === "rejected" ? 409 : 502));
        await flush();
        expectLocked(h);
      });
    }
  }

  it("an earlier request's late reply does not overwrite the newer view from the reconnect", async () => {
    const reply = deferred<GameView>();
    const h = harness({ takeback: () => reply.promise });
    await h.open();
    void h.controller.takeback();
    await dropAndReconnect(h);
    await h.start();
    reply.resolve(view());
    await flush();
    expect(h.state().game?.moves).toEqual([D4, D5]);
  });

  it("when the address's game finishes loading after Start game was pressed", async () => {
    const h = harness();
    void h.controller.navigate("/games/g1");
    await h.start();
    await h.get(g1());
    expect(h.state().game?.id).toBe("g1");
    expectLocked(h);
    await h.settle(g2());
    expect(h.state().game?.id).toBe("g2");
    expect(isPlayersTurn(h.state())).toBe(true);
    expect(h.startDisabled()).toBe(false);
  });

  it("a second start sends nothing, also after a reconnect", async () => {
    const h = harness();
    await h.open();
    await h.start();
    await h.start();
    await dropAndReconnect(h);
    await h.start();
    expect(h.creates).toHaveLength(1);
    await h.settle(err(500));
    await h.start();
    expect(h.creates).toHaveLength(2);
  });
});

describe("the old game turns out to be gone while the new one is being created", () => {
  async function gone(): Promise<Harness> {
    const h = harness();
    await h.open();
    await h.start();
    await dropAndReconnect(h, 404);
    expect(h.state().notFound).toBe(true);
    return h;
  }

  it("the new game is shown once created, and no second one can be started meanwhile", async () => {
    const h = await gone();
    expect(h.startDisabled()).toBe(true);
    const notice = renderToStaticMarkup(ConnectionNotice({ state: h.state(), onNewGame: () => {} }));
    expect(notice).toMatch(/<button[^>]* disabled=""/);
    await h.start();
    expect(h.creates).toHaveLength(1);
    await h.settle(g2());
    expect(h.state().notFound).toBe(false);
    expect(h.state().game?.id).toBe("g2");
    expect(h.pushed).toEqual(["/games/g2"]);
    expect(h.es().closed).toBe(false);
    expect(isPlayersTurn(h.state())).toBe(true);
  });

  it("the other order: the new game first, then the old game's 404", async () => {
    const h = harness();
    await h.open();
    await h.start();
    h.es().emit("error");
    await h.fireTimers();
    await h.settle(g2());
    await h.get(404);
    expect(h.state().notFound).toBe(false);
    expect(h.state().game?.id).toBe("g2");
  });

  it("a 404 to a late move does the same", async () => {
    const move = deferred<GameView>();
    const h = harness({ playMove: () => move.promise });
    await h.open();
    void h.controller.play("c1", "f4");
    h.es().emit("error");
    await h.start();
    move.reject(err(404));
    await flush();
    expect(h.state().notFound).toBe(true);
    await h.settle(g2());
    expect(h.state().game?.id).toBe("g2");
  });

  it("a failed create unlocks Start game and says to try again", async () => {
    const h = await gone();
    await h.settle(err(500));
    expect(h.startDisabled()).toBe(false);
    expect(h.message()).toBe("The new game was not started. Please try again.");
  });

  it("navigating away drops the new game and unlocks", async () => {
    const h = await gone();
    await h.controller.navigate("/");
    expect(h.state()).toEqual(initialGameState);
    await h.settle(g2());
    expect(h.state()).toEqual(initialGameState);
    expect(h.pushed).toEqual([]);
  });

  it("a create that failed before the 404 no longer says the game is still here", async () => {
    const h = harness();
    await h.open();
    await h.start();
    h.es().emit("error");
    await h.settle(err(500));
    await h.fireTimers();
    await h.get(404);
    expect(h.message()).toBe("The new game was not started. Please try again.");
  });
});

describe("leaving while a new game is being created", () => {
  for (const [label, reply] of [["success", g2()], ["failure", err(500)]] as const) {
    it(`another game is unlocked at once and ignores the late ${label}`, async () => {
      const h = harness();
      await h.open();
      await h.start();
      await h.open(g1({ id: "g9" }));
      expectUnlocked(h);
      const before = h.state();
      await h.settle(reply);
      expect(h.state()).toBe(before);
      expect(h.pushed).toEqual([]);
    });

    it(`an older create's late ${label} does not clear a newer one's lock`, async () => {
      const h = harness();
      await h.open();
      await h.start();
      await h.open(g1({ id: "g9" }));
      await h.start();
      expect(h.creates).toHaveLength(2);
      await h.settle(reply, 0);
      expectLocked(h);
      expect(h.message()).toBeNull();
      await h.settle(view({ id: "g3" }), 1);
      expect(h.state().game?.id).toBe("g3");
    });
  }

  it("a remount on the new-game page (dispose, then navigate) is not left locked", async () => {
    const h = harness();
    await h.start();
    h.controller.dispose();
    await h.controller.navigate("/");
    expect(h.startDisabled()).toBe(false);
    await h.start();
    expect(h.creates).toHaveLength(2);
  });

  it("a popstate to the page already shown is not leaving", async () => {
    const h = harness();
    await h.start();
    await h.controller.navigate("/");
    await h.settle(g2());
    expect(h.state().game?.id).toBe("g2");
  });
});

const STILL_HERE = "The new game was not started. Your current game is still here.";
const TRY_AGAIN = "The new game was not started. Please try again.";
const UNKNOWN = "The new game may not have started: the game server could not be reached.";
const UNKNOWN_WITH_GAME = `${UNKNOWN} Check the board once reconnected.`;

describe("a new game that failed says what is known (#50, NFR-14)", () => {
  const finished = g1({ status: "finished", result: "0-1", endReason: "resigned" });
  const abandoned = g1({ status: "abandoned", endReason: "abandoned" });

  async function failed(game: GameView | null, e: Error): Promise<Harness> {
    const h = harness();
    if (game) await h.open(game);
    await h.start();
    await h.settle(e);
    expect(h.startDisabled()).toBe(false);
    return h;
  }

  for (const status of [400, 403, 409, 500]) {
    it(`${status}: the new game was not started`, async () => {
      expect((await failed(g1(), err(status))).message()).toBe(STILL_HERE);
      for (const g of [null, finished, abandoned]) expect((await failed(g, err(status))).message()).toBe(TRY_AGAIN);
    });
  }

  for (const status of [0, 502, 503, 504, 520, 201]) {
    it(`${status}: the page cannot know`, async () => {
      expect((await failed(g1(), err(status))).message()).toBe(UNKNOWN_WITH_GAME);
      for (const g of [null, finished, abandoned]) expect((await failed(g, err(status))).message()).toBe(UNKNOWN);
    });
  }

  it("an error of any other kind is unknown too", async () => {
    expect((await failed(null, new Error("boom"))).message()).toBe(UNKNOWN);
  });

  /** The real API client on a fake fetch. */
  async function overHttp(status: number, body: string): Promise<string | null> {
    const api = createApiClient({ fetch: (async () => new Response(body, { status })) as typeof fetch });
    const h = harness({ newGame: api.newGame });
    await h.open();
    await h.controller.newGame("w", 1400);
    return h.message();
  }

  it("a 400 adds the server's reason, not the illegal-move wording", async () => {
    expect(await overHttp(400, '{"error":"strength must be 800 to 2000"}')).toBe(
      `${STILL_HERE} Reason: strength must be 800 to 2000`,
    );
    expect(await overHttp(400, "nope")).toBe(STILL_HERE);
    expect(await overHttp(500, '{"error":"internal server error"}')).toBe(STILL_HERE);
  });

  it("an unreadable 2xx reply is unknown, also JSON that is not a game", async () => {
    for (const body of ["<html>", "", "null", "{}", '"ok"', "[]"]) expect(await overHttp(201, body)).toBe(UNKNOWN_WITH_GAME);
  });
});

describe("the failed start's message stays until the player acts", () => {
  async function failed(overrides: Partial<ApiClient> = {}): Promise<Harness> {
    const h = harness(overrides);
    await h.open();
    await h.start();
    h.es().emit("error");
    await h.settle(err(0));
    expect(h.message()).toBe(UNKNOWN_WITH_GAME);
    await h.fireTimers();
    await h.get(g1());
    return h;
  }

  it("survives the reconnect and the old game's next state event", async () => {
    const h = await failed();
    expect(h.state().reconnecting).toBe(false);
    expect(h.message()).toBe(UNKNOWN_WITH_GAME);
    h.es().emit("state", { type: "state", game: g1() });
    expect(h.message()).toBe(UNKNOWN_WITH_GAME);
    h.es().emit("error", { type: "error", message: "Engine trouble." });
    expect(h.message()).toBe(`${UNKNOWN_WITH_GAME} Engine trouble.`);
  });

  it("survives an earlier request's late success", async () => {
    const reply = deferred<GameView>();
    const h = harness({ takeback: () => reply.promise });
    await h.open();
    void h.controller.takeback();
    h.es().emit("error");
    await h.start();
    await h.settle(err(500));
    reply.resolve(g1());
    await flush();
    expect(h.message()).toBe(STILL_HERE);
  });

  const never = () => new Promise<never>(() => {});
  const acts: Array<[string, (h: Harness) => unknown]> = [
    ["a move", (h) => h.controller.play("c1", "f4")],
    ["Take back", (h) => h.controller.takeback()],
    ["Resign", (h) => h.controller.resign()],
    ["Hint", (h) => h.controller.hint()],
    ["Show me", (h) => h.controller.reveal()],
    ["Start game", (h) => h.controller.newGame("w", 1400)],
    ["leaving", (h) => h.controller.navigate("/")],
  ];
  for (const [name, act] of acts) {
    it(`goes at ${name}`, async () => {
      const h = await failed({ playMove: never, takeback: never, resign: never, tutorHint: never, tutorReveal: never });
      void act(h);
      await flush();
      expect(h.message()).toBeNull();
    });
  }

  it("does not go by selecting a piece or by a reveal event", async () => {
    const h = await failed();
    await h.controller.clickSquare("c1");
    h.es().emit("tutor_reveal", { type: "tutor_reveal", reveal: reveal() });
    expect(h.message()).toBe(UNKNOWN_WITH_GAME);
  });
});

describe("the reducer keeps the create's lock through every other action", () => {
  const started = gameReducer(initialGameState, { type: "game_started", game: g1() });
  const actions: GameAction[] = [
    { type: "reconnecting", message: null },
    { type: "reconnected", game: g1() },
    { type: "move_accepted", game: g1() },
    { type: "move_rejected", message: "x" },
    { type: "request_succeeded", game: g1() },
    { type: "request_failed", message: "x" },
    { type: "server_event", event: { type: "state", game: g1() } },
  ];
  for (const a of actions) {
    it(a.type, () => {
      expect(isPlayersTurn(started)).toBe(true);
      const locked = gameReducer(started, { type: "create_started" });
      expect(can(gameReducer(locked, a))).toEqual(NOTHING);
    });
  }
});
