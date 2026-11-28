import { afterEach, describe, expect, it, vi } from "vitest";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { buildServer } from "../src/app.ts";
import { createLogger, loggerSetupFromEnv, transportErrorMessage, type LoggerHandle } from "../src/logger.ts";
import { createSqliteGameStore } from "../src/store.ts";
import { createFakeBot } from "./helpers.ts";

// IR-11 (#81): pino logs ship to Grafana Cloud Logs (Loki) only when all three GRAFANA_LOKI_*
// variables are set; NFR-17: no secrets in log content. No live network: a local fake Loki.

const URL_VAR = "GRAFANA_LOKI_URL";
const USER_VAR = "GRAFANA_LOKI_USER";
const TOKEN_VAR = "GRAFANA_LOKI_TOKEN";
const TOKEN = "glc_test-token-value-0123456789";
const USER = "123456";

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
  vi.restoreAllMocks();
});

function sqliteStore() {
  const store = createSqliteGameStore(":memory:");
  cleanups.push(() => store.close());
  return store;
}

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "chess-tutor-logger-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

interface Received {
  url: string;
  headers: IncomingHttpHeaders;
  body: string;
}

/** A local stand-in for the Loki push API. `status` is what it answers. */
async function fakeLoki(status = 204): Promise<{ origin: string; received: Received[]; server: Server }> {
  const received: Received[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c: Buffer) => (body += c.toString("utf8")));
    req.on("end", () => {
      received.push({ url: req.url ?? "", headers: req.headers, body });
      res.statusCode = status;
      res.end(status >= 400 ? "fake loki says no" : "");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return { origin: `http://127.0.0.1:${port}`, received, server };
}

interface Closable {
  closed?: boolean;
  once(event: "close", fn: () => void): unknown;
  end(): unknown;
}

/**
 * Ends the logger's transport and waits for its worker to finish (pino-loki sends its last
 * batch). Rejects when the worker does not close in time: a leaked worker fails the test.
 */
async function closeHandle(handle: { transport: Closable | null }, ms = 5_000): Promise<void> {
  const t = handle.transport;
  if (!t || t.closed) return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`the log transport did not close within ${ms} ms`)), ms);
    t.once("close", () => {
      clearTimeout(timer);
      resolve();
    });
    t.end();
  });
}

/** Silences pino-loki's worker-side push errors (a fake Loki that fails on purpose). */
function quiet(setup: ReturnType<typeof loggerSetupFromEnv>) {
  if (setup.loki) setup.loki = { ...setup.loki, silenceErrors: true };
  return setup;
}

function noticeCount(spy: { mock: { calls: unknown[][] } }): number {
  return spy.mock.calls.filter((c) => String(c[0]).startsWith("log shipping:")).length;
}

/**
 * The env setup with a short batch interval. The fake Loki runs on this thread, and ending a
 * transport blocks this thread until the worker is done, so lines must arrive before end().
 */
function fastSetup(env: NodeJS.ProcessEnv) {
  const setup = loggerSetupFromEnv(env);
  if (setup.loki) setup.loki = { ...setup.loki, batching: { interval: 0.1, maxBufferSize: 100 } };
  return setup;
}

async function waitFor(check: () => boolean, ms = 5_000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
}

