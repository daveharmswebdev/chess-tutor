// The Bot and You rows (#125): they fit a 320 px phone however many pieces are captured, the bot's
// rating pill is announced with words, and the colour dot's ring stands out from the page. The rows
// depend only on the game's FEN and strength, so the API is stubbed (as in move-notes.spec.ts).
import type { GameView } from "@chess-tutor/chess-core";
import { expect, test, type Page } from "@playwright/test";

const ROW_MAX_PX = 1.6 * 16;
const BARE_KINGS = "4k3/8/8/8/8/8/8/4K3 w - - 0 60";
const BOT_HAS_ALL = "rnbqkbnr/pppppppp/8/8/8/8/8/4K3 w kq - 0 60";

async function openGame(page: Page, fen: string): Promise<void> {
  const game: GameView = {
    id: "e2e-board-side",
    playerColor: "w",
    fen,
    moves: [],
    status: "playing",
    result: "*",
    endReason: null,
    botThinking: false,
    tutor: { available: false, reason: "Coaching is off: no API key is set.", thinking: false, question: null, reveal: null },
    notes: [],
    strength: 1400,
  };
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
  await expect(page.locator(".rating-pill")).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

/** Text is measured where it is painted (Ranges), so a shrunken or clipped element can't hide it. */
async function measure(page: Page, who: "bot" | "you") {
  return page.evaluate((who) => {
    const row = document.querySelector<HTMLElement>(`[data-testid="side-${who}"]`)!;
    const box = (r: DOMRect) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
    const textBox = (el: Element) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return box(range.getBoundingClientRect());
    };
    const captured = row.querySelector(".captured")!;
    const glyphs: Array<{ left: number; right: number }> = [];
    const walker = document.createTreeWalker(captured, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      for (let i = 0; i < node.length; i++) {
        const range = document.createRange();
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        const { left, right } = range.getBoundingClientRect();
        glyphs.push({ left, right });
      }
    }
    return {
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
      row: { ...box(row.getBoundingClientRect()), height: row.getBoundingClientRect().height },
      rowScroll: row.scrollWidth,
      rowClient: row.clientWidth,
      captured: box(captured.getBoundingClientRect()),
      parts: [...row.querySelectorAll(".side-name, .rating-pill, .material-lead")].map((el) => ({
        what: el.className,
        own: box(el.getBoundingClientRect()),
        text: textBox(el.querySelector("[aria-hidden]") ?? el),
      })),
      glyphs,
    };
  }, who);
}

type Case = { name: string; fen: string; rows: Array<{ who: "bot" | "you"; parts: string[]; glyphs: number }> };
const CASES: Case[] = [
  {
    name: "15 captures on both rows",
    fen: BARE_KINGS,
    rows: [
      { who: "bot", parts: ["side-name", "rating-pill"], glyphs: 15 },
      { who: "you", parts: ["side-name"], glyphs: 15 },
    ],
  },
  {
    name: "the bot has 15 captures and +39",
    fen: BOT_HAS_ALL,
    rows: [
      { who: "bot", parts: ["side-name", "rating-pill", "material-lead"], glyphs: 15 },
      { who: "you", parts: ["side-name"], glyphs: 0 },
    ],
  },
];

for (const c of CASES) {
  test(`320 px, ${c.name}: the rows fit, nothing is cut off`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await openGame(page, c.fen);
    for (const r of c.rows) {
      const m = await measure(page, r.who);
      const where = `${r.who}: ${JSON.stringify(m)}`;
      const ends = m.glyphs.length ? `${m.glyphs[0]!.left.toFixed(1)}-${m.glyphs.at(-1)!.right.toFixed(1)}` : "none";
      console.log(
        `rows 320px ${r.who} (${c.name}): page ${m.scroll}/${m.client}, row ${m.rowScroll}/${m.rowClient} x ${m.row.height.toFixed(1)}, glyphs ${ends}`,
      );
      expect.soft(m.scroll, where).toBeLessThanOrEqual(m.client);
      expect.soft(m.rowScroll, where).toBeLessThanOrEqual(m.rowClient);
      expect.soft(m.row.height, where).toBeLessThanOrEqual(ROW_MAX_PX + 0.1);
      expect.soft(m.row.right, where).toBeLessThanOrEqual(m.client);
      expect(m.parts.map((p) => p.what)).toEqual(r.parts);
      for (const p of m.parts) {
        for (const b of [p.own, p.text]) {
          expect.soft(b.left, `${p.what} ${where}`).toBeGreaterThanOrEqual(m.row.left - 0.5);
          expect.soft(b.right, `${p.what} ${where}`).toBeLessThanOrEqual(m.row.right + 0.5);
          expect.soft(b.top, `${p.what} ${where}`).toBeGreaterThanOrEqual(m.row.top - 0.5);
          expect.soft(b.bottom, `${p.what} ${where}`).toBeLessThanOrEqual(m.row.bottom + 0.5);
        }
        expect.soft(p.text.right, `${p.what} ${where}`).toBeLessThanOrEqual(p.own.right + 0.5);
      }
      expect(m.glyphs, where).toHaveLength(r.glyphs);
      m.glyphs.forEach((g, i) => {
        expect.soft(g.left, `glyph ${i} ${where}`).toBeGreaterThanOrEqual(m.captured.left - 0.5);
        expect.soft(g.right, `glyph ${i} ${where}`).toBeLessThanOrEqual(m.captured.right + 0.5);
        // Each piece can be told from the next: not piled on top of it.
        const next = m.glyphs[i + 1];
        if (next) expect.soft(next.left - g.left, `glyph ${i} ${where}`).toBeGreaterThanOrEqual((g.right - g.left) / 2);
      });
      // +N stands clear of the captures.
      const lead = m.parts.find((p) => p.what === "material-lead");
      if (lead) expect.soft(lead.own.left, where).toBeGreaterThanOrEqual(m.captured.right);
    }
  });
}

test("the bot's rating is announced as 'Bot strength 1400' and shown as 1400", async ({ page }) => {
  await openGame(page, BARE_KINGS);
  await expect(page.getByTestId("side-bot")).toMatchAriaSnapshot(`- text: /Bot strength 1400/`);
  // Sighted users see only the number: the words take no room in the pill.
  const pill = await page.locator(".rating-pill").evaluate((el) => ({
    pill: el.getBoundingClientRect().width,
    words: el.querySelector(".visually-hidden")!.getBoundingClientRect().width,
  }));
  expect(pill.words).toBeLessThanOrEqual(1);
  expect(pill.pill).toBeLessThan(60);
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`the colour dot's ring is at least 3:1 against the page (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await openGame(page, BARE_KINGS);
    const colors = await page.evaluate(() => ({
      bg: getComputedStyle(document.body).backgroundColor,
      rings: [...document.querySelectorAll(".side-dot")].map((d) => getComputedStyle(d).borderTopColor),
    }));
    const luminance = (rgb: string) => {
      const [r, g, b] = rgb.match(/\d+/g)!.slice(0, 3).map((v) => {
        const s = Number(v) / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    expect(colors.rings).toHaveLength(2);
    for (const ring of colors.rings) {
      const [hi, lo] = [luminance(ring), luminance(colors.bg)].sort((a, b) => b - a);
      const ratio = (hi! + 0.05) / (lo! + 0.05);
      console.log(`dot ring ${colorScheme}: ${ring} on ${colors.bg} = ${ratio.toFixed(2)}:1`);
      expect(ratio).toBeGreaterThanOrEqual(3);
    }
  });
}
