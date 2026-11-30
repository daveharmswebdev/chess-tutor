// The tutor panel and the board arrows (#7: FR-8, FR-11, FR-12, NFR-1, NFR-9).
import type { GameEvent, GameView } from "@chess-tutor/chess-core";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { chessboardArrows, TutorPanel, type TutorPanelHandlers } from "../src/TutorPanel.tsx";
import { gameReducer, initialGameState, type GameAction, type GameState } from "../src/game-state.ts";
import { AFTER_D4_D5_FEN, AFTER_D4_FEN, BF4, D4, D5, NF3, question, reveal, tutorStatus, view } from "./fixtures.ts";

const afterD5 = (overrides: Partial<GameView> = {}) => view({ fen: AFTER_D4_D5_FEN, moves: [D4, D5], ...overrides });
const ev = (event: GameEvent): GameAction => ({ type: "server_event", event });

function at(game: GameView, ...actions: GameAction[]): GameState {
  return [{ type: "game_started", game } as GameAction, ...actions].reduce(gameReducer, initialGameState);
}

function handlers(log: string[] = []): TutorPanelHandlers {
  return { hint: async () => void log.push("hint"), reveal: async () => void log.push("reveal") };
}

function html(state: GameState): string {
  return renderToStaticMarkup(createElement(TutorPanel, { state, controller: handlers() }));
}

function button(out: string, id: string): string {
  return out.match(new RegExp(`<button[^>]*data-testid="${id}"[^>]*>`))?.[0] ?? "";
}

function byTestId(node: ReactNode, id: string): ReactElement<Record<string, unknown>> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = byTestId(child, id);
      if (found) return found;
    }
    return null;
  }
  if (!isValidElement<Record<string, unknown>>(node)) return null;
  if (node.props["data-testid"] === id) return node;
  return byTestId(node.props["children"] as ReactNode, id);
}

