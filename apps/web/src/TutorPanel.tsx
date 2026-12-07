// Tutor panel (#7: FR-8, FR-11, FR-12, NFR-1, NFR-9): thinking and progress, the question,
// "Show me" and its reveal, failures, and why coaching is off. A graded try is not panel text: it
// shows as a pop-up near the board (TryToast, #52, FR-24).
// No hooks, so tests can render it on the server or call it directly. Everything shown comes
// from the server (GameView.tutor and tutor_* events); nothing here invents a move.
// The tutor card (#119): a 'Tutor' label (still the h2) with a 'Key moment' chip while a question is
// open, the question in a shaded serif box, Show me as the primary button and Hint under it.
// Last, one quiet line with what the tutor has cost (#9, NFR-5); no aria-live, so it is never announced.
import type { Arrow } from "react-chessboard";
import { arrowColor, type BoardTheme } from "./board-theme.ts";
import type { GameController } from "./controller.ts";
import { canHint, canReveal, tutorArrows, tutorStatusOf, type GameState } from "./game-state.ts";
import { spendText } from "./spend.ts";

export type TutorPanelHandlers = Pick<GameController, "hint" | "reveal">;

/** The tutor's arrows in react-chessboard's shape (`options.arrows`); at most 3, in the theme's red (#118). */
export function chessboardArrows(state: GameState, theme: BoardTheme = "light"): Arrow[] {
  return tutorArrows(state).map((a) => ({
    startSquare: a.from,
    endSquare: a.to,
    color: arrowColor(a.kind === "reveal" ? "reveal" : "question", theme),
  }));
}

export function TutorPanel({ state, controller }: { state: GameState; controller: TutorPanelHandlers }) {
  const game = state.game;
  const status = tutorStatusOf(state);
  const t = state.tutor;
  const reveal = t.question && t.reveal?.questionId === t.question.id ? t.reveal : null;
  // A Hint refused as coaching pauses: the same sentence is already the panel's reason (NFR-9).
  const notice = !status.available && t.notice === status.reason ? null : t.notice;
  const spend = game ? spendText(game.spend) : null;
  const idle = status.available && !status.thinking && !t.question && !t.failed && !t.notice;

  return (
    <div className="panel tutor" data-testid="tutor-panel">
      <div className="tutor-header">
        <h2>Tutor</h2>
        {t.open && t.question && (
          <span className="tutor-chip" data-testid="tutor-key-moment">
            Key moment
          </span>
        )}
      </div>
      {!game && <p className="muted">The tutor comments on key moments of your game once it starts.</p>}
      {game && !status.available && (
        <p className="muted" data-testid="tutor-unavailable">
          {status.reason ?? "Coaching is not available for this game."}
        </p>
      )}
      {game && idle && <p className="muted">The tutor will comment on key moments of your game here.</p>}
      {status.thinking && (
        <div className="tutor-thinking" data-testid="tutor-thinking" aria-live="polite">
          <p>Tutor is thinking...</p>
          {t.progress && (
            <p className="muted" data-testid="tutor-progress">
              {t.progress}
            </p>
          )}
        </div>
      )}
      {t.failed && (
        <p className="error" data-testid="tutor-failed">
          {t.failed}
        </p>
      )}
      {t.question && (
        <p className="tutor-question" data-testid="tutor-question">
          {t.question.message}
        </p>
      )}
      {reveal && (
        <div className="tutor-reveal" data-testid="tutor-reveal">
          <p>{reveal.text}</p>
          {reveal.move && (
            <p>
              Answer: <strong>{reveal.move.san}</strong>
            </p>
          )}
        </div>
      )}
      {notice && (
        <p className="muted" data-testid="tutor-notice">
          {notice}
        </p>
      )}
      {game && (
        <div className="actions tutor-actions">
          {t.open && t.question && (
            <button
              type="button"
              className="primary"
              data-testid="tutor-show-me"
              disabled={!canReveal(state)}
              onClick={() => void controller.reveal()}
            >
              Show me
            </button>
          )}
          <button type="button" data-testid="tutor-hint" disabled={!canHint(state)} onClick={() => void controller.hint()}>
            Hint
          </button>
        </div>
      )}
      {spend && (
        <p className="muted" data-testid="tutor-spend">
          {spend}
        </p>
      )}
    </div>
  );
}
