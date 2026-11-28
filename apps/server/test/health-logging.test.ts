import { Writable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import pino from "pino";
import { buildServer } from "../src/app.ts";
import type { HealthProbe } from "../src/health.ts";
import { createSqliteGameStore, type GameStore } from "../src/store.ts";
import { createFakeBot } from "./helpers.ts";

// #100 (IR-11): Render's health checker calls GET /api/health every 5 s. A healthy check writes
// no request lines; a failing one is one warn line; every other request logs as before.

interface LogLine {
  level: number;
  msg?: string;
  req?: { method?: string; url?: string };
  res?: { statusCode?: number };
  statusCode?: number;
  reason?: string;
  [key: string]: unknown;
}

const WARN = 40;
const INFO = 30;

function collectingLogger(level = "info"): { logger: pino.Logger; lines: LogLine[] } {
  const lines: LogLine[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _enc, done) {
      for (const text of chunk.toString("utf8").split("\n")) {
        if (text.trim() !== "") lines.push(JSON.parse(text) as LogLine);
      }
      done();
    },
  });
  return { logger: pino({ level }, stream), lines };
}

describe("health checks stay out of the request log (#100, IR-11)", () => {
  const stores: GameStore[] = [];
  const apps: { close(): Promise<unknown> }[] = [];
  afterEach(async () => {
    for (const a of apps.splice(0)) await a.close();
    for (const s of stores.splice(0)) s.close();
  });

  function server(health: HealthProbe, level = "info") {
    const store = createSqliteGameStore(":memory:");
    stores.push(store);
    const { logger, lines } = collectingLogger(level);
    const { app } = buildServer({ bot: createFakeBot(), store, health, loggerInstance: logger, commit: null });
    apps.push(app);
    return { app, lines };
  }

  const healthy: HealthProbe = async () => ({ ok: true, engine: "ready", commit: null });
  const unhealthy: HealthProbe = async () => ({
    ok: false,
    reason: "engine did not answer a depth-1 search within 2000 ms",
    commit: null,
  });

  it("a 200 health check writes no log line at all", async () => {
    const { app, lines } = server(healthy);
    await app.ready();
    const before = lines.length;
    const res = await app.inject({ method: "GET", url: "/api/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, engine: "ready", commit: null });
    expect(lines.slice(before)).toEqual([]);
  });

  it("a 200 HEAD health check writes no log line either", async () => {
    const { app, lines } = server(healthy);
    await app.ready();
    const before = lines.length;
    const res = await app.inject({ method: "HEAD", url: "/api/health" });
    expect(res.statusCode).toBe(200);
    expect(lines.slice(before)).toEqual([]);
  });

  it("a 503 health check is one warn line with the status and the probe's reason", async () => {
    const { app, lines } = server(unhealthy);
    await app.ready();
    const before = lines.length;
    const res = await app.inject({ method: "GET", url: "/api/health" });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({
      ok: false,
      reason: "engine did not answer a depth-1 search within 2000 ms",
      commit: null,
    });
    const added = lines.slice(before);
    expect(added).toHaveLength(1);
    const line = added[0]!;
    expect(line.level).toBe(WARN);
    expect(line.statusCode).toBe(503);
    expect(line.reason).toBe("engine did not answer a depth-1 search within 2000 ms");
    expect(typeof line.reqId).toBe("string");
  });

  it("no probe configured: the 503 is still the warn line", async () => {
    const store = createSqliteGameStore(":memory:");
    stores.push(store);
    const { logger, lines } = collectingLogger();
    const { app } = buildServer({ bot: createFakeBot(), store, loggerInstance: logger, commit: null });
    apps.push(app);
    await app.ready();
    const before = lines.length;
    const res = await app.inject({ method: "GET", url: "/api/health" });
    expect(res.statusCode).toBe(503);
    const added = lines.slice(before);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ level: WARN, statusCode: 503, reason: "no health probe configured" });
  });

  it("other requests keep both request lines at info, with req and res fields", async () => {
    const { app, lines } = server(healthy);
    await app.ready();
    for (const [method, url, status] of [
      ["GET", "/api/games/nope", 404],
      ["GET", "/api/no-such-route", 404],
      ["POST", "/api/games", 201],
    ] as const) {
      const before = lines.length;
      const res = await app.inject({
        method,
        url,
        ...(method === "POST" ? { payload: { playerColor: "w" } } : {}),
      });
      expect(res.statusCode).toBe(status);
      const added = lines.slice(before).filter((l) => l.msg === "incoming request" || l.msg === "request completed");
      expect(added.map((l) => [l.msg, l.level])).toEqual([
        ["incoming request", INFO],
        ["request completed", INFO],
      ]);
      expect(added[0]!.req).toMatchObject({ method, url });
      expect(added[1]!.res).toMatchObject({ statusCode: status });
      expect(typeof added[1]!.responseTime).toBe("number");
      expect(added[0]!.reqId).toBe(added[1]!.reqId);
    }
  });

  it("health checks among other requests: only the other requests are logged", async () => {
    const { app, lines } = server(healthy);
    await app.ready();
    const before = lines.length;
    await app.inject({ method: "GET", url: "/api/health" });
    await app.inject({ method: "GET", url: "/api/games/nope" });
    await app.inject({ method: "GET", url: "/api/health" });
    const added = lines.slice(before);
    expect(added.filter((l) => JSON.stringify(l).includes("/api/health"))).toEqual([]);
    expect(added.map((l) => l.msg)).toEqual(["incoming request", "request completed"]);
  });

  it("at LOG_LEVEL=debug a 200 health check still writes nothing", async () => {
    const { app, lines } = server(healthy, "debug");
    await app.ready();
    const before = lines.length;
    await app.inject({ method: "GET", url: "/api/health" });
    expect(lines.slice(before)).toEqual([]);
  });
});
