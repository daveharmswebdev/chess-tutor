// The headline above the board (#117): label, headline and deck, all written by code from the game
// state, never by the tutor or the model (FR-10).
import type { GameView, MoveView } from "@chess-tutor/chess-core";
import { describe, expect, it } from "vitest";
import { gameReducer, initialGameState, type GameState } from "../src/game-state.ts";
import { gameSummary, headlineDeck, headlineLabel, headlineText, moveLabel } from "../src/headline.ts";
import { AFTER_D4_D5_FEN, AFTER_D4_FEN, D4, D5, view } from "./fixtures.ts";

function started(overrides: Partial<GameView> = {}): GameState {
  return gameReducer(initialGameState, { type: "game_started", game: view(overrides) });
}

// Material positions: White gave a bishop for a knight (level), 1.e4 d5 2.exd5 (White a pawn up),
// and one where White is a knight down.
const LEVEL_FEN = "1r1qkb1r/ppp1pppp/5n2/3p1b2/3P4/4P3/PPP2PPP/RN1QKBNR w KQk - 0 5";
const WHITE_UP_PAWN_FEN = "rnbqkbnr/ppp1pppp/8/3P4/8/8/PPPP1PPP/RNBQKBNR b KQkq - 0 2";
const WHITE_DOWN_KNIGHT_FEN = "rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/R1BQKBNR b KQkq - 0 1";

const BB7: MoveView = { uci: "c8b7", san: "Bb7", by: "bot" };

/** 18 plies (9 full moves), the last one the bot's 9...Bb7, White to play move 10. */
function nineMoves(): MoveView[] {
  const moves: MoveView[] = [];
  for (let i = 0; i < 17; i++) moves.push({ uci: "a2a3", san: `m${i}`, by: i % 2 === 0 ? "player" : "bot" });
  moves.push(BB7);
  return moves;
}
const MOVE_10_FEN = "rn1qkb1r/pbpppppp/1p3n2/8/3P1B2/4PN2/PPP2PPP/RN1QKB1R w KQkq - 2 10";

describe("moveLabel", () => {
  it("numbers White's moves with a dot and Black's with an ellipsis", () => {
    expect(moveLabel([D4, D5], 0)).toBe("1.d4");
    expect(moveLabel([D4, D5], 1)).toBe("1…d5");
    expect(moveLabel(nineMoves(), 17)).toBe("9…Bb7");
  });
});

describe("headlineLabel", () => {
  it("names the move number and the side to play, from the position", () => {
    expect(headlineLabel(started())).toBe("Move 1 · White to play");
    expect(headlineLabel(started({ fen: AFTER_D4_FEN, moves: [D4], botThinking: true }))).toBe("Move 1 · Black to play");
    expect(headlineLabel(started({ fen: MOVE_10_FEN, moves: nineMoves() }))).toBe("Move 10 · White to play");
  });

  it("follows the move in flight", () => {
    const s = gameReducer(started(), { type: "move_attempted", uci: "d2d4", fen: AFTER_D4_FEN });
    expect(headlineLabel(s)).toBe("Move 1 · Black to play");
  });

  it("says when the game is over or abandoned", () => {
    expect(headlineLabel(started({ status: "finished", result: "1-0", endReason: "checkmate" }))).toBe("Game over · 1-0");
    expect(headlineLabel(started({ status: "finished", result: "1/2-1/2", endReason: "stalemate" }))).toBe("Game over · ½-½");
    expect(headlineLabel(started({ status: "abandoned", endReason: "abandoned" }))).toBe("Game abandoned");
  });

  it("has a label with no game, while loading and for a missing game", () => {
    expect(headlineLabel(initialGameState)).toBe("New game");
    expect(headlineLabel({ ...initialGameState, loading: true })).toBe("Loading");
    expect(headlineLabel({ ...initialGameState, notFound: true })).toBe("Game not found");
  });

  it("says Loading while reconnecting with no game yet (#120, review 133)", () => {
    expect(headlineLabel({ ...initialGameState, reconnecting: true })).toBe("Loading");
  });

  it("falls back to move 1 when the FEN's move number is missing or not a positive whole number", () => {
    const base = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0";
    expect(headlineLabel(started({ fen: base }))).toBe("Move 1 · White to play");
    expect(headlineLabel(started({ fen: `${base} 0` }))).toBe("Move 1 · White to play");
    expect(headlineLabel(started({ fen: `${base} x` }))).toBe("Move 1 · White to play");
    expect(headlineLabel(started({ fen: `${base} 2.5` }))).toBe("Move 1 · White to play");
  });
});

