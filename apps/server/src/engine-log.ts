import type { Analysis } from "@chess-tutor/chess-core";

/**
 * NFR-2: "A single analyze_position call returns in ≤ 1 s at the default depth". An analysis
 * that took longer than this is logged at info, so slow searches show at the default level.
 */
export const ENGINE_SLOW_MS = 1000;

/** Who asked for the analysis: the server's key-moment analyzer, or a tutor tool call. */
export type EngineLogSource = "coaching" | "tutor";

/** The logger methods used (pino's Logger fits). */
export interface EngineLog {
  debug(obj: object, msg: string): void;
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

/** Any engine-like object: Stockfish, the analyzer (no options) or the tutor's engine. */
export interface AnalyzeLike<O> {
  analyze(fen: string, opts?: O): Promise<Analysis>;
}

/** A logger fault must never change an analysis (its result or its error). */
function safely(fn: () => void): void {
  try {
    fn();
  } catch {
    // ignore
  }
}

/**
 * Wraps an engine so each analyze call writes one line (#104, NFR-2, NFR-17, IR-11):
 * "engine analysis" with source, ms (Analysis.timeMs), depth (reached) and multiPv (the number
 * of lines returned, not the number requested); debug, or info when ms > ENGINE_SLOW_MS. No FEN
 * on these. A rejection writes "engine analysis failed" at warn with source, the FEN and the
 * error message, then rejects with the same error. Options pass through unchanged (none when
 * the caller gave none).
 */
export function withEngineLog<O>(engine: AnalyzeLike<O>, log: EngineLog, source: EngineLogSource): AnalyzeLike<O> {
  return {
    async analyze(fen, opts) {
      let result: Analysis;
      try {
        result = await (opts === undefined ? engine.analyze(fen) : engine.analyze(fen, opts));
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        safely(() => log.warn({ source, fen, error }, "engine analysis failed"));
        throw err;
      }
      const fields = { source, ms: result.timeMs, depth: result.depth, multiPv: result.lines.length };
      safely(() => {
        if (result.timeMs > ENGINE_SLOW_MS) log.info(fields, "engine analysis");
        else log.debug(fields, "engine analysis");
      });
      return result;
    },
  };
}
