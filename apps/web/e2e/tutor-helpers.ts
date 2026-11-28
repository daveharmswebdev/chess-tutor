// Shared steps for the tutor e2e specs (#75: FR-7, FR-8, FR-24). The API server runs with the fake
// Messages API (fake-tutor/), so the tutor speaks with scripted text while every move and score
// comes from the real Stockfish: the server's detection and grading, and the specs' own engine
// for choosing a mistake. Every wait is on page state.
import { expect, type Page } from "@playwright/test";
import { Chess } from "chess.js";
import type { Engine } from "@chess-tutor/engine";
import { pickMistake, type Mistake } from "../demo/mistake.ts";
import { fenFromSans } from "../demo/opening.ts";
import { FAKE_MESSAGES } from "./fake-tutor/fake-anthropic.ts";

export const BOT_REPLY_MS = 15_000;
/** The fake answers at once; the server still runs its own analysis and the tutor's tool calls. */
export const TUTOR_MS = 20_000;
/** A margin over the server's blunderCp (150): its deeper search may score the move differently. */
const MIN_LOSS_CP = 300;
/** The strongest bot (#84): it rarely blunders, so its own moves rarely start a key moment. */
const BOT_STRENGTH = 2500;
const MAX_GAMES = 4;

export function square(page: Page, sq: string) {
  return page.locator(`[data-square="${sq}"]`);
}

export async function clickMove(page: Page, from: string, to: string) {
  await square(page, from).click();
  await square(page, to).click();
}

export async function sansOnPage(page: Page): Promise<string[]> {
  return (await page.getByTestId("move-item").allTextContents()).map((s) => s.trim());
}

/** The move `san` in the position after `sans`, as squares to click. */
export function movePlan(sans: readonly string[], san: string): { from: string; to: string; san: string } {
  const m = new Chess(fenFromSans(sans)).move(san);
  return { from: m.from, to: m.to, san: m.san };
}

/** New games ask for the strongest bot (POST /api/games accepts `strength`, #84). */
export async function strongBot(page: Page): Promise<void> {
  await page.route("**/api/games", async (route) => {
    const req = route.request();
    if (req.method() !== "POST") return route.continue();
    const body = { ...((req.postDataJSON() as Record<string, unknown> | null) ?? {}), strength: BOT_STRENGTH };
    return route.continue({ postData: JSON.stringify(body), headers: { ...req.headers(), "content-type": "application/json" } });
  });
}

/** Starts a game as White and waits for "Your move.". */
export async function newGameAsWhite(page: Page): Promise<void> {
  await page.getByTestId("color-white").check();
  await page.getByTestId("new-game").click();
  await expect(page.getByTestId("status")).toHaveText("Your move.");
  await expect(page.getByTestId("move-item")).toHaveCount(0);
  await expect(page.getByTestId("tutor-unavailable")).toHaveCount(0);
}

/** Plays a move and waits for the bot's reply. */
export async function playAndWaitForBot(page: Page, from: string, to: string): Promise<void> {
  const moves = page.getByTestId("move-item");
  const before = await moves.count();
  await clickMove(page, from, to);
  await expect(moves).toHaveCount(before + 2, { timeout: BOT_REPLY_MS });
  await expect(page.getByTestId("status")).toHaveText("Your move.");
}

/** Takes back the bot's reply and the player's move. */
export async function takeback(page: Page): Promise<void> {
  const moves = page.getByTestId("move-item");
  const before = await moves.count();
  await page.getByTestId("takeback").click();
  await expect(moves).toHaveCount(before - 2);
  await expect(page.getByTestId("status")).toHaveText("Your move.");
}

/** Fails with the panel's text if the tutor failed or a Hint or Show me was refused. */
export async function noTutorProblem(page: Page): Promise<void> {
  for (const id of ["tutor-failed", "tutor-notice", "tutor-unavailable"]) {
    const loc = page.getByTestId(id);
    if (await loc.isVisible()) throw new Error(`${id}: ${await loc.textContent()}`);
  }
}

export interface BlunderQuestion {
  /** SAN of the moves before the mistake (the question's attempt position). */
  before: string[];
  mistake: Mistake;
}

/**
 * Plays 1.e4 and a mistake Stockfish chose from the actual position (demo/mistake.ts), until the
 * tutor asks its player_blunder question. A game where the bot's own move opened a question first
 * (then the mistake would be graded as a try instead) is started again.
 */
export async function reachBlunderQuestion(page: Page, engine: Engine): Promise<BlunderQuestion> {
  const question = page.getByTestId("tutor-question");
  for (let game = 0; game < MAX_GAMES; game++) {
    await newGameAsWhite(page);
    await playAndWaitForBot(page, "e2", "e4");
    const before = await sansOnPage(page);
    const mistake = await pickMistake(engine, fenFromSans(before), { minLossCp: MIN_LOSS_CP, skipKingMoves: true });
    if (!mistake) continue;
    if ((await question.isVisible()) || (await page.getByTestId("tutor-thinking").isVisible())) continue;
    await playAndWaitForBot(page, mistake.from, mistake.to);
    await expect(question.or(page.getByTestId("tutor-failed")).or(page.getByTestId("try-toast")).first()).toBeVisible({
      timeout: TUTOR_MS,
    });
    await noTutorProblem(page);
    if ((await question.isVisible()) && (await question.textContent()) === FAKE_MESSAGES.player_blunder) return { before, mistake };
  }
  throw new Error(`no player_blunder question in ${MAX_GAMES} games`);
}
