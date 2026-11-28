/**
 * The server's pino logger (#81: IR-11, NFR-17, NFR-12, NFR-13).
 *
 * Always: pino JSON lines on stdout (Render's log viewer), at LOG_LEVEL (default info).
 * With GRAFANA_LOKI_URL, GRAFANA_LOKI_USER and GRAFANA_LOKI_TOKEN all set (not blank after
 * trimming), the same lines also go to Grafana Cloud Logs (Loki) through pino-loki in a worker
 * thread, labelled app="chess-tutor" and env=APP_ENV. A partial set is one warning naming the
 * missing variables and nothing is sent. A failure to ship never stops the server: pino-loki
 * drops the batch with a console error, and a transport error is reported to stderr.
 *
 * NFR-17: secrets never reach a log line. Redaction covers authorization, cookie and x-api-key
 * headers and fields named token, apiKey, api_key, password or secret near the top of a log
 * object; the err serializer scrubs those at any depth and replaces headers, request, response
 * and config on errors (an Anthropic SDK error carries its response headers).
 */
import { createRequire } from "node:module";
import pino, { type Logger, type LoggerOptions } from "pino";
import type { LokiOptions } from "pino-loki";

export const LOKI_URL_VAR = "GRAFANA_LOKI_URL";
export const LOKI_USER_VAR = "GRAFANA_LOKI_USER";
export const LOKI_TOKEN_VAR = "GRAFANA_LOKI_TOKEN";
const LOKI_VARS = [LOKI_URL_VAR, LOKI_USER_VAR, LOKI_TOKEN_VAR] as const;

/** Seconds between batches sent to Loki. IR-11: a line appears within a minute. */
export const LOKI_BATCH_INTERVAL_S = 5;
/** pino-loki's own cap: when Loki is down, the oldest buffered lines are dropped first. */
export const LOKI_MAX_BUFFER = 10_000;

export const REDACTED = "[Redacted]";

export interface LoggerSetup {
  level: string;
  /** pino-loki options, or null when shipping is off. Holds the token: never log this object. */
  loki: LokiOptions | null;
  /** One warning for a partial or unusable set. Names variables only, never their values. */
  warning: string | null;
}

/** The logger setup from the environment. Pure: no network, no I/O. */
export function loggerSetupFromEnv(env: NodeJS.ProcessEnv): LoggerSetup {
  const level = env["LOG_LEVEL"]?.trim() || "info";
  const values = LOKI_VARS.map((name) => env[name]?.trim() ?? "");
  const missing = LOKI_VARS.filter((_, i) => values[i] === "");
  if (missing.length === LOKI_VARS.length) return { level, loki: null, warning: null };
  if (missing.length > 0) {
    return {
      level,
      loki: null,
      warning: `Grafana log shipping is off: ${missing.join(" and ")} ${missing.length === 1 ? "is" : "are"} not set (IR-11).`,
    };
  }
  const [url, user, token] = values as [string, string, string];
  let host: string;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error("not http(s)");
    host = parsed.origin;
  } catch {
    return { level, loki: null, warning: `Grafana log shipping is off: ${LOKI_URL_VAR} is not an http(s) URL (IR-11).` };
  }
  return {
    level,
    loki: {
      host,
      basicAuth: { username: user, password: token },
      labels: { app: "chess-tutor", env: env["APP_ENV"]?.trim() || "development" },
      batching: { interval: LOKI_BATCH_INTERVAL_S, maxBufferSize: LOKI_MAX_BUFFER },
      timeout: 10_000,
    },
    warning: null,
  };
}

// --- NFR-17: redaction ---------------------------------------------------------------------

/** Field names whose values are secrets (compared case-insensitively by the err scrubber). */
const SECRET_KEYS = ["token", "apiKey", "api_key", "password", "secret", "authorization", "cookie", "x-api-key"];
/** Whole sub-objects of an error that carry request or response details. */
const ERROR_DETAIL_KEYS = ["headers", "request", "response", "config"];
const SECRET_SET = new Set(SECRET_KEYS.map((k) => k.toLowerCase()));
const DETAIL_SET = new Set(ERROR_DETAIL_KEYS);

