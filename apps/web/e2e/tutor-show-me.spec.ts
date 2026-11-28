// Hint, then "Show me" (#75: FR-8, FR-11, FR-12, FR-10), end to end against the real server with the
// fake Messages API (fake-tutor/). The fake answers a hint by calling analyze_position first, so the
// tool loop runs the real Stockfish, and the move it reveals is that tool result's best move: the
// answer is legal on the board and drawn there as an arrow.
import { expect, test } from "@playwright/test";
import { Chess } from "chess.js";
import { FAKE_MESSAGES } from "./fake-tutor/fake-anthropic.ts";
import { TUTOR_MS, newGameAsWhite, noTutorProblem, playAndWaitForBot, strongBot } from "./tutor-helpers.ts";

test('Hint asks a question; "Show me" reveals the engine\'s move on the board', async ({ page }) => {
  await strongBot(page);
  await page.goto("/");
  await newGameAsWhite(page);
  // 1.e4 is outside the player's repertoire (the London), so the bot's reply cannot start an
  // opponent_left_book question, and the strongest bot does not blunder on move one: no key moment
  // of the bot's move can replace the hint's question (the server lets it, see the #75 return).
  await playAndWaitForBot(page, "e2", "e4");

  const hint = page.getByTestId("tutor-hint");
  await expect(hint).toBeEnabled();
  await hint.click();
  const question = page.getByTestId("tutor-question");
  await expect(question).toHaveText(FAKE_MESSAGES.hint, { timeout: TUTOR_MS });
  await noTutorProblem(page);
  // Nothing is given away before Show me: no reveal and no reveal arrow.
  await expect(page.getByTestId("tutor-reveal")).toHaveCount(0);
  const board = page.getByTestId("board");
  // react-chessboard draws each arrow as a path with a marker "board-arrowhead-<i>-<from>-<to>".
  const arrows = board.locator('marker[id^="board-arrowhead-"]');
  await expect(arrows).toHaveCount(0);

  const showMe = page.getByTestId("tutor-show-me");
  await expect(showMe).toBeEnabled();
  await showMe.click();
  const reveal = page.getByTestId("tutor-reveal");
  await expect(reveal).toBeVisible();
  await expect(reveal).toContainText(/Answer: \S+/);
  const san = /Answer: (\S+)/.exec((await reveal.textContent()) ?? "")![1]!;

  // The answer is a legal move in the position on the board, and the board draws it.
  const fen = (await board.getAttribute("data-fen")) ?? "";
  const move = new Chess(fen).move(san);
  expect(move.san).toBe(san);
  await expect(arrows).toHaveCount(1);
  await expect(board.locator(`marker[id^="board-arrowhead-"][id$="-${move.from}-${move.to}"]`)).toHaveCount(1);
  await expect(board).toHaveAttribute("data-fen", fen);
  await noTutorProblem(page);
});
