// The page shell of the modern look (#117): a slim top bar (the app name, a one-line summary of the
// game, a New game shortcut) and the headline above the board. The headline's words come from
// headline.ts, written by code from the game state, never by the tutor (FR-10). No hooks, so tests
// can render these on the server or call them directly.
import type { GameView } from "@chess-tutor/chess-core";
import type { GameState } from "./game-state.ts";
import { gameSummary, headlineDeck, headlineLabel, headlineText } from "./headline.ts";

/** The id of the new-game controls panel, which the top bar's New game button moves to. */
export const NEW_GAME_CONTROLS_ID = "new-game-controls";

export type FocusDocument = Pick<Document, "getElementById">;

/**
 * The top bar's New game: scroll to the new-game controls and focus the chosen color. It never
 * starts a game; the player picks a color and strength and presses the panel's own Start game.
 * While a request is in flight the fieldset is disabled and a disabled radio can't take focus, so
 * the panel itself (tabIndex -1) takes it then (#120).
 */
export function focusNewGameControls(doc: FocusDocument): void {
  const panel = doc.getElementById(NEW_GAME_CONTROLS_ID);
  if (!panel) return;
  panel.scrollIntoView({ block: "start" });
  const target = panel.querySelector<HTMLElement>('input[name="color"]:checked:not(:disabled)') ?? panel;
  target.focus({ preventScroll: true });
}

export function TopBar({ game, onNewGame }: { game: GameView | null; onNewGame: () => void }) {
  return (
    <header className="top-bar">
      <div className="top-bar-inner">
        <h1 className="app-name">The Chess Tutor</h1>
        <p className="top-bar-summary" data-testid="game-summary">
          {gameSummary(game)}
        </p>
        <button type="button" className="secondary" data-testid="top-new-game" onClick={onNewGame}>
          New game
        </button>
      </div>
    </header>
  );
}

export function Headline({ state }: { state: GameState }) {
  const deck = headlineDeck(state);
  return (
    <section className="headline" aria-label="Game">
      <p className="headline-label" data-testid="headline-label">
        {headlineLabel(state)}
      </p>
      <h2 className="headline-title" data-testid="headline">
        {headlineText(state)}
      </h2>
      {deck && (
        <p className="headline-deck" data-testid="headline-deck">
          {deck}
        </p>
      )}
    </section>
  );
}
