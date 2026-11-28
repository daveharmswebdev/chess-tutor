// Bot strength (#84: FR-1 as amended by A11, NFR-14): the picker on the new-game panel, and the
// strength of the game in progress, which comes from the saved game (GameView.strength), never the
// picker. Bounds and default from BOT_STRENGTH. No hooks, so tests can render it on the server.
import { BOT_STRENGTH, type GameView } from "@chess-tutor/chess-core";

/** Every strength the server accepts: min to max in steps. */
export function strengthOptions(): number[] {
  const options: number[] = [];
  for (let n = BOT_STRENGTH.min; n <= BOT_STRENGTH.max; n += BOT_STRENGTH.step) options.push(n);
  return options;
}

/** Below the engine's lowest UCI_Elo the strength comes from code-controlled weakening: approximate. */
export function isApproximate(strength: number): boolean {
  return strength < BOT_STRENGTH.uciEloMin;
}

/** The game's own strength; older servers send none, which means the default. */
export function gameStrength(game: GameView): number {
  return game.strength ?? BOT_STRENGTH.default;
}

function ApproximateNote({ testId }: { testId: string }) {
  return (
    <p className="strength-note" data-testid={testId}>
      {`Approximate: below ${BOT_STRENGTH.uciEloMin} the bot's rating is only a rough guide.`}
    </p>
  );
}

export function StrengthPicker({
  value,
  disabled,
  onChange,
}: {
  value: number;
  disabled: boolean;
  onChange: (strength: number) => void;
}) {
  return (
    <fieldset className="strength" disabled={disabled}>
      <legend>Bot strength (Lichess-style rating)</legend>
      <select
        data-testid="strength"
        aria-label="Bot strength"
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      >
        {strengthOptions().map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
      {isApproximate(value) && <ApproximateNote testId="strength-approximate" />}
    </fieldset>
  );
}

export function GameStrength({ game }: { game: GameView | null }) {
  if (!game) return null;
  const strength = gameStrength(game);
  return (
    <div className="game-strength">
      <p data-testid="game-strength">{`Bot strength: ${strength}`}</p>
      {isApproximate(strength) && <ApproximateNote testId="game-strength-approximate" />}
    </div>
  );
}