function lines(file: string): Record<string, unknown>[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

describe("loggerSetupFromEnv (IR-11)", () => {
  it("(a) all three unset or blank: no Loki, no warning, level from LOG_LEVEL", () => {
    expect(loggerSetupFromEnv({})).toEqual({ level: "info", loki: null, warning: null });
    expect(loggerSetupFromEnv({ [URL_VAR]: "  ", [USER_VAR]: "", [TOKEN_VAR]: "\n", LOG_LEVEL: "debug" })).toEqual({
      level: "debug",
      loki: null,
      warning: null,
    });
  });

  it("(a) off: the logger has no transport and writes pino JSON to its destination as before", () => {
    const file = join(tempDir(), "out.log");
    const handle = createLogger(loggerSetupFromEnv({}), { destination: file });
    expect(handle.transport).toBeNull();
    handle.logger.info({ gameId: "g1", uci: "e2e4" }, "hello");
    handle.logger.flush();
    const [line] = lines(file);
    expect(line).toMatchObject({ level: 30, gameId: "g1", uci: "e2e4", msg: "hello" });
  });

  it("(b) a partial set: no Loki and one warning naming only the missing variables", () => {
    const one = loggerSetupFromEnv({ [URL_VAR]: "https://logs-prod-012.grafana.net" });
    expect(one.loki).toBeNull();
    expect(one.warning).toContain(USER_VAR);
    expect(one.warning).toContain(TOKEN_VAR);
    expect(one.warning).not.toContain(URL_VAR);
    expect(one.warning).not.toContain("grafana.net");

    const two = loggerSetupFromEnv({ [USER_VAR]: USER, [TOKEN_VAR]: TOKEN, [URL_VAR]: " " });
    expect(two.loki).toBeNull();
    expect(two.warning).toContain(URL_VAR);
    expect(two.warning).not.toContain(USER_VAR);
    expect(two.warning).not.toContain(TOKEN_VAR);
    expect(two.warning).not.toContain(TOKEN);
    expect(two.warning).not.toContain(USER);
  });

  it("(b) the partial-set warning is logged once by createLogger and ships nothing", () => {
    const file = join(tempDir(), "out.log");
    const handle = createLogger(loggerSetupFromEnv({ [TOKEN_VAR]: TOKEN }), { destination: file });
    expect(handle.transport).toBeNull();
    handle.logger.flush();
    const out = lines(file);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ level: 40 });
    expect(String(out[0]!["msg"])).toContain(URL_VAR);
    expect(readFileSync(file, "utf8")).not.toContain(TOKEN);
  });

  it("(b) a URL that does not parse: no Loki, a warning without the value", () => {
    const setup = loggerSetupFromEnv({ [URL_VAR]: "not a url", [USER_VAR]: USER, [TOKEN_VAR]: TOKEN });
    expect(setup.loki).toBeNull();
    expect(setup.warning).toContain(URL_VAR);
    expect(setup.warning).not.toContain("not a url");
  });

  it("(c) all set: pino-loki with the URL's origin, basic auth, app and env labels, batching", () => {
    const setup = loggerSetupFromEnv({
      [URL_VAR]: " https://logs-prod-012.grafana.net/loki/api/v1/push ",
      [USER_VAR]: ` ${USER} `,
      [TOKEN_VAR]: `${TOKEN}\n`,
      APP_ENV: "production",
    });
    expect(setup.warning).toBeNull();
    expect(setup.loki).toMatchObject({
      host: "https://logs-prod-012.grafana.net",
      basicAuth: { username: USER, password: TOKEN },
      labels: { app: "chess-tutor", env: "production" },
    });
    const batching = setup.loki!.batching;
    expect(batching).not.toBe(false);
    expect(batching && batching.interval).toBeGreaterThan(0);
    expect(batching && batching.interval).toBeLessThan(60);
    expect(setup.loki!.propsToLabels ?? []).toEqual([]);
    expect(Object.keys(setup.loki!.labels!).sort()).toEqual(["app", "env"]);
  });

  it("(c) env label defaults to development", () => {
    const setup = loggerSetupFromEnv({ [URL_VAR]: "https://x.grafana.net", [USER_VAR]: USER, [TOKEN_VAR]: TOKEN });
    expect(setup.loki!.labels).toEqual({ app: "chess-tutor", env: "development" });
  });
});

