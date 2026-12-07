// The 'Bot' row above the board and the 'You' row below it, each with the pieces that side has
// captured and, for the side ahead only, '+N' material (#42, FR-20, FR-4). A piece count, labelled
// so it can't be read as an engine evaluation (FR-10). Uses no hooks.
// #120 (modern look): a dot in the side's piece colour before the name, and on the bot's row a pill
// with the game's own strength (GameView.strength via gameStrength, never the picker; none without
// a game). The row stays one line, no taller than the try pop-up laid over it (min-height 1.6rem).
// #125: a screen reader gets the pill's number with words (aria-label on a plain span is unreliable),
// and each captured piece is its own span, so a narrow row can move them closer together.
import type { Color } from "@chess-tutor/chess-core";
import { materialFromFen, type CapturablePiece } from "./material.ts";

const GLYPH: Record<Color, Record<CapturablePiece, string>> = {
  w: { p: "♙", n: "♘", b: "♗", r: "♖", q: "♕" },
  b: { p: "♟", n: "♞", b: "♝", r: "♜", q: "♛" },
};
const NAME: Record<CapturablePiece, string> = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen" };
const COLOR_NAME: Record<Color, string> = { w: "White", b: "Black" };

export interface BoardSideProps {
  /** The position on the board: boardFen(state). */
  fen: string;
  playerColor: Color;
  /** The top row is the bot's, the bottom row the player's. */
  side: "top" | "bottom";
  /** The game's own strength, shown on the bot's row; null (or absent) with no game: no pill. */
  strength?: number | null;
}

export function BoardSide({ fen, playerColor, side, strength = null }: BoardSideProps) {
  const who = side === "bottom" ? "you" : "bot";
  const color: Color = side === "bottom" ? playerColor : playerColor === "w" ? "b" : "w";
  const opponent: Color = color === "w" ? "b" : "w";
  const mine = materialFromFen(fen)[color];
  const label = `Material: +${mine.lead} (piece count, not an engine evaluation)`;
  return (
    <div className={`board-side ${side}`} data-testid={`side-${who}`} data-color={color}>
      <span className="side-dot" data-piece-color={color} role="img" aria-label={`${COLOR_NAME[color]} pieces`} />
      <span className="side-name">{who === "you" ? "You" : "Bot"}</span>
      {who === "bot" && strength !== null && (
        <span className="rating-pill" title={`Bot strength ${strength}`}>
          <span aria-hidden="true">{strength}</span>
          <span className="visually-hidden">{`Bot strength ${strength}`}</span>
        </span>
      )}
      <span className="captured" data-testid={`captured-${who}`} aria-label={`Captured by ${who === "you" ? "you" : "the bot"}`}>
        {mine.captured.map(({ type, count }) => (
          <span key={type} className="captured-group" data-piece={type} data-count={count} title={`${count} ${NAME[type]}${count > 1 ? "s" : ""}`}>
            {Array.from({ length: count }, (_, i) => (
              <span key={i}>{GLYPH[opponent][type]}</span>
            ))}
          </span>
        ))}
      </span>
      {mine.lead > 0 && (
        <span className="material-lead" data-testid={`material-${who}`} title={label} aria-label={label}>
          +{mine.lead}
        </span>
      )}
    </div>
  );
}