function pathKey(key: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(key) ? `.${key}` : `["${key}"]`;
}

/** pino redact paths: secret names at depths 0-3 and header names under any headers object near the top. */
export function redactPaths(): string[] {
  const prefixes = ["", "*", "*.*", "*.*.*"];
  const paths: string[] = [];
  for (const prefix of prefixes) {
    for (const key of SECRET_KEYS) {
      const p = prefix + pathKey(key);
      paths.push(p.startsWith(".") ? p.slice(1) : p);
    }
  }
  for (const prefix of ["", "*", "*.*"]) {
    for (const header of ["authorization", "cookie", "set-cookie", "x-api-key"]) {
      const p = `${prefix}${prefix ? "." : ""}headers${pathKey(header)}`;
      paths.push(p);
    }
  }
  return paths;
}

function scrub(value: unknown, seen: WeakSet<object>, depth: number): unknown {
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value) || depth > 10) return "[Circular or too deep]";
  seen.add(value);
  if (Array.isArray(value)) return value.map((v) => scrub(v, seen, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value)) {
    if (SECRET_SET.has(key.toLowerCase()) || DETAIL_SET.has(key)) out[key] = REDACTED;
    else out[key] = scrub(v, seen, depth + 1);
  }
  return out;
}

/** pino's err serializer, then secrets and request/response details removed at any depth. */
export function safeErrSerializer(err: unknown): unknown {
  if (!(err instanceof Error)) return scrub(err, new WeakSet(), 0);
  return scrub(pino.stdSerializers.err(err), new WeakSet(), 0);
}

function loggerOptions(level: string): LoggerOptions {
  return {
    level,
    redact: { paths: redactPaths(), censor: REDACTED },
    serializers: { err: safeErrSerializer, error: safeErrSerializer },
  };
}

// --- The logger ----------------------------------------------------------------------------

export type LogTransport = ReturnType<typeof pino.transport>;

export interface LoggerHandle {
  logger: Logger;
  /** The worker-thread transport when shipping to Loki, else null (plain stdout). */
  transport: LogTransport | null;
}

/** A transport error for stderr, with every given secret replaced. */
export function transportErrorMessage(err: unknown, secrets: readonly string[]): string {
  let text = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  for (const s of secrets) if (s !== "") text = text.split(s).join(REDACTED);
  return `log shipping: the Grafana log transport failed; logging to stdout goes on (${text})\n`;
}

const PINO_LOKI_PATH = createRequire(import.meta.url).resolve("pino-loki");

/**
 * The pino logger for a setup. `destination` replaces stdout (fd 1), for tests. With Loki on,
 * both targets get every line at the setup's level; a transport error is written to stderr
 * without the token and never thrown. A setup warning is logged once at warn.
 */
export function createLogger(setup: LoggerSetup, opts: { destination?: number | string } = {}): LoggerHandle {
  const destination = opts.destination ?? 1;
  const options = loggerOptions(setup.level);
  let handle: LoggerHandle;
  if (setup.loki === null) {
    handle = { logger: pino(options, pino.destination({ dest: destination, sync: true })), transport: null };
  } else {
    const loki = setup.loki;
    const transport = pino.transport<Record<string, unknown>>({
      targets: [
        { target: "pino/file", level: setup.level, options: { destination, mkdir: true } },
        { target: PINO_LOKI_PATH, level: setup.level, options: { ...loki } },
      ],
    });
    const auth = loki.basicAuth;
    const secrets = auth
      ? [auth.password, Buffer.from(`${auth.username}:${auth.password}`).toString("base64")]
      : [];
    transport.on("error", (err: unknown) => {
      try {
        process.stderr.write(transportErrorMessage(err, secrets));
      } catch {
        // Reporting must never throw either.
      }
    });
    handle = { logger: pino(options, transport), transport };
  }
  if (setup.warning) handle.logger.warn(setup.warning);
  return handle;
}
