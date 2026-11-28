import type { ExplorerLookupEvent } from "@chess-tutor/explorer";

/** The logger methods used (pino's Logger fits). */
export interface ExplorerLog {
  debug(obj: object, msg: string): void;
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

/**
 * The explorer client's onLookup as a log line (#104, IR-8, NFR-12, NFR-17, IR-11):
 * "explorer lookup" with the event's fields flat (cache, ms, status, unavailable, backoffMs).
 * warn on a 429 or any unavailable result, info for a network miss, debug for hit, shared and
 * cooldown. The event carries no token, URL, headers or FEN, and only its known fields are
 * copied, so none can reach the line.
 */
export function logExplorerLookup(log: ExplorerLog): (event: ExplorerLookupEvent) => void {
  return (event) => {
    const fields: Record<string, unknown> = { cache: event.cache, ms: event.ms };
    if (event.status !== undefined) fields["status"] = event.status;
    if (event.unavailable !== undefined) fields["unavailable"] = event.unavailable;
    if (event.backoffMs !== undefined) fields["backoffMs"] = event.backoffMs;
    if (event.status === 429 || event.unavailable !== undefined) log.warn(fields, "explorer lookup");
    else if (event.cache === "miss") log.info(fields, "explorer lookup");
    else log.debug(fields, "explorer lookup");
  };
}