describe("headlineText", () => {
  it("on the player's move names the bot's last move with its number", () => {
    expect(headlineText(started({ fen: MOVE_10_FEN, moves: nineMoves() }))).toBe("Your move. The bot played 9…Bb7.");
    expect(headlineText(started({ fen: AFTER_D4_D5_FEN, moves: [D4, D5] }))).toBe("Your move. The bot played 1…d5.");
    expect(headlineText(started({ playerColor: "b", fen: AFTER_D4_FEN, moves: [{ ...D4, by: "bot" }] }))).toBe(
      "Your move. The bot played 1.d4.",
    );
  });

  it("on the first move of the game just says it is the player's move", () => {
    expect(headlineText(started())).toBe("Your move.");
  });

  it("while the bot thinks, names the player's last move", () => {
    expect(headlineText(started({ fen: AFTER_D4_FEN, moves: [D4], botThinking: true }))).toBe(
      "You played 1.d4. The bot is thinking.",
    );
    expect(headlineText(started({ playerColor: "b", botThinking: true }))).toBe("The bot is thinking.");
    const inFlight = gameReducer(started(), { type: "move_attempted", uci: "d2d4", fen: AFTER_D4_FEN });
    expect(headlineText(inFlight)).toBe("The bot is thinking.");
  });

  it("after a bot failure says the bot did not move", () => {
    expect(headlineText(started({ fen: AFTER_D4_FEN, moves: [D4] }))).toBe("The bot did not move.");
  });

  it("says how the game ended, from the player's side", () => {
    expect(headlineText(started({ status: "finished", result: "1-0", endReason: "checkmate" }))).toBe("Checkmate. You won.");
    expect(headlineText(started({ status: "finished", result: "0-1", endReason: "checkmate" }))).toBe("Checkmate. The bot won.");
    expect(headlineText(started({ status: "finished", result: "0-1", endReason: "resigned" }))).toBe("You resigned.");
    expect(headlineText(started({ playerColor: "b", status: "finished", result: "0-1", endReason: "resigned" }))).toBe(
      "The bot resigned. You won.",
    );
    expect(headlineText(started({ status: "finished", result: "1/2-1/2", endReason: "stalemate" }))).toBe("Draw by stalemate.");
    expect(headlineText(started({ status: "finished", result: "1/2-1/2", endReason: "threefold_repetition" }))).toBe(
      "Draw by threefold repetition.",
    );
    expect(headlineText(started({ status: "finished", result: "1/2-1/2", endReason: "insufficient_material" }))).toBe(
      "Draw by insufficient material.",
    );
    expect(headlineText(started({ status: "finished", result: "1/2-1/2", endReason: "fifty_moves" }))).toBe(
      "Draw by the fifty-move rule.",
    );
    expect(headlineText(started({ status: "finished", result: "1-0", endReason: null }))).toBe("The game is over.");
    expect(headlineText(started({ status: "abandoned", endReason: "abandoned" }))).toBe("This game was abandoned.");
  });

  it("with no game invites a new one; loading and missing games say so", () => {
    expect(headlineText(initialGameState)).toBe("Pick a side and start a game.");
    expect(headlineText({ ...initialGameState, loading: true })).toBe("Loading the game…");
    expect(headlineText({ ...initialGameState, notFound: true })).toBe("That game could not be found.");
  });

  it("while reconnecting says so", () => {
    expect(headlineText({ ...started(), reconnecting: true })).toBe("Reconnecting to the server…");
  });

  it("while reconnecting with no game yet says it is loading (#120, review 133)", () => {
    expect(headlineText({ ...initialGameState, reconnecting: true })).toBe("Loading the game…");
  });

  it("a finished game's result wins over reconnecting", () => {
    expect(headlineText({ ...started({ status: "finished", result: "1-0", endReason: "checkmate" }), reconnecting: true })).toBe(
      "Checkmate. You won.",
    );
  });

  it("while the bot thinks after a bot move (no player move last), just says it is thinking", () => {
    expect(headlineText(started({ fen: AFTER_D4_D5_FEN, moves: [D4, D5], botThinking: true }))).toBe("The bot is thinking.");
  });

  it("on the player's turn with the player's move last (no bot move to name), just says it is the player's move", () => {
    expect(headlineText(started({ fen: AFTER_D4_D5_FEN, moves: [D4, { ...D5, by: "player" }] }))).toBe("Your move.");
  });

  it("while a request is in flight says it is waiting for the server, not that the bot failed", () => {
    const yourTurn = gameReducer(started({ fen: AFTER_D4_D5_FEN, moves: [D4, D5] }), { type: "request_started" });
    expect(yourTurn.busy).toBe(true);
    expect(headlineText(yourTurn)).toBe("Waiting for the server.");
    const botsTurn = gameReducer(started({ fen: AFTER_D4_FEN, moves: [D4] }), { type: "request_started" });
    expect(headlineText(botsTurn)).toBe("Waiting for the server.");
  });
});

