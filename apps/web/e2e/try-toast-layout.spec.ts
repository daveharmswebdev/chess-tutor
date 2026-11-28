// The try result's pop-up never covers a board square, at phone widths too (#52, FR-24; review 086).
// The real app renders the real TryToast (#75): a game is started, the player clicks a move, and
// the server's tutor_attempt and tutor_reveal events arrive on the game's stream. The texts are the
// longest the pop-up can show (long SAN: promotion with check), which no real game produces on
// demand, so this spec serves the game API itself: page.route answers the REST calls and a
// stand-in EventSource (addInitScript) delivers the events once the move is on the board. The
// full flow against the real server is tutor-try.spec.ts. The full text stays in the DOM for
// screen readers; only the view can truncate.
import type { GameEvent, GameView, MoveView } from "@chess-tutor/chess-core";
import { expect, test, type Page } from "@playwright/test";

const WIDTHS = [320, 360, 375, 390, 412];
const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const AFTER_D4 = "rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1";
const D4: MoveView = { uci: "d2d4", san: "d4", by: "player" };

/** The longest lines: the SAN shown is the event's, the move clicked is d4 (layout only). */
const CASES: Array<{ text: string; correct: boolean; cpLoss: number; san: string; best?: string }> = [
  { text: "Nf3, correct. Only 0.1 off the best move", correct: true, cpLoss: 10, san: "Nf3" },
  { text: "Bf4, correct. Less than 0.1 off the best move", correct: true, cpLoss: 4, san: "Bf4" },
  { text: "exd8=Q+, correct. Less than 0.1 off the best move", correct: true, cpLoss: 4, san: "exd8=Q+" },
  { text: "exd8=N+, not quite. Best was exd8=Q+", correct: false, cpLoss: 600, san: "exd8=N+", best: "exd8=Q+" },
];

function game(id: string, overrides: Partial<GameView> = {}): GameView {
  return {
    id,
    playerColor: "w",
    fen: START_FEN,
    moves: [],
    status: "playing",
    result: "*",
    endReason: null,
    botThinking: false,
    tutor: {
      available: true,
      reason: null,
      thinking: false,
      question: {
        id: `q-${id}`,
        kind: "hint",
        message: "Which pawn takes the centre?",
        arrows: [],
        attemptFen: START_FEN,
        canReveal: true,
      },
      reveal: null,
    },
    notes: [],
    strength: 1400,
    ...overrides,
  };
}

/** The game API for one page: new games, the move d4, and the stand-in event stream. */
async function serveGames(page: Page): Promise<{ questionId: () => string }> {
  await page.addInitScript(() => {
    type Listener = (ev: { data?: unknown }) => void;
    class StreamStandIn {
      readyState = 1;
      readonly url: string;
      private readonly listeners = new Map<string, Listener[]>();
      constructor(url: string | URL) {
        this.url = String(url);
        (window as unknown as { __e2eStream?: StreamStandIn }).__e2eStream = this;
      }
      addEventListener(type: string, listener: Listener) {
        this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
      }
      close() {
        this.readyState = 2;
      }
      emit(event: { type: string }) {
        for (const l of this.listeners.get(event.type) ?? []) l({ data: JSON.stringify(event) });
      }
    }
    (window as unknown as { EventSource: unknown }).EventSource = StreamStandIn;
  });
  let n = 0;
  let current = game("none");
  await page.route("**/api/games", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    current = game(`layout-${++n}`);
    await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify(current) });
  });
  await page.route("**/api/games/*/moves", async (route) => {
    current = game(current.id, { fen: AFTER_D4, moves: [D4], botThinking: true, tutor: { ...current.tutor, question: null } });
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(current) });
  });
  await page.route("**/api/games/*", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(current) });
  });
  return { questionId: () => `q-${current.id}` };
}

async function emit(page: Page, event: GameEvent): Promise<void> {
  await page.evaluate((e) => (window as unknown as { __e2eStream: { emit(e: unknown): void } }).__e2eStream.emit(e), event);
}

for (const width of WIDTHS) {
  test(`the try pop-up covers no board square at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const served = await serveGames(page);
    await page.goto("/");
    for (const c of CASES) {
      await page.getByTestId("new-game").click();
      const question = page.getByTestId("tutor-question");
      await expect(question).toBeVisible();
      const questionId = served.questionId();
      await page.locator('[data-square="d2"]').click();
      await page.locator('[data-square="d4"]').click();
      await expect(page.getByTestId("move-item")).toHaveCount(1);

      const move: MoveView = { uci: D4.uci, san: c.san, by: "player" };
      await emit(page, { type: "tutor_attempt", questionId, move, correct: c.correct, cpLoss: c.cpLoss });
      if (c.best) await emit(page, { type: "tutor_reveal", reveal: { questionId, text: "x", move: { uci: "e7d8q", san: c.best, by: "player" }, arrows: [] } });

      const toast = page.getByTestId("try-toast");
      await expect(toast).toBeVisible();
      await expect(toast).toHaveAttribute("data-correct", String(c.correct));
      await expect(toast).toHaveAttribute("title", c.text);
      const box = await page.evaluate(() => {
        const region = document.querySelector(".try-toast-region")!;
        const el = region.querySelector(".try-toast")!;
        const toast = el.getBoundingClientRect();
        const board = document.querySelector('[data-testid="board"]')!.getBoundingClientRect();
        const square = document.querySelector('[data-square="a8"], [data-square="h1"]')!.getBoundingClientRect();
        return {
          toastBottom: toast.bottom,
          toastLeft: toast.left,
          toastRight: toast.right,
          boardTop: board.top,
          boardLeft: board.left,
          boardRight: board.right,
          squareTop: square.top,
          fullText: region.textContent,
          truncated: el.scrollWidth > el.clientWidth,
        };
      });
      const where = `${width}px "${c.text}": ${JSON.stringify(box)}`;
      expect(box.toastBottom, where).toBeLessThanOrEqual(box.boardTop);
      expect(box.toastBottom, where).toBeLessThanOrEqual(box.squareTop);
      expect(box.toastLeft, where).toBeGreaterThanOrEqual(box.boardLeft - 0.5);
      expect(box.toastRight, where).toBeLessThanOrEqual(box.boardRight + 0.5);
      expect(box.fullText, where).toContain(c.text);
      console.log(`layout ${width}px toastBottom=${box.toastBottom.toFixed(1)} boardTop=${box.boardTop.toFixed(1)} truncated=${box.truncated} "${c.text}"`);
    }
  });
}
