// The headline above the board and the top bar's game summary (#117, the modern look's page shell).
// Every word here is written by code from the game state: the move number and side to play from the
// position, the last move's SAN from GameView.moves, the result from GameView, and the material line
// from a plain piece count (material.ts). Nothing comes from the tutor or the model (FR-10).
// The status line (statusText, the live region) is unchanged; this is an additional, visual element.
import type { GameView, MoveView } from "@chess-tutor/chess-core";
import { sideToMove } from "./chess-rules.ts";
import { boardFen, canRetryBot, isPlayersTurn, type GameState } from "./game-state.ts";
import { materialFromFen } from "./material.ts";
import { gameStrength } from "./Strength.tsx";

const COLOR_NAME = { w: "White", b: "Black" } as const;

/** A move with its number, as in a score sheet: "9.Nf3" for White, "9…Bb7" for Black. */
export function moveLabel(moves: readonly MoveView[], index: number): string {
  const n = Math.floor(index / 2) + 1;
  return `${n}${index % 2 === 0 ? "." : "…"}${moves[index]!.san}`;
}

function fullMoveNumber(fen: string): number {
  const n = Number(fen.split(" ")[5]);
  return Number.isInteger(n) && n > 0 ? n : 1;
}

function resultLabel(game: GameView): string {
  return game.result === "1/2-1/2" ? "½-½" : game.result;
}

/** The small label: "Move 10 · White to play", "Game over · 1-0", "Game abandoned". */
export function headlineLabel(state: GameState): string {
  const g = state.game;
  if (!g) {
    if (state.notFound) return "Game not found";
    if (state.loading || state.reconnecting) return "Loading";
    return "New game";
  }
  if (g.status === "abandoned") return "Game abandoned";
  if (g.status === "finished") return `Game over · ${resultLabel(g)}`;
  const fen = boardFen(state);
  return `Move ${fullMoveNumber(fen)} · ${COLOR_NAME[sideToMove(fen)]} to play`;
}

function endText(game: GameView): string {
  const r = game.result;
  const playerWon = (r === "1-0" && game.playerColor === "w") || (r === "0-1" && game.playerColor === "b");
  switch (game.endReason) {
    case "checkmate":
      return playerWon ? "Checkmate. You won." : "Checkmate. The bot won.";
    case "resigned":
      return playerWon ? "The bot resigned. You won." : "You resigned.";
    case "stalemate":
      return "Draw by stalemate.";
    case "threefold_repetition":
      return "Draw by threefold repetition.";
    case "insufficient_material":
      return "Draw by insufficient material.";
    case "fifty_moves":
      return "Draw by the fifty-move rule.";
    case "abandoned":
      return "This game was abandoned.";
    case null:
      return "The game is over.";
  }
}

/** The headline: "Your move. The bot played 9…Bb7.", "You played 10.Bd3. The bot is thinking.", the result. */
export function headlineText(state: GameState): string {
  const g = state.game;
  if (!g) {
    if (state.notFound) return "That game could not be found.";
    if (state.loading || state.reconnecting) return "Loading the game…";
    return "Pick a side and start a game.";
  }
  if (g.status === "abandoned") return "This game was abandoned.";
  if (g.status === "finished") return endText(g);
  if (state.reconnecting) return "Reconnecting to the server…";
  const lastIndex = g.moves.length - 1;
  const last = g.moves[lastIndex];
  if (state.pendingFen !== null) return "The bot is thinking.";
  if (g.botThinking) {
    return last?.by === "player" ? `You played ${moveLabel(g.moves, lastIndex)}. The bot is thinking.` : "The bot is thinking.";
  }
  if (isPlayersTurn(state)) {
    return last?.by === "bot" ? `Your move. The bot played ${moveLabel(g.moves, lastIndex)}.` : "Your move.";
  }
  if (canRetryBot(state)) return "The bot did not move.";
  return "Waiting for the server.";
}

function points(n: number): string {
  return `${n} point${n === 1 ? "" : "s"} of material`;
}

/** The deck under the headline: the material count from the player's side, or a neutral line. */
export function headlineDeck(state: GameState): string {
  const g = state.game;
  if (!g) {
    if (state.notFound || state.loading || state.reconnecting) return "";
    return "Choose your color and the bot's strength, then start a new game.";
  }
  const m = materialFromFen(boardFen(state));
  const me = g.playerColor;
  const them = me === "w" ? "b" : "w";
  const diff = m[me].points - m[them].points;
  if (diff === 0) return "Material is level.";
  return diff > 0 ? `You are up ${points(diff)}.` : `You are down ${points(-diff)}.`;
}

/** The top bar's one-line summary: "You have White · Bot 1400", from the game's own strength. */
export function gameSummary(game: GameView | null): string {
  if (!game) return "No game in progress";
  const verb = game.status === "playing" ? "have" : "had";
  return `You ${verb} ${COLOR_NAME[game.playerColor]} · Bot ${gameStrength(game)}`;
}