describe("headlineDeck", () => {
  it("reports the material count from the player's side (a piece count, not an evaluation)", () => {
    expect(headlineDeck(started())).toBe("Material is level.");
    expect(headlineDeck(started({ fen: LEVEL_FEN }))).toBe("Material is level.");
    expect(headlineDeck(started({ fen: WHITE_UP_PAWN_FEN }))).toBe("You are up 1 point of material.");
    expect(headlineDeck(started({ playerColor: "b", fen: WHITE_UP_PAWN_FEN }))).toBe("You are down 1 point of material.");
    expect(headlineDeck(started({ fen: WHITE_DOWN_KNIGHT_FEN }))).toBe("You are down 3 points of material.");
    expect(headlineDeck(started({ playerColor: "b", fen: WHITE_DOWN_KNIGHT_FEN }))).toBe("You are up 3 points of material.");
  });

  it("has a neutral line with no game, and none while loading or for a missing game", () => {
    expect(headlineDeck(initialGameState)).toBe("Choose your color and the bot's strength, then start a new game.");
    expect(headlineDeck({ ...initialGameState, loading: true })).toBe("");
    expect(headlineDeck({ ...initialGameState, notFound: true })).toBe("");
    expect(headlineDeck({ ...initialGameState, reconnecting: true })).toBe("");
  });
});

describe("gameSummary", () => {
  it("names the player's color and the game's own strength", () => {
    expect(gameSummary(view({ strength: 1800 }))).toBe("You have White · Bot 1800");
    expect(gameSummary(view({ playerColor: "b", strength: 900 }))).toBe("You have Black · Bot 900");
  });

  it("uses the default strength for an older server's game", () => {
    expect(gameSummary(view())).toBe("You have White · Bot 1400");
  });

  it("speaks in the past for a game that is over", () => {
    expect(gameSummary(view({ status: "finished", result: "1-0", endReason: "checkmate", strength: 1200 }))).toBe(
      "You had White · Bot 1200",
    );
    expect(gameSummary(view({ status: "abandoned", endReason: "abandoned", strength: 1200 }))).toBe("You had White · Bot 1200");
  });

  it("has a neutral line with no game", () => {
    expect(gameSummary(null)).toBe("No game in progress");
  });
});