describe("tutor panel", () => {
  it("before a game: an intro line, no buttons", () => {
    const out = html(initialGameState);
    expect(out).toContain('data-testid="tutor-panel"');
    expect(out).not.toContain("tutor-hint");
  });

  it("shows the reason when coaching is unavailable, with Hint disabled (NFR-9)", () => {
    const out = html(at(afterD5({ tutor: tutorStatus({ available: false, reason: "Coaching is off: no API key is set." }) })));
    expect(out).toContain('data-testid="tutor-unavailable"');
    expect(out).toContain("Coaching is off: no API key is set.");
    expect(button(out, "tutor-hint")).toContain("disabled");
  });

  it("shows a fallback reason when the server gives none", () => {
    const { tutor: _t, ...legacy } = afterD5();
    const out = html(at(legacy as GameView));
    expect(out).toContain('data-testid="tutor-unavailable"');
    expect(out).toContain("Coaching is not available for this game.");
  });

  it("enables Hint on the player's turn with coaching available, and calls the controller", () => {
    const s = at(afterD5());
    expect(button(html(s), "tutor-hint")).not.toContain("disabled");
    expect(button(html(at(view({ fen: AFTER_D4_FEN, moves: [D4], botThinking: true }))), "tutor-hint")).toContain("disabled");
    const log: string[] = [];
    const el = byTestId(TutorPanel({ state: s, controller: handlers(log) }), "tutor-hint");
    (el!.props["onClick"] as () => void)();
    expect(log).toEqual(["hint"]);
  });

  it("shows thinking at once, then the latest progress label (NFR-1)", () => {
    let s = at(afterD5(), ev({ type: "tutor_thinking", kind: "opponent_left_book" }));
    expect(html(s)).toContain('data-testid="tutor-thinking"');
    expect(html(s)).toContain("Tutor is thinking");
    s = gameReducer(s, ev({ type: "tutor_progress", label: "Tutor is looking at the position…" }));
    s = gameReducer(s, ev({ type: "tutor_progress", label: "Checking Bf4…" }));
    const out = html(s);
    expect(out).toContain("Checking Bf4…");
    expect(out).not.toContain("Tutor is looking at the position…");
    expect(button(out, "tutor-hint")).toContain("disabled");
  });

  it("shows the question and an enabled Show me that calls the controller", () => {
    const s = at(afterD5(), ev({ type: "tutor_reply", question: question() }));
    const out = html(s);
    expect(out).toContain(question().message);
    expect(button(out, "tutor-show-me")).not.toContain("disabled");
    const log: string[] = [];
    const el = byTestId(TutorPanel({ state: s, controller: handlers(log) }), "tutor-show-me");
    (el!.props["onClick"] as () => void)();
    expect(log).toEqual(["reveal"]);
  });

  it("disables Show me when the question holds no reveal", () => {
    const out = html(at(afterD5(), ev({ type: "tutor_reply", question: question({ canReveal: false }) })));
    expect(button(out, "tutor-show-me")).toContain("disabled");
  });

  it("shows the reveal text and the answer move after Show me", () => {
    const out = html(at(afterD5(), ev({ type: "tutor_reply", question: question() }), { type: "tutor_reveal_received", reveal: reveal() }));
    expect(out).toContain('data-testid="tutor-reveal"');
    expect(out).toContain(reveal().text);
    expect(out).toContain("Bf4");
    expect(button(out, "tutor-show-me")).toContain("disabled");
  });

  // #52 (FR-24): the graded try shows as a pop-up near the board (TryToast), not in the panel.
  it("does not show the attempt result: it goes to the pop-up near the board", () => {
    const q = ev({ type: "tutor_reply", question: question() });
    const good = html(at(afterD5(), q, ev({ type: "tutor_attempt", questionId: "q1", move: BF4, correct: true, cpLoss: 0 })));
    expect(good).not.toContain('data-testid="tutor-attempt"');
    expect(good).not.toContain("correct");
    expect(good).not.toContain("tutor-show-me");
    const bad = html(at(afterD5(), q, ev({ type: "tutor_attempt", questionId: "q1", move: NF3, correct: false, cpLoss: 85 })));
    expect(bad).not.toContain('data-testid="tutor-attempt"');
    expect(bad).not.toContain("Not quite");
  });

  it("shows tutor_failed and a refused-request notice as plain messages", () => {
    const failed = html(at(afterD5(), ev({ type: "tutor_failed", message: "The tutor could not answer this time." })));
    expect(failed).toContain('data-testid="tutor-failed"');
    expect(failed).toContain("The tutor could not answer this time.");
    const notice = html(at(afterD5(), { type: "tutor_notice", message: "Not possible right now: the tutor is busy" }));
    expect(notice).toContain('data-testid="tutor-notice"');
    expect(notice).toContain("the tutor is busy");
  });

  it("is empty after the player's move, also when the try result and reveal arrive late (#51, FR-24)", () => {
    const fenAfterBf4 = "rnbqkbnr/ppp1pppp/8/3p4/3P1B2/8/PPP1PPPP/RN1QKBNR b KQkq - 1 2";
    const before = at(
      afterD5(),
      ev({ type: "tutor_reply", question: question() }),
      { type: "tutor_reveal_received", reveal: reveal() },
      { type: "tutor_notice", message: "Not possible right now: the tutor is busy" },
    );
    expect(html(before)).toContain('data-testid="tutor-question"');
    const moved = [
      { type: "move_attempted", uci: "c1f4", fen: fenAfterBf4 } as GameAction,
      { type: "move_accepted", game: view({ fen: fenAfterBf4, moves: [D4, D5, BF4], botThinking: true }) } as GameAction,
      ev({ type: "tutor_attempt", questionId: "q1", move: BF4, correct: false, cpLoss: 85 }),
      ev({ type: "tutor_reveal", reveal: reveal() }),
    ].reduce(gameReducer, before);
    const out = html(moved);
    for (const id of ["tutor-question", "tutor-attempt", "tutor-reveal", "tutor-failed", "tutor-notice", "tutor-show-me"]) {
      expect(out).not.toContain(`data-testid="${id}"`);
    }
    expect(out).not.toContain(question().message);
    expect(out).toContain("The tutor will comment on key moments of your game here.");
  });
});

