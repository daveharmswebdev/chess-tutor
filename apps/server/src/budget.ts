import type { GameView } from "@chess-tutor/chess-core";
import { BOT_FAILED, usageCostUsd, type Pricing } from "./stats.ts";
import type { UsageEvent, UsageLedger } from "./store.ts";

/*
 * The monthly budget guard (#9: NFR-4, NFR-5, NFR-9). It adds up this UTC calendar month's Claude
 * spend from the usage ledger; once that reaches the cap, coaching is paused until the month ends.
 * Every row counts: player and demo, failed and cancelled asks too.
 *
 * The spend readout comes from the same running total, plus one per game (read from the ledger the
 * first time the game is seen, then kept up to date here).
 */

export type SpendView = NonNullable<GameView["spend"]>;

/** config/tutor.json budget.monthlySoftCapUsd and the prices to count with. */
export interface BudgetSettings {
  capUsd: number;
  pricing: Pricing;
}

export interface BudgetGuardOptions extends BudgetSettings {
  ledger: Pick<UsageLedger, "usageBetween" | "usageForGame">;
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
  /** The spend readout for a game at `at`, rounded; null for a part that cannot be read. Never throws. */
  spend(gameId: string, at: Date): SpendView;
}

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
] as const;

/** Sums of many small floats may land just under the cap they really reach. */
const EPSILON_USD = 1e-9;

const round4 = (usd: number) => Math.round(usd * 1e4) / 1e4;

/** One game's running total. */
interface GameSpend {
  /** False until the ledger's rows are in `total`. */
  seeded: boolean;
  /** Before seeding: only the rows whose ledger write failed (a read finds the others). */
  total: number;
}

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
  const gameSpends = new Map<string, GameSpend>();
  /** The last per-game read failed (warned about once until one works). */
  let gameReadFailed = false;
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
    log.warn({ spentUsd: round4(total), capUsd }, "monthly budget reached: coaching paused until next month");
  }

  function gameSpend(gameId: string): GameSpend {
    let g = gameSpends.get(gameId);
    if (!g) gameSpends.set(gameId, (g = { seeded: false, total: 0 }));
    return g;
  }

  /** Reads the game's rows from the ledger if that has not been done; a failed read is tried again next time. */
  function syncGame(gameId: string): GameSpend {
    const g = gameSpend(gameId);
    if (g.seeded || !ledger.usageForGame) return g;
    try {
      g.total += ledger.usageForGame(gameId).reduce((sum, row) => sum + cost(row), 0);
      g.seeded = true;
      gameReadFailed = false;
    } catch (err) {
      if (!gameReadFailed) log.warn({ gameId, err }, "budget: could not read this game's usage; trying again later");
      gameReadFailed = true;
    }
    return g;
  }

  function syncMonth(at: Date): void {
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
    sync: syncMonth,
    pauseReason(at) {
      syncMonth(at);
      return reached() ? budgetPauseReason(capUsd, at) : null;
    },
    add(row, written) {
      const usd = cost(row);
      const before = reached();
      total += usd;
      if (!written) unwritten += usd;
      if (row.gameId !== null) {
        const g = gameSpend(row.gameId);
        if (g.seeded || !written) g.total += usd;
      }
      if (before || !reached()) return false;
      logReached();
      return true;
    },
    spend(gameId, at) {
      syncMonth(at);
      const g = syncGame(gameId);
      return {
        gameUsd: g.seeded ? round4(g.total) : null,
        monthUsd: seeded ? round4(total) : null,
        monthlyCapUsd: capUsd,
      };
    },
  };
}
