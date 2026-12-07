// The tutor's cost line (#9, NFR-5): it fits a 320 px phone and reads well in both themes. The API is
// stubbed (as in board-side.spec.ts), so it does not depend on the server counting anything.
import type { GameView } from "@chess-tutor/chess-core";
import { expect, test } from "@playwright/test";

const game: GameView = {
  id: "e2e-tutor-spend",
  playerColor: "w",
  fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
  moves: [],
  status: "playing",
  result: "*",
  endReason: null,
  botThinking: false,
  tutor: { available: false, reason: "Coaching is paused.", thinking: false, question: null, reveal: null },
  notes: [],
  strength: 1400,
  spend: { gameUsd: 0.0001, monthUsd: 1234.56, monthlyCapUsd: 1250.5 },
};

for (const colorScheme of ["light", "dark"] as const) {
  test(`320 px, ${colorScheme}: the cost line fits and contrasts with the card`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width: 320, height: 800 });
    await page.route(`**/api/games/${game.id}/events`, (route) =>
      route.fulfill({
        status: 200,
        headers: { "content-type": "text/event-stream", "cache-control": "no-cache" },
        body: `event: state\ndata: ${JSON.stringify({ type: "state", game })}\n\n`,
      }),
    );
    await page.route(`**/api/games/${game.id}`, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(game) }),
    );
    await page.goto(`/games/${game.id}`);
    const line = page.getByTestId("tutor-spend");
    await expect(line).toHaveText("Tutor cost: under $0.01 this game, $1234.56 of $1250.50 this month");
    const m = await line.evaluate((el) => {
      const luminance = (css: string) => {
        const [r, g, b] = css.match(/[\d.]+/g)!.slice(0, 3).map((v) => {
          const c = Number(v) / 255;
          return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
      };
      const range = document.createRange();
      range.selectNodeContents(el);
      const text = range.getBoundingClientRect();
      const card = el.closest(".panel")!;
      const cardBox = card.getBoundingClientRect();
      const tones = [luminance(getComputedStyle(el).color), luminance(getComputedStyle(card).backgroundColor)];
      return {
        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        inside: text.left >= cardBox.left && text.right <= cardBox.right && text.bottom <= cardBox.bottom,
        contrast: (Math.max(...tones) + 0.05) / (Math.min(...tones) + 0.05),
        announced: el.closest("[aria-live], [role=status], [role=alert], [role=log]") !== null,
      };
    });
    expect(m.pageOverflow).toBe(0);
    expect(m.inside).toBe(true);
    expect(m.contrast).toBeGreaterThanOrEqual(4.5);
    expect(m.announced).toBe(false);
  });
}
