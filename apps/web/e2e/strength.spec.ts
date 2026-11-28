// Bot strength (#84: FR-1 as amended by A11, NFR-14): the player picks it before New game, the game
// in progress shows its own strength, and a reload shows the saved game's strength, not the picker's.
import { BOT_STRENGTH } from "@chess-tutor/chess-core";
import { expect, test } from "@playwright/test";

test("a picked strength is saved with the game and survives a reload", async ({ page }) => {
  await page.goto("/");
  const picker = page.getByTestId("strength");
  await expect(picker).toHaveValue(String(BOT_STRENGTH.default));
  await expect(page.getByTestId("strength-approximate")).toHaveCount(0);
  await expect(page.getByTestId("game-strength")).toHaveCount(0);

  await picker.selectOption("900");
  await expect(page.getByTestId("strength-approximate")).toBeVisible();

  const posted = page.waitForRequest((r) => r.method() === "POST" && new URL(r.url()).pathname === "/api/games");
  await page.getByTestId("color-white").check();
  await page.getByTestId("new-game").click();
  expect((await posted).postDataJSON()).toEqual({ playerColor: "w", strength: 900 });
  await expect(page.getByTestId("status")).toHaveText("Your move.");
  await expect(page).toHaveURL(/\/games\/[^/]+$/);
  await expect(page.getByTestId("game-strength")).toHaveText("Bot strength: 900");
  await expect(page.getByTestId("game-strength-approximate")).toBeVisible();

  // After a reload the picker is back at its default; the game keeps the strength it was saved with.
  await page.reload();
  await expect(page.getByTestId("status")).toHaveText("Your move.");
  await expect(picker).toHaveValue(String(BOT_STRENGTH.default));
  await expect(page.getByTestId("game-strength")).toHaveText("Bot strength: 900");
  await expect(page.getByTestId("game-strength-approximate")).toBeVisible();
});

test("at 1320 and above there is no approximate note", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("strength").selectOption("1300");
  await expect(page.getByTestId("strength-approximate")).toBeVisible();
  await page.getByTestId("strength").selectOption("2000");
  await expect(page.getByTestId("strength-approximate")).toHaveCount(0);
  await page.getByTestId("new-game").click();
  await expect(page.getByTestId("game-strength")).toHaveText("Bot strength: 2000");
  await expect(page.getByTestId("game-strength-approximate")).toHaveCount(0);
});
