// Key moment -> question -> take back and try -> the try pop-up (#75: FR-7, FR-8, FR-24), end to
// end against the real server with the fake Messages API (fake-tutor/). The mistake is chosen by
// Stockfish from the actual position; the grading and the best move come from the server's engine.
// A wrong try is told so (✗, with the best move from the server's reveal); after taking that back,
// the same mistake is a new key moment, and the right try gets ✓.
import { expect, test } from "@playwright/test";
import { createEngineFromEnv, type Engine } from "@chess-tutor/engine";
import { FAKE_MESSAGES } from "./fake-tutor/fake-anthropic.ts";
import { BOT_REPLY_MS, TUTOR_MS, clickMove, movePlan, noTutorProblem, reachBlunderQuestion, strongBot, takeback } from "./tutor-helpers.ts";

let engine: Engine;
test.beforeAll(() => {
  engine = createEngineFromEnv();
});
test.afterAll(async () => {
  await engine.quit();
});

test("a blunder gets a question; a wrong try is told so, the right try gets the ✓ pop-up", async ({ page }) => {
  test.setTimeout(180_000);
  await strongBot(page);
  await page.goto("/");
  const question = page.getByTestId("tutor-question");
  const toast = page.getByTestId("try-toast");
  const moves = page.getByTestId("move-item");

  // The key moment: the tutor's question, with Show me, and no answer given away.
  const { before, mistake } = await reachBlunderQuestion(page, engine);
  await expect(question).toHaveText(FAKE_MESSAGES.player_blunder);
  await expect(page.getByTestId("tutor-show-me")).toBeEnabled();
  await expect(page.getByTestId("tutor-reveal")).toHaveCount(0);

  // Take back: the question stays, about the position before the mistake.
  await takeback(page);
  await expect(question).toHaveText(FAKE_MESSAGES.player_blunder);

  // Wrong try (the same mistake again): ✗ and the best move, from the server's reveal.
  await clickMove(page, mistake.from, mistake.to);
  await expect(toast).toBeVisible({ timeout: BOT_REPLY_MS + TUTOR_MS });
  await expect(toast).toHaveAttribute("data-correct", "false");
  await expect(toast).toHaveText(new RegExp(`^✗ ${escape(mistake.san)}, not quite\\. Best was \\S+$`));
  const best = /Best was (\S+)$/.exec((await toast.textContent()) ?? "")![1]!;
  await expect(question).toHaveCount(0);
  await expect(moves).toHaveCount(before.length + 2, { timeout: BOT_REPLY_MS });
  await expect(page.getByTestId("status")).toHaveText("Your move.");
  await noTutorProblem(page);

  // Take the wrong try back and play the mistake once more: a new key moment, a new question.
  await takeback(page);
  await expect(question).toHaveCount(0);
  await clickMove(page, mistake.from, mistake.to);
  await expect(moves).toHaveCount(before.length + 2, { timeout: BOT_REPLY_MS });
  await expect(question).toHaveText(FAKE_MESSAGES.player_blunder, { timeout: TUTOR_MS });

  // Right try: take back and play the best move the server named.
  await takeback(page);
  const right = movePlan(before, best);
  await clickMove(page, right.from, right.to);
  await expect(toast).toBeVisible({ timeout: BOT_REPLY_MS + TUTOR_MS });
  await expect(toast).toHaveAttribute("data-correct", "true");
  await expect(toast).toHaveText(new RegExp(`^✓ ${escape(right.san)}, correct\\.`));
  await expect(question).toHaveCount(0);
  await noTutorProblem(page);
});

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
