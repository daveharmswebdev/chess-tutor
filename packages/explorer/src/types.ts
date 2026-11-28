/** Our own explorer types. Nothing outside this package sees Lichess's raw JSON (IR-8). */

export interface ExplorerMove {
  uci: string;
  san: string;
  /** white + draws + black */
  games: number;
  white: number;
  draws: number;
  black: number;
  averageRating: number;
}

export type OutOfBookReason = "rate_limited" | "server_error" | "network" | "timeout" | "bad_response";

export interface ExplorerResult {
  /** Sorted by games, descending. */
  moves: ExplorerMove[];
  /** white + draws + black of the position. */
  totalGames: number;
  opening: { eco: string; name: string } | null;
  /** Set only when Lichess couldn't answer; then moves is [] and totalGames is 0. */
  unavailable?: OutOfBookReason;
}

/**
 * What one lookup() did, reported through ExplorerClientOptions.onLookup (#104).
 * Deliberately small: no token, URL, headers or FEN (NFR-12, NFR-17).
 */
export interface ExplorerLookupEvent {
  /** hit: served from the cache; miss: a network request was made; cooldown: skipped the network because of an earlier failure/429 back-off; shared: joined an identical in-flight lookup (no own request). */
  cache: "hit" | "miss" | "cooldown" | "shared";
  /** Wall time from lookup() call to the result settling, ms (from the client's now()). */
  ms: number;
  /** HTTP status when a response arrived (miss only); absent on timeout/network error or no request. */
  status?: number;
  /** Set when the result is unavailable: the OutOfBookReason returned. */
  unavailable?: OutOfBookReason;
  /** On a 429 or failure that starts a cooldown: how long the client will now pause, ms. */
  backoffMs?: number;
}

export interface LookupOptions {
  ratings: number[];
  speeds: string[];
}

export interface ExplorerCache {
  get(key: string, nowMs: number): ExplorerResult | undefined;
  set(key: string, value: ExplorerResult, nowMs: number): void;
}

/** A misconfiguration (missing or rejected token). Never carries the token itself. */
export class ExplorerConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExplorerConfigError";
  }
}