// #119: the tutor card. A 'Key moment' chip only while a question is open (the condition that
// shows Show me); Show me is the primary button, Hint the secondary.
describe("tutor card (#119)", () => {
  const chip = 'data-testid="tutor-key-moment"';
  const q = ev({ type: "tutor_reply", question: question() });
  // A grade the page did not try from (no tryMove): the question closes but stays on the panel.
  const closeQ = ev({ type: "tutor_attempt", questionId: "q1", move: NF3, correct: false, cpLoss: 85 });

  it("keeps 'Tutor' as the card's heading, styled as its label", () => {
    expect(html(at(afterD5()))).toMatch(/<div class="tutor-header"><h2[^>]*>Tutor<\/h2>/);
    expect(html(initialGameState)).toMatch(/<h2[^>]*>Tutor<\/h2>/);
  });

  it("shows the Key moment chip while a question is open", () => {
    const s = at(afterD5(), q);
    expect(s.tutor.open).toBe(true);
    const out = html(s);
    expect(out).toContain(chip);
    expect(out).toContain(">Key moment<");
  });

  it("keeps the chip while the reveal shows on a still-open question", () => {
    const out = html(at(afterD5(), q, { type: "tutor_reveal_received", reveal: reveal() }));
    expect(out).toContain('data-testid="tutor-reveal"');
    expect(out).toContain(chip);
  });

  it("shows no chip before a game, when idle, thinking, unavailable, failed or with a notice", () => {
    const states = [
      initialGameState,
      at(afterD5()),
      at(afterD5(), ev({ type: "tutor_thinking", kind: "opponent_left_book" })),
      at(afterD5({ tutor: tutorStatus({ available: false, reason: "Coaching is off: no API key is set." }) })),
      at(afterD5(), ev({ type: "tutor_failed", message: "The tutor could not answer this time." })),
      at(afterD5(), { type: "tutor_notice", message: "Not possible right now: the tutor is busy" }),
    ];
    for (const s of states) expect(html(s)).not.toContain(chip);
  });

  it("drops the chip once the question closes, also with the reveal still shown", () => {
    const closed = at(afterD5(), q, closeQ);
    expect(closed.tutor.open).toBe(false);
    expect(html(closed)).toContain('data-testid="tutor-question"');
    expect(html(closed)).not.toContain(chip);
    const revealed = at(afterD5(), q, { type: "tutor_reveal_received", reveal: reveal() }, closeQ);
    expect(revealed.tutor.open).toBe(false);
    expect(html(revealed)).toContain('data-testid="tutor-reveal"');
    expect(html(revealed)).not.toContain(chip);
  });

  it("makes Show me the primary button and leaves Hint secondary, Show me first", () => {
    const out = html(at(afterD5(), q));
    expect(button(out, "tutor-show-me")).toMatch(/class="primary"/);
    expect(button(out, "tutor-hint")).not.toContain("primary");
    expect(out.indexOf("tutor-show-me")).toBeLessThan(out.indexOf("tutor-hint"));
  });
});

describe("board arrows", () => {
  it("maps the question's arrows to react-chessboard arrows", () => {
    const s = at(afterD5(), ev({ type: "tutor_reply", question: question() }));
    const arrows = chessboardArrows(s);
    expect(arrows).toHaveLength(1);
    expect(arrows[0]).toMatchObject({ startSquare: "c1", endSquare: "f4" });
    expect(typeof arrows[0]?.color).toBe("string");
  });

  it("passes at most 3 arrows, and a different color once revealed", () => {
    const many = ["a3", "b3", "c3", "d3"].map((to, i) => ({ from: `${"abcd"[i]}2`, to }));
    const s = at(afterD5(), ev({ type: "tutor_reply", question: question({ arrows: many }) }));
    expect(chessboardArrows(s)).toHaveLength(3);
    const r = gameReducer(s, { type: "tutor_reveal_received", reveal: reveal() });
    expect(chessboardArrows(r)).toHaveLength(1);
    expect(chessboardArrows(r)[0]?.color).not.toBe(chessboardArrows(s)[0]?.color);
  });

  it("colours the arrows in the theme's red, question and reveal different (#118)", () => {
    const s = at(afterD5(), ev({ type: "tutor_reply", question: question() }));
    const r = gameReducer(s, { type: "tutor_reveal_received", reveal: reveal() });
    expect(chessboardArrows(r, "light")[0]?.color).toBe("#A3261E");
    expect(chessboardArrows(r, "dark")[0]?.color).toBe("#B8382B");
    expect(chessboardArrows(s, "light")[0]?.color).toMatch(/^rgba\(163,38,30,/);
    expect(chessboardArrows(s, "dark")[0]?.color).toMatch(/^rgba\(184,56,43,/);
    for (const theme of ["light", "dark"] as const) {
      expect(chessboardArrows(s, theme)[0]?.color).not.toBe(chessboardArrows(r, theme)[0]?.color);
    }
  });

  it("passes none without an open question", () => {
    expect(chessboardArrows(initialGameState)).toEqual([]);
    expect(chessboardArrows(at(afterD5()))).toEqual([]);
  });
});
