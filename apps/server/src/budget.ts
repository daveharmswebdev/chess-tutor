import { BOT_FAILED, usageCostUsd, type Pricing } from "./stats.ts";
import type { UsageEvent, UsageLedger } from "./store.ts";

/*
 * The monthly budget guard (#9: NFR-4, NFR-5, NFR-9). It adds up this UTC calendar month's Claude
 * spend from the usage ledger; once that reaches the cap, coaching is paused until the month ends.
 * Every row counts: player and demo, failed and cancelled asks too.
 */

/** config/tutor.json budget.monthlySoftCapUsd and the prices to count with. */
export interface BudgetSettings {
  capUsd: number;
  pricing: Pricing;
}

export interface BudgetGuardOptions extends BudgetSettings {
  ledger: Pick<UsageLedger, "usageBetween">;
  log: { warn(obj: object, msg: string): void };
  /**
   * The month could not be read at first, and once it could, it was already at the cap. Called in
   * a microtask, so never in the middle of a game's own change.
   */
  onLatePause: () => void;
}

export interface BudgetGuard {
  /** Why coaching is paused at `at`, for the player; null while there is budget. Never throws. */
  pauseReason(at: Date): string | null;
  /**
   * Reads the month from the ledger if that has not been done. Call before writing a row, so the
   * read cannot include the row that add() is about to count.
   */
  sync(at: Date): void;
  /**
   * Counts a row after its ledger write; `written` false means the write failed (it still
   * counts). True when this row reached the cap.
   */
  add(row: UsageEvent, written: boolean): boolean;
}

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
] as const;

/** Sums of many small floats may land just under the cap they really reach. */
const EPSILON_USD = 1e-9;

const monthKey = (at: Date) => at.getUTCFullYear() * 12 + at.getUTCMonth();
const monthStart = (key: number) => new Date(Date.UTC(Math.floor(key / 12), key % 12, 1));

/** The player's message: the amount from the cap, the date from the month after `at`'s (UTC). */
export function budgetPauseReason(capUsd: number, at: Date): string {
  const amount = Number.isInteger(capUsd) ? `$${capUsd}` : `$${capUsd.toFixed(2)}`;
  const next = MONTHS[(at.getUTCMonth() + 1) % 12]!;
  return `Coaching is paused: this month's ${amount} budget is used up. You can keep playing; coaching comes back on 1 ${next}.`;
}

export function createBudgetGuard(opts: BudgetGuardOptions): BudgetGuard {
  const { ledger, capUsd, pricing, log } = opts;
  /** The month being counted (monthKey); the fields below are about it. */
  let month: number | null = null;
  /** False until the ledger's rows are in `total`. */
  let seeded = false;
  /** The running total. Before seeding: only what this process has spent. */
  let total = 0;
  /** The part of `total` whose ledger write failed: no later read will find it. */
  let unwritten = 0;
  /** A read of this month has failed (warned about once). */
  let readFailed = false;
  const warnedModels = new Set<string | null>();

  const reached = () => total + EPSILON_USD >= capUsd;

  function cost(row: UsageEvent): number {
    if (row.kind === BOT_FAILED) return 0; // no Claude call
    const usd = usageCostUsd(row, pricing);
    if (usd === null) {
      if (!warnedModels.has(row.model)) {
        warnedModels.add(row.model);
        log.warn({ model: row.model }, "budget: this model has no known price; its tokens count at 0 spend");
      }
      return 0;
    }
    return Number.isFinite(usd) ? usd : 0; // one broken row must not switch the guard off (NaN)
  }

  function logReached(): void {
    log.warn({ spentUsd: Math.round(total * 1e4) / 1e4, capUsd }, "monthly budget reached: coaching paused until next month");
  }

  function sync(at: Date): void {
    const key = monthKey(at);
    if (key !== month) {
      month = key;
      seeded = false;
      total = 0;
      unwritten = 0;
      readFailed = false;
    }
    if (seeded) return;
    let stored = 0;
    try {
      for (const row of ledger.usageBetween(monthStart(key).toISOString(), monthStart(key + 1).toISOString())) stored += cost(row);
    } catch (err) {
      // Coaching stays on and the next check tries again; the Console's own limit is the backstop.
      if (!readFailed) log.warn({ err }, "budget: could not read this month's usage; trying again later");
      readFailed = true;
      return;
    }
    const before = reached();
    total = stored + unwritten;
    seeded = true;
    if (readFailed && !before && reached()) {
      logReached();
      queueMicrotask(opts.onLatePause);
    }
  }

  return {
    sync,
    pauseReason(at) {
      sync(at);
      return reached() ? budgetPauseReason(capUsd, at) : null;
    },
    add(row, written) {
      const usd = cost(row);
      const before = reached();
      total += usd;
      if (!written) unwritten += usd;
      if (before || !reached()) return false;
      logReached();
      return true;
    },
  };
}
