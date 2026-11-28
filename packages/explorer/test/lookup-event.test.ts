import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  cacheKey,
  createExplorerClient,
  createSqliteExplorerCache,
  ExplorerConfigError,
  type ExplorerClientOptions,
  type ExplorerLookupEvent,
  type LookupOptions,
} from "../src/index.ts";

/** onLookup reports one ExplorerLookupEvent per resolved lookup (#104, IR-8, NFR-12, NFR-17). */

const FIXTURE = readFileSync(join(import.meta.dirname, "fixtures", "london-after-bf4.json"), "utf8");
const FEN = "rnbqkb1r/pppppppp/5n2/8/3P1B2/8/PPP1PPPP/RN1QKBNR b KQkq - 2 2";
const OTHER_FEN = "rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1";
const OPTS: LookupOptions = { ratings: [1200, 1400], speeds: ["blitz", "rapid"] };
const TOKEN = "lip_secret-token-xyz";

const open: { close(): void }[] = [];
afterEach(() => {
  for (const c of open.splice(0)) c.close();
});

type Respond = (init: RequestInit | undefined, clock: { t: number }) => Promise<Response> | Response;

function setup(respond: Respond = () => new Response(FIXTURE), extra: Partial<ExplorerClientOptions> & { withoutCallback?: boolean } = {}) {
  const clock = { t: 1_800_000_000_000 };
  const events: ExplorerLookupEvent[] = [];
  let calls = 0;
  const cache = createSqliteExplorerCache(":memory:");
  open.push(cache);
  const fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    calls++;
    return respond(init, clock);
  }) as typeof globalThis.fetch;
  const { withoutCallback, ...rest } = extra;
  const client = createExplorerClient({
    token: TOKEN,
    cache,
    fetch,
    now: () => clock.t,
    ...(withoutCallback ? {} : { onLookup: (e: ExplorerLookupEvent) => events.push(e) }),
    ...rest,
  });
  return { client, clock, events, cache, calls: () => calls };
}