describe("shipping to a fake Loki (IR-11)", () => {
  it("(d) delivers the JSON line with gameId and level, app label, basic auth; stdout still gets it", async () => {
    const loki = await fakeLoki();
    const file = join(tempDir(), "out.log");
    const handle = createLogger(
      fastSetup({ [URL_VAR]: `${loki.origin}/ignored/path`, [USER_VAR]: USER, [TOKEN_VAR]: TOKEN, APP_ENV: "test" }),
      { destination: file },
    );
    expect(handle.transport).not.toBeNull();
    handle.logger.info({ gameId: "g-42", uci: "e2e4", keyMoment: null }, "key-moment detection");
    await waitFor(() => loki.received.some((r) => r.body.includes("g-42")));
    await closeHandle(handle);

    const req = loki.received.find((r) => r.body.includes("g-42"))!;
    expect(req.url).toBe("/loki/api/v1/push");
    expect(req.headers.authorization).toBe(`Basic ${Buffer.from(`${USER}:${TOKEN}`).toString("base64")}`);
    const body = JSON.parse(req.body) as { streams: { stream: Record<string, string>; values: [string, string][] }[] };
    const stream = body.streams.find((s) => s.values.some(([, l]) => l.includes("g-42")))!;
    expect(stream.stream).toMatchObject({ app: "chess-tutor", env: "test" });
    expect(stream.stream["gameId"]).toBeUndefined();
    const line = JSON.parse(stream.values.find(([, l]) => l.includes("g-42"))![1]) as Record<string, unknown>;
    expect(line).toMatchObject({ gameId: "g-42", uci: "e2e4", level: 30, msg: "key-moment detection" });
    expect(req.body).not.toContain(TOKEN);

    expect(lines(file).some((l) => l["gameId"] === "g-42" && l["level"] === 30)).toBe(true);
  });

  it("(e) Loki answering 500: logging goes on, stdout still gets the lines", async () => {
    const loki = await fakeLoki(500);
    const file = join(tempDir(), "out.log");
    const handle = createLogger(quiet(fastSetup({ [URL_VAR]: loki.origin, [USER_VAR]: USER, [TOKEN_VAR]: TOKEN })), {
      destination: file,
    });
    expect(() => {
      for (let i = 0; i < 5; i++) handle.logger.info({ gameId: "g-500", i }, "line");
    }).not.toThrow();
    await waitFor(() => loki.received.length > 0);
    expect(() => handle.logger.info({ gameId: "g-500", i: 5 }, "after a 500")).not.toThrow();
    await waitFor(() => loki.received.some((r) => r.body.includes("after a 500")));
    await closeHandle(handle);
    expect(lines(file).filter((l) => l["gameId"] === "g-500")).toHaveLength(6);
  });

  it("(e) Loki unreachable: logging goes on, stdout still gets the lines", async () => {
    const loki = await fakeLoki();
    await new Promise<void>((resolve) => loki.server.close(() => resolve()));
    const file = join(tempDir(), "out.log");
    const handle = createLogger(quiet(loggerSetupFromEnv({ [URL_VAR]: loki.origin, [USER_VAR]: USER, [TOKEN_VAR]: TOKEN })), {
      destination: file,
    });
    expect(() => handle.logger.error({ gameId: "g-down" }, "line while Loki is down")).not.toThrow();
    await closeHandle(handle);
    expect(lines(file).some((l) => l["gameId"] === "g-down")).toBe(true);
  });

  it("(e) a transport error is reported to stderr without the token and does not throw", async () => {
    const loki = await fakeLoki();
    const file = join(tempDir(), "out.log");
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const handle = createLogger(loggerSetupFromEnv({ [URL_VAR]: loki.origin, [USER_VAR]: USER, [TOKEN_VAR]: TOKEN }), {
      destination: file,
    });
    expect(handle.transport!.listenerCount("error")).toBeGreaterThan(0);
    const basic = Buffer.from(`${USER}:${TOKEN}`).toString("base64");
    expect(() => handle.transport!.emit("error", new Error(`worker died with ${TOKEN} and Basic ${basic}`))).not.toThrow();
    const written = stderr.mock.calls.map((c) => String(c[0])).join("");
    expect(written).toContain("log shipping");
    expect(written).not.toContain(TOKEN);
    expect(written).not.toContain(basic);
    stderr.mockRestore();
    await closeHandle(handle);
  });

  it("the transport worker dying: later lines still reach stdout, nothing throws, one stderr notice", async () => {
    const loki = await fakeLoki();
    const file = join(tempDir(), "out.log");
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const handle = createLogger(fastSetup({ [URL_VAR]: loki.origin, [USER_VAR]: USER, [TOKEN_VAR]: TOKEN }), {
      destination: file,
    });
    handle.logger.info({ gameId: "g-before" }, "before the crash");
    await waitFor(() => loki.received.some((r) => r.body.includes("g-before")));
    const worker = (handle.transport as unknown as { worker: { terminate(): Promise<number> } }).worker;
    await worker.terminate();
    await new Promise((r) => setTimeout(r, 50));
    expect(() => {
      handle.logger.info("AFTER CRASH line 1");
      handle.logger.error({ gameId: "g1" }, "AFTER CRASH line 2");
      handle.logger.warn({ gameId: "g1" }, "AFTER CRASH line 3");
    }).not.toThrow();
    await new Promise((r) => setTimeout(r, 50));
    handle.logger.flush();
    const out = lines(file);
    expect(out.map((l) => l["msg"])).toEqual(
      expect.arrayContaining(["before the crash", "AFTER CRASH line 1", "AFTER CRASH line 2", "AFTER CRASH line 3"]),
    );
    expect(noticeCount(stderr)).toBe(1);
    const notice = stderr.mock.calls.map((c) => String(c[0])).find((t) => t.startsWith("log shipping:"))!;
    expect(notice).toMatch(/stdout/);
    expect(notice).not.toContain(TOKEN);
    stderr.mockRestore();
    await closeHandle(handle);
  });

  it("healthy: stdout and Loki both get every line at LOG_LEVEL, none below it", async () => {
    const loki = await fakeLoki();
    const file = join(tempDir(), "out.log");
    const handle = createLogger(
      fastSetup({ [URL_VAR]: loki.origin, [USER_VAR]: USER, [TOKEN_VAR]: TOKEN, LOG_LEVEL: "debug" }),
      { destination: file },
    );
    handle.logger.trace({ gameId: "lv" }, "lv-trace");
    handle.logger.debug({ gameId: "lv" }, "lv-debug");
    handle.logger.info({ gameId: "lv" }, "lv-info");
    handle.logger.error({ gameId: "lv" }, "lv-error");
    const shipped = () =>
      loki.received.flatMap((r) =>
        (JSON.parse(r.body) as { streams: { values: [string, string][] }[] }).streams.flatMap((st) =>
          st.values.map(([, l]) => (JSON.parse(l) as { msg?: string }).msg),
        ),
      );
    await waitFor(() => shipped().includes("lv-error") && shipped().includes("lv-debug"));
    await new Promise((r) => setTimeout(r, 250));
    await closeHandle(handle);
    expect(shipped().filter((m) => m?.startsWith("lv-")).sort()).toEqual(["lv-debug", "lv-error", "lv-info"]);
    expect(lines(file).map((l) => l["msg"]).filter((m) => String(m).startsWith("lv-")).sort()).toEqual([
      "lv-debug",
      "lv-error",
      "lv-info",
    ]);
  });

  it("closeHandle fails when the worker never closes (a leaked worker)", async () => {
    const leaked = { transport: { closed: false, once: () => undefined, end: () => undefined } };
    await expect(closeHandle(leaked, 100)).rejects.toThrow(/did not close/);
  });

  it("transportErrorMessage scrubs the given secrets", () => {
    const msg = transportErrorMessage(new Error(`bad ${TOKEN} here`), [TOKEN, ""]);
    expect(msg).not.toContain(TOKEN);
    expect(msg).toContain("[Redacted]");
  });
});

