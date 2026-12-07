import { describe, expect, it } from "vitest";
import { ApiRequestError, createApiClient } from "../src/api.ts";
import { reveal, view } from "./fixtures.ts";

interface Call {
  url: string;
  method: string;
  body: unknown;
}

function fakeFetch(status: number, body: unknown, calls: Call[] = []): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(input),
      method: init?.method ?? "GET",
      body: init?.body === undefined || init.body === null ? undefined : JSON.parse(String(init.body)),
    });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}

async function rejection(p: Promise<unknown>): Promise<ApiRequestError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiRequestError) return e;
    throw e;
  }
  throw new Error("expected a rejection");
}

describe("api client", () => {
  it("creates a game with POST /api/games and returns the GameView", async () => {
    const calls: Call[] = [];
    const api = createApiClient({ fetch: fakeFetch(201, view(), calls) });
    const game = await api.newGame("b", 1700);
    expect(game.id).toBe("g1");
    expect(calls).toEqual([{ url: "/api/games", method: "POST", body: { playerColor: "b", strength: 1700 } }]);
  });

  it("posts moves, takebacks, resignations and bot retries to the game's routes", async () => {
    const calls: Call[] = [];
    const api = createApiClient({ baseUrl: "/api", fetch: fakeFetch(200, view(), calls) });
    await api.playMove("g1", "d2d4");
    await api.takeback("g1");
    await api.resign("g1");
    await api.botRetry("g1");
    await api.getGame("g1");
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "POST /api/games/g1/moves",
      "POST /api/games/g1/takeback",
      "POST /api/games/g1/resign",
      "POST /api/games/g1/bot-retry",
      "GET /api/games/g1",
    ]);
    expect(calls[0]?.body).toEqual({ uci: "d2d4" });
  });

  it("encodes the game id in URLs", async () => {
    const calls: Call[] = [];
    const api = createApiClient({ fetch: fakeFetch(200, view(), calls) });
    await api.getGame("a/b");
    expect(calls[0]?.url).toBe("/api/games/a%2Fb");
    expect(api.eventsUrl("a/b")).toBe("/api/games/a%2Fb/events");
  });

  it("maps 400 to a readable illegal-move error that includes the server's reason", async () => {
    const api = createApiClient({ fetch: fakeFetch(400, { error: "illegal move e2e5" }) });
    const err = await rejection(api.playMove("g1", "e2e5"));
    expect(err.status).toBe(400);
    expect(err.message).toBe("That move was not accepted: illegal move e2e5");
  });

  it("maps 404 to a readable game-not-found error", async () => {
    const api = createApiClient({ fetch: fakeFetch(404, { error: "no such game" }) });
    const err = await rejection(api.getGame("nope"));
    expect(err.status).toBe(404);
    expect(err.message).toBe("Game not found. Start a new game.");
  });

  it("maps 409 to a readable not-now error that includes the server's reason", async () => {
    const api = createApiClient({ fetch: fakeFetch(409, { error: "bot is thinking" }) });
    const err = await rejection(api.takeback("g1"));
    expect(err.status).toBe(409);
    expect(err.message).toBe("Not possible right now: bot is thinking");
  });

  it("falls back to a generic message when the error body is not an ApiError", async () => {
    const api = createApiClient({
      fetch: (async () => new Response("oops", { status: 500 })) as typeof fetch,
    });
    const err = await rejection(api.resign("g1"));
    expect(err.status).toBe(500);
    expect(err.message).toBe("Server error (500).");
  });

  it("asks for a hint with POST /tutor/hint (202 {}) and reveals with POST /tutor/reveal (#7)", async () => {
    const calls: Call[] = [];
    await createApiClient({ fetch: fakeFetch(202, {}, calls) }).tutorHint("g1");
    const r = await createApiClient({ fetch: fakeFetch(200, reveal(), calls) }).tutorReveal("g1");
    expect(r).toEqual(reveal());
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(["POST /api/games/g1/tutor/hint", "POST /api/games/g1/tutor/reveal"]);
  });

  it("accepts a 202 hint reply with an empty body", async () => {
    const api = createApiClient({ fetch: (async () => new Response(null, { status: 202 })) as typeof fetch });
    await expect(api.tutorHint("g1")).resolves.toBeUndefined();
  });

  it("maps 503 to a readable coaching-unavailable error", async () => {
    const api = createApiClient({ fetch: fakeFetch(503, { error: "no API key" }) });
    const err = await rejection(api.tutorHint("g1"));
    expect(err.status).toBe(503);
    expect(err.message).toBe("Coaching is not available right now: no API key");
  });

  it("shows a 503 reason that already says what coaching is doing as it is (#9, NFR-9)", async () => {
    for (const reason of [
      "Coaching is paused: this month's $25 budget is used up. You can keep playing; coaching comes back on 1 August.",
      "Coaching is off: no API key is set.",
    ]) {
      const err = await rejection(createApiClient({ fetch: fakeFetch(503, { error: reason }) }).tutorHint("g1"));
      expect(err.message).toBe(reason);
    }
    const bare = await rejection(createApiClient({ fetch: fakeFetch(503, {}) }).tutorHint("g1"));
    expect(bare.message).toBe("Coaching is not available right now.");
  });

  it("reports a network failure as status 0 with a readable message", async () => {
    const api = createApiClient({
      fetch: (async () => {
        throw new TypeError("fetch failed");
      }) as typeof fetch,
    });
    const err = await rejection(api.newGame("w", 1400));
    expect(err.status).toBe(0);
    expect(err.message).toBe("Cannot reach the game server.");
  });
});