describe("onLookup events", () => {
  it("(b) a 200 miss reports cache miss, status 200 and ms from the injected now", async () => {
    const { client, events } = setup(async (_init, clock) => {
      clock.t += 137;
      return new Response(FIXTURE);
    });
    const r = await client.lookup(FEN, OPTS);
    expect(r.moves).toHaveLength(6);
    expect(events).toEqual([{ cache: "miss", ms: 137, status: 200 }]);
  });

  it("(a) a cache hit reports cache hit with no status", async () => {
    const { client, events } = setup();
    await client.lookup(FEN, OPTS);
    await client.lookup(FEN, OPTS);
    expect(events).toHaveLength(2);
    expect(events[1]).toEqual({ cache: "hit", ms: 0 });
  });

  it("(a) a lookup that finds its entry cached once its queue turn comes reports hit", async () => {
    let release: (() => void) | undefined;
    const { client, events, calls, cache, clock } = setup(
      () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(new Response(FIXTURE));
        }),
    );
    const a = client.lookup(OTHER_FEN, OPTS); // holds the queue
    const b = client.lookup(FEN, OPTS); // queued behind a, not cached yet
    await new Promise((r) => setTimeout(r, 0));
    // Another process sharing the cache writes FEN's entry while b waits.
    const stored = { moves: [], totalGames: 1, opening: null };
    cache.set(cacheKey(FEN, OPTS), stored, clock.t);
    clock.t += 25;
    release?.();
    await a;
    expect(await b).toEqual(stored);
    expect(calls()).toBe(1);
    expect(events).toEqual([
      { cache: "miss", ms: 25, status: 200 },
      { cache: "hit", ms: 25 },
    ]);
  });

  it("(c) a 429 reports status 429, unavailable rate_limited and backoffMs from Retry-After", async () => {
    const { client, events } = setup(() => new Response("", { status: 429, headers: { "Retry-After": "120" } }));
    expect((await client.lookup(FEN, OPTS)).unavailable).toBe("rate_limited");
    expect(events).toEqual([{ cache: "miss", ms: 0, status: 429, unavailable: "rate_limited", backoffMs: 120_000 }]);
  });

  it("(d) a lookup during the back-off reports cooldown, rate_limited, no status", async () => {
    const { client, events, clock, calls } = setup(() => new Response("", { status: 429, headers: { "Retry-After": "120" } }));
    await client.lookup(FEN, OPTS);
    clock.t += 1_000;
    expect((await client.lookup(OTHER_FEN, OPTS)).unavailable).toBe("rate_limited");
    expect(calls()).toBe(1);
    expect(events[1]).toEqual({ cache: "cooldown", ms: 0, unavailable: "rate_limited" });
  });

  it("(e) a timeout reports unavailable timeout, no status, backoffMs = failureCooldownMs", async () => {
    const { client, events } = setup(
      (init) =>
        new Promise<Response>((_r, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        }),
      { timeoutMs: 20, failureCooldownMs: 7_000 },
    );
    expect((await client.lookup(FEN, OPTS)).unavailable).toBe("timeout");
    expect(events).toEqual([{ cache: "miss", ms: 0, unavailable: "timeout", backoffMs: 7_000 }]);
  });

  it("a 5xx reports its status and the default 30 s backoff; bad_response has no backoff", async () => {
    let status = 503;
    const { client, events, clock } = setup(() => new Response("", { status }));
    await client.lookup(FEN, OPTS);
    expect(events[0]).toEqual({ cache: "miss", ms: 0, status: 503, unavailable: "server_error", backoffMs: 30_000 });
    clock.t += 30_000;
    status = 404;
    await client.lookup(FEN, OPTS);
    expect(events[1]).toEqual({ cache: "miss", ms: 0, status: 404, unavailable: "bad_response" });
  });

  it("(f) two concurrent identical lookups report one miss and one shared, each with its own ms", async () => {
    let release: (() => void) | undefined;
    const { client, events, clock, calls } = setup(
      () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(new Response(FIXTURE));
        }),
    );
    const first = client.lookup(FEN, OPTS);
    clock.t += 40;
    const second = client.lookup(FEN, { ratings: [1400, 1200], speeds: ["rapid", "blitz"] });
    await new Promise((r) => setTimeout(r, 0));
    clock.t += 60;
    release?.();
    const [r1, r2] = await Promise.all([first, second]);
    expect(r1).toEqual(r2);
    expect(calls()).toBe(1);
    expect(events).toHaveLength(2);
    expect(events.find((e) => e.cache === "miss")).toEqual({ cache: "miss", ms: 100, status: 200 });
    expect(events.find((e) => e.cache === "shared")).toEqual({ cache: "shared", ms: 60 });
  });

  it("(g) no event ever contains the token, a URL or the FEN", async () => {
    let n = 0;
    const { client, events, clock } = setup((init) => {
      n++;
      if (n === 1) return new Response(FIXTURE);
      if (n === 2) return new Response("", { status: 429, headers: { "Retry-After": "5" } });
      if (n === 3) return new Response("", { status: 500 });
      return new Promise<Response>((_r, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });
    }, { timeoutMs: 20 });
    await client.lookup(FEN, OPTS); // miss
    await client.lookup(FEN, OPTS); // hit
    await client.lookup(OTHER_FEN, OPTS); // 429
    await client.lookup(OTHER_FEN, OPTS); // cooldown
    clock.t += 5_000;
    await client.lookup(OTHER_FEN, OPTS); // 500
    clock.t += 30_000;
    await Promise.all([client.lookup(OTHER_FEN, OPTS), client.lookup(OTHER_FEN, OPTS)]); // timeout + shared
    expect(new Set(events.map((e) => e.cache))).toEqual(new Set(["miss", "hit", "cooldown", "shared"]));
    expect(events).toHaveLength(7);
    for (const e of events) {
      const s = JSON.stringify(e);
      expect(s).not.toContain(TOKEN);
      expect(s).not.toContain("lichess");
      expect(s).not.toContain("http");
      expect(s).not.toContain("pppppppp");
      expect(Object.keys(e).every((k) => ["cache", "ms", "status", "unavailable", "backoffMs"].includes(k))).toBe(true);
    }
  });

  it("(h) an onLookup that throws leaves every result unchanged", async () => {
    const plain = setup(undefined, { withoutCallback: true });
    const expected = await plain.client.lookup(FEN, OPTS);
    let thrown = 0;
    const throwing = setup(undefined, {
      onLookup: () => {
        thrown++;
        throw new Error("logger down");
      },
    });
    expect(await throwing.client.lookup(FEN, OPTS)).toEqual(expected); // miss
    expect(await throwing.client.lookup(FEN, OPTS)).toEqual(expected); // hit
    const [a, b] = await Promise.all([throwing.client.lookup(OTHER_FEN, OPTS), throwing.client.lookup(OTHER_FEN, OPTS)]);
    expect(a).toEqual(b);
    expect(thrown).toBe(4);
  });

  it("an async onLookup that rejects causes no unhandled rejection", async () => {
    const { client } = setup(undefined, { onLookup: () => Promise.reject(new Error("async logger down")) as unknown as void });
    expect((await client.lookup(FEN, OPTS)).moves).toHaveLength(6);
    await new Promise((r) => setTimeout(r, 0));
  });

  it("a rejected lookup (401 or a bad FEN) reports no event", async () => {
    const { client, events } = setup(() => new Response("", { status: 401 }));
    await expect(client.lookup(FEN, OPTS)).rejects.toBeInstanceOf(ExplorerConfigError);
    await expect(client.lookup(undefined as unknown as string, OPTS)).rejects.toBeDefined();
    expect(events).toEqual([]);
  });
});
