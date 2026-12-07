// The new-game card (#120, modern look; FR-1): Play as, the bot's strength, and Start game.
// Play as looks like a two-part White/Black switch but is still a radio group: a fieldset with the
// legend 'Play as' and two radios named color, so screen readers announce it as one and the arrow
// keys move between the halves. Each radio is see-through over its half (styles.css), so a click,
// a tap or Playwright's check() lands on the radio itself. The strength picker is unchanged
// (Strength.tsx). No hooks, so tests can render it on the server or call it directly.
import type { Color } from "@chess-tutor/chess-core";
import { NEW_GAME_CONTROLS_ID } from "./PageShell.tsx";
import { StrengthPicker } from "./Strength.tsx";

const OPTIONS: ReadonlyArray<{ color: Color; label: string; testId: string }> = [
  { color: "w", label: "White", testId: "color-white" },
  { color: "b", label: "Black", testId: "color-black" },
];

export interface NewGameControlsProps {
  color: Color;
  strength: number;
  /** A request is in flight or a game is being created: every control is disabled. */
  busy: boolean;
  onColor: (color: Color) => void;
  onStrength: (strength: number) => void;
  onStart: () => void;
}

export function NewGameControls({ color, strength, busy, onColor, onStrength, onStart }: NewGameControlsProps) {
  return (
    <div className="panel controls" id={NEW_GAME_CONTROLS_ID} tabIndex={-1}>
      <fieldset className="color-switch" disabled={busy}>
        <legend>Play as</legend>
        <div className="switch">
          {OPTIONS.map((o) => (
            <label key={o.color} className="switch-option">
              <input
                type="radio"
                name="color"
                data-testid={o.testId}
                checked={color === o.color}
                onChange={() => onColor(o.color)}
              />
              <span>{o.label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <StrengthPicker value={strength} disabled={busy} onChange={onStrength} />
      <button type="button" className="primary" data-testid="new-game" disabled={busy} onClick={onStart}>
        Start game
      </button>
    </div>
  );
}
