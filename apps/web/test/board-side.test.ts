// The 'You' / 'Bot' rows above and below the board, with captured pieces and the material
// lead (#42, FR-20, FR-4). The lead is a piece count, labelled so it can't pass for an eval (FR-10).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BoardSide } from "../src/BoardSide.tsx";
import { boardFen, gameReducer, initialGameState } from "../src/game-state.ts";
import { START_FEN, view } from "./fixtures.ts";

// Black's b8 knight and White's e-pawn are gone: White is +2.
const WHITE_UP_KNIGHT_FOR_PAWN = "r1bqkbnr/pppppppp/8/8/8/8/PPPP1PPP/RNBQKBNR w KQkq - 0 3";

function html(fen: string, playerColor: "w" | "b", side: "top" | "bottom"): string {
  return renderToStaticMarkup(createElement(BoardSide, { fen, playerColor, side }));
}

function advantage(out: string): string | null {
  return out.match(/data-testid="material-(?:you|bot)"[^>]*>([^<]*)</)?.[1] ?? null;
}

describe("BoardSide: the modern rows (#120)", () => {
  const row = (side: "top" | "bottom", strength: number | null, playerColor: "w" | "b" = "w") =>
    renderToStaticMarkup(createElement(BoardSide, { fen: START_FEN, playerColor, side, strength }));
  // The pill's two texts: the number sighted users see, and the words a screen reader reads (#125).
  const pill = (out: string) => {
    const m = out.match(
      /<span class="rating-pill"[^>]*><span aria-hidden="true">([^<]*)<\/span><span class="visually-hidden">([^<]*)<\/span><\/span>/,
    );
    return m ? { seen: m[1], read: m[2] } : null;
  };

  it("the bot's row carries the game's own strength in a pill", () => {
    expect(pill(row("top", 1700))?.seen).toBe("1700");
    expect(row("top", 1700)).toContain('title="Bot strength 1700"');
  });

  it("a screen reader reads the pill as 'Bot strength N' (#125)", () => {
    expect(pill(row("top", 1700))?.read).toBe("Bot strength 1700");
    expect(pill(row("top", 1400))?.read).toBe("Bot strength 1400");
  });

  it("no pill without a game, and never on the player's row", () => {
    expect(row("top", null)).not.toContain("rating-pill");
    expect(html(START_FEN, "w", "top")).not.toContain("rating-pill");
    expect(row("bottom", 1700)).not.toContain("rating-pill");
  });

  it("a colour dot shows each side's pieces", () => {
    expect(row("top", null, "w")).toContain('<span class="side-dot" data-piece-color="b" role="img" aria-label="Black pieces"></span>');
    expect(row("bottom", null, "w")).toContain('<span class="side-dot" data-piece-color="w" role="img" aria-label="White pieces"></span>');
    expect(row("bottom", null, "b")).toContain('data-piece-color="b"');
  });

  it("keeps the names Bot and You", () => {
    expect(row("top", 1400)).toContain('<span class="side-name">Bot</span>');
    expect(row("bottom", 1400)).toContain('<span class="side-name">You</span>');
  });
});

describe("BoardSide", () => {
  it("labels the top row Bot and the bottom row You", () => {
    expect(html(START_FEN, "w", "top")).toContain('data-testid="side-bot"');
    expect(html(START_FEN, "w", "top")).toContain(">Bot<");
    expect(html(START_FEN, "w", "bottom")).toContain('data-testid="side-you"');
    expect(html(START_FEN, "w", "bottom")).toContain(">You<");
  });

  it("shows nothing for material when level", () => {
    for (const side of ["top", "bottom"] as const) {
      const out = html(START_FEN, "w", side);
      expect(advantage(out)).toBeNull();
      expect(out).not.toContain("data-piece=");
    }
  });

  it("+N only on the side ahead, labelled as a piece count, not an engine evaluation", () => {
    const you = html(WHITE_UP_KNIGHT_FOR_PAWN, "w", "bottom");
    const bot = html(WHITE_UP_KNIGHT_FOR_PAWN, "w", "top");
    expect(advantage(you)).toBe("+2");
    expect(advantage(bot)).toBeNull();
    expect(you).toContain('aria-label="Material: +2 (piece count, not an engine evaluation)"');
    expect(you).toContain('title="Material: +2 (piece count, not an engine evaluation)"');
  });

  it("captured pieces sit on the capturing side, as the opponent's glyphs", () => {
    const you = html(WHITE_UP_KNIGHT_FOR_PAWN, "w", "bottom");
    const bot = html(WHITE_UP_KNIGHT_FOR_PAWN, "w", "top");
    expect(you).toMatch(/data-piece="n"[^>]*data-count="1"[^>]*><span>♞</);
    expect(bot).toMatch(/data-piece="p"[^>]*data-count="1"[^>]*><span>♙</);
    expect(you).not.toContain('data-piece="p"');
  });

  it("follows orientation: as Black, the bottom row (You) is Black's", () => {
    const you = html(WHITE_UP_KNIGHT_FOR_PAWN, "b", "bottom");
    const bot = html(WHITE_UP_KNIGHT_FOR_PAWN, "b", "top");
    expect(you).toContain('data-testid="side-you"');
    expect(advantage(you)).toBeNull();
    expect(you).toContain('data-piece="p"');
    expect(advantage(bot)).toBe("+2");
    expect(bot).toContain('data-piece="n"');
  });

  it("a takeback (an earlier FEN from the server) clears the capture again", () => {
    const after = "rnbqkbnr/ppp1pppp/8/3P4/8/8/PPPP1PPP/RNBQKBNR b KQkq - 0 2";
    const before = "rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 2";
    let state = gameReducer(initialGameState, { type: "game_started", game: view({ fen: before }) });
    // The optimistic board (pendingFen) already shows the capture.
    state = gameReducer(state, { type: "move_attempted", uci: "e4d5", fen: after });
    expect(advantage(html(boardFen(state), "w", "bottom"))).toBe("+1");
    state = gameReducer(state, { type: "move_accepted", game: view({ fen: after }) });
    expect(advantage(html(boardFen(state), "w", "bottom"))).toBe("+1");
    state = gameReducer(state, { type: "request_started" });
    state = gameReducer(state, { type: "request_succeeded", game: view({ fen: before }) });
    const out = html(boardFen(state), "w", "bottom");
    expect(advantage(out)).toBeNull();
    expect(out).not.toContain("data-piece=");
  });
});
