import { Chess } from "chess.js";
import { playUci, sanOf } from "./moves.ts";
import { MATE_CP, scoreToCp } from "./score.ts";
import type { Color, DetectorInput, DetectorMeasurement, KeyMoment, Score } from "./types.ts";

/**
 * Decides whether the move just played is a key moment (FR-6) or not (FR-7: null).
 * Pure: no I/O. Throws when `move` is not legal in `fenBefore` (a caller bug).
 */
export function detect(input: DetectorInput): KeyMoment | null {
  return detectWithMeasurement(input).moment;
}

/**
 * The same decision as `detect` (FR-6, FR-7), plus the detector's own measured loss for
 * the mover (#106). `lossCp` is a measurement for logging near misses, not a key moment:
 * it is `max(0, bestEval - playedEval)` in centipawns from the mover's point of view, for
 * player and opponent moves alike, and null only when no loss could be computed (no
 * analysis of fenBefore, or no evaluation of a live position). Computed here, in one place,
 * so callers never recompute it (FR-10). Pure: no I/O. Throws like `detect`.
 */
export function detectWithMeasurement(input: DetectorInput): DetectorMeasurement {
  const { before, after, thresholds, playerColor } = input;

  const board = new Chess(input.fenBefore);
  const mover: Color = board.turn();
  const played = playUci(board, input.move); // throws on an illegal move
  const afterFen = board.fen();

  const bestLine = before.lines[0];
  if (!bestLine) return { moment: null, lossCp: null };
  const bestEval = scoreToCp(bestLine.score, mover, mover);

  // playedEval: if the move is one of before's multi-PV lines, use that line's score
  // (same search as bestEval, so the engine-best move always has loss 0). Otherwise
  // use the analysis of the position after the move.
  let playedEval: number;
  let playedScore: Score | null = null; // the score playedEval came from, if any
  const pvLine = before.lines.find((l) => l.moves[0] === input.move);
  const afterLine = after.lines[0];
  if (pvLine) {
    playedScore = pvLine.score;
    playedEval = scoreToCp(pvLine.score, mover, mover);
  } else if (afterLine) {
    playedScore = afterLine.score;
    playedEval = scoreToCp(afterLine.score, mover, board.turn());
  } else if (board.isCheckmate()) {
    playedEval = MATE_CP;
  } else if (board.isGameOver()) {
    playedEval = 0; // stalemate or another draw
  } else {
    return { moment: null, lossCp: null }; // no evaluation of a live position: nothing can be claimed
  }

  const loss = Math.max(0, bestEval - playedEval);

  // A mate for the same side before and after: the game is decided, so mate-length
  // changes are not mistakes (opponent_left_book can still apply below).
  const decidedMate =
    playedScore !== null &&
    bestLine.score.kind === "mate" &&
    playedScore.kind === "mate" &&
    Math.sign(bestEval) === Math.sign(playedEval);

  if (mover === playerColor) {
    if (decidedMate) return { moment: null, lossCp: loss };
    // Still clearly winning after the move (#16): stay quiet, unless the best move was
    // a forced mate for the player and the played move does not keep one.
    const keptMate =
      (playedScore !== null && playedScore.kind === "mate" && playedEval > 0) || board.isCheckmate();
    const missedMate = bestLine.score.kind === "mate" && bestEval > 0 && !keptMate;
    if (playedEval > thresholds.stillWinningCp && !missedMate) return { moment: null, lossCp: loss };
    const best = sanOf(input.fenBefore, before.bestMove);
    if (bestEval >= thresholds.missedWinCp && playedEval >= 0 && loss >= thresholds.missedWinCp) {
      return { moment: { kind: "missed_win", played: played.san, best, gainCp: loss }, lossCp: loss };
    }
    if (loss >= thresholds.blunderCp) {
      return { moment: { kind: "player_blunder", played: played.san, cpLoss: loss, best }, lossCp: loss };
    }
    return { moment: null, lossCp: loss };
  }

  // Opponent move. A finished game has no refutation to show.
  if (!decidedMate && loss >= thresholds.punishCp && afterLine) {
    const moment: KeyMoment = {
      kind: "punish_opponent",
      opponentMove: played.san,
      refutation: sanOf(afterFen, after.bestMove),
      gainCp: loss,
    };
    return { moment, lossCp: loss };
  }

  const book = input.repertoire?.continuations(input.history, playerColor) ?? null;
  if (book && book.moves.length > 0 && !book.moves.some((m) => m.uci === input.move)) {
    const moment: KeyMoment = {
      kind: "opponent_left_book",
      line: book.line,
      expected: book.moves.map((m) => m.san),
      played: played.san,
    };
    return { moment, lossCp: loss };
  }
  return { moment: null, lossCp: loss };
}
