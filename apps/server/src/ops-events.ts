import type { OpsEvent, OpsEvents } from "@chess-tutor/chess-core";
import { classifyUsage, dayRange } from "./stats.ts";
import type { OpsEventLog, StoredOpsEvent, UsageEvent, UsageLedger } from "./store.ts";

/*
 * GET /ops/events (#82: FR-31, NFR-15, FR-28, IR-7). Pure functions over SQLite rows, so the
 * rules are tested without HTTP:
 *   tutor.reply / tutor.failed  derived from the usage ledger with the same classification as
 *                               /ops/daily-stats (classifyUsage), so the two always agree.
 *   deploy.live / explorer.unreachable  stored in ops_events (schema v6).
 * Every event is built field by field, so it carries only its OpsEvent variant's keys (NFR-15).
 */

export type { OpsEvent, OpsEvents };

/** A commit hash: hex only, so nothing but an ID can reach the dashboard (NFR-15). */
const COMMIT_RE = /^[0-9a-f]{7,64}$/i;

/** The ledger row as an event, or null (cancelled asks and bot failures are not in the code list). */
export function usageToOpsEvent(e: UsageEvent): OpsEvent | null {
  const demo = e.source === "demo";
  const kind = classifyUsage(e);
  if (kind.type === "reply") return { at: e.at, demo, code: "tutor.reply", latencyMs: kind.ms };
  if (kind.type === "error") return { at: e.at, demo, code: "tutor.failed", category: kind.reason };
  return null;
}

export function storedToOpsEvent(e: StoredOpsEvent): OpsEvent {
  if (e.code === "deploy.live") return { at: e.at, demo: false, code: "deploy.live", commit: e.commit };
  return { at: e.at, demo: e.source === "demo", code: "explorer.unreachable" };
}

/**
 * The day's events in time order. Ties keep a stable order: ledger rows first, then stored
 * events, each in stored order (both lists come oldest first from SQLite).
 */
export function computeOpsEvents(input: {
  date: string;
  generatedAt: string;
  usage: readonly UsageEvent[];
  stored: readonly StoredOpsEvent[];
}): OpsEvents {
  const events: OpsEvent[] = [];
  for (const u of input.usage) {
    const e = usageToOpsEvent(u);
    if (e) events.push(e);
  }
  for (const s of input.stored) events.push(storedToOpsEvent(s));
  // Array.prototype.sort is stable; ISO strings from toISOString() compare in time order.
  events.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  return { version: 1, date: input.date, generatedAt: input.generatedAt, events };
}

/** The day's events straight from SQLite (IR-7). */
export function opsEventsFromStore(ledger: UsageLedger, log: OpsEventLog, opts: { date: string; now: Date }): OpsEvents {
  const { from, to } = dayRange(opts.date);
  return computeOpsEvents({
    date: opts.date,
    generatedAt: opts.now.toISOString(),
    usage: ledger.usageBetween(from, to),
    stored: log.opsEventsBetween(from, to),
  });
}

export interface OpsWarn {
  warn(obj: object, msg: string): void;
}

/**
 * deploy.live at startup (#82, decision 3): when the running commit is known and differs from the
 * latest stored deploy.live, record one (demo false). Unknown commit (local runs): nothing. A
 * value that is not a hex hash is refused (NFR-15). Never throws: a failure is a warning.
 */
export function recordDeployLive(log: OpsEventLog, commit: string | null, now: Date, out: OpsWarn): void {
  if (commit === null) return;
  if (!COMMIT_RE.test(commit)) {
    out.warn({ code: "deploy.live" }, "ops event deploy.live not recorded: the running commit is not a hex hash");
    return;
  }
  try {
    if (log.latestDeployCommit() === commit) return;
    log.recordOpsEvent({ at: now.toISOString(), source: "player", code: "deploy.live", commit });
  } catch (err) {
    out.warn({ code: "deploy.live", err }, "could not record ops event");
  }
}