describe("NFR-17: no secrets in log content", () => {
  it("(f) an err with headers, a token field and a nested apiKey come out redacted", () => {
    const file = join(tempDir(), "out.log");
    const handle = createLogger(loggerSetupFromEnv({}), { destination: file });
    const err = Object.assign(new Error("401 authentication_error"), {
      status: 401,
      headers: { authorization: `Bearer ${TOKEN}`, "x-api-key": "sk-ant-err-header-secret" },
      request: { headers: { "x-api-key": "sk-ant-request-secret" }, url: "https://api.anthropic.com/v1/messages" },
      token: "err-token-secret",
      details: { deeper: { apiKey: "err-nested-apikey-secret" } },
      cause: Object.assign(new Error("inner"), { config: { headers: { cookie: "session=cookie-secret" } } }),
    });
    handle.logger.warn(
      {
        gameId: "g-7",
        uci: "g1f3",
        err,
        token: "top-token-secret",
        nested: { apiKey: "nested-apikey-secret", deeper: { api_key: "deep-api_key-secret", password: "pw-secret" } },
        req: {
          headers: {
            authorization: "Basic aaa-secret",
            cookie: "c=cookie2-secret",
            "x-api-key": "hdr-secret",
            "x-demo-token": "demo-hdr-secret",
            "x-ops-token": "ops-hdr-secret",
          },
        },
        headers: { "x-demo-token": "demo-top-secret" },
      },
      "tutor ask threw",
    );
    handle.logger.flush();
    const text = readFileSync(file, "utf8");
    for (const secret of [
      TOKEN,
      "sk-ant-err-header-secret",
      "sk-ant-request-secret",
      "err-token-secret",
      "err-nested-apikey-secret",
      "cookie-secret",
      "top-token-secret",
      "nested-apikey-secret",
      "deep-api_key-secret",
      "pw-secret",
      "aaa-secret",
      "cookie2-secret",
      "hdr-secret",
      "demo-hdr-secret",
      "ops-hdr-secret",
      "demo-top-secret",
    ]) {
      expect(text, secret).not.toContain(secret);
    }
    const [line] = lines(file);
    expect(line).toMatchObject({ gameId: "g-7", uci: "g1f3", level: 40, token: "[Redacted]" });
    const errOut = line!["err"] as Record<string, unknown>;
    expect(String(errOut["message"])).toContain("401 authentication_error");
    expect(errOut["status"]).toBe(401);
    expect(errOut["headers"]).toBe("[Redacted]");
    expect(String(errOut["stack"])).toContain("401 authentication_error");
  });

  it("(f) Fastify request logs through the instance keep the redaction and the err serializer", async () => {
    const file = join(tempDir(), "out.log");
    const handle = createLogger(loggerSetupFromEnv({}), { destination: file });
    const { app } = buildServer({
      bot: createFakeBot(),
      store: sqliteStore(),
      loggerInstance: handle.logger,
    });
    cleanups.push(() => app.close());
    app.get("/boom", async () => {
      throw Object.assign(new Error("upstream failed"), { headers: { "x-api-key": "route-secret" } });
    });
    const res = await app.inject({ method: "GET", url: "/boom", headers: { authorization: "Bearer route-auth-secret" } });
    expect(res.statusCode).toBe(500);
    handle.logger.flush();
    const text = readFileSync(file, "utf8");
    expect(text).toContain("request failed");
    expect(text).not.toContain("route-secret");
    expect(text).not.toContain("route-auth-secret");
  });
});

describe("buildServer logging default", () => {
  it("(g) without logger options it logs nothing", async () => {
    const out = vi.spyOn(process.stdout, "write");
    const { app } = buildServer({
      bot: createFakeBot(),
      store: sqliteStore(),
    });
    cleanups.push(() => app.close());
    await app.inject({ method: "GET", url: "/api/health" });
    expect(out.mock.calls.filter((c) => String(c[0]).includes('"level"'))).toHaveLength(0);
  });
});
