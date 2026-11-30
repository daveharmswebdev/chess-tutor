// Board UI: choose a color, play the sparring bot, take back, resign, retry a failed bot move,
// and the tutor panel with its board arrows. FR-1, FR-4, IR-5, #23; #7: FR-8, FR-11, FR-12, NFR-9.
// #47 (NFR-14): the address is the game (/games/<id>); popstate and the first render navigate.
// #42 (FR-20): 'Bot' / 'You' rows above and below the board, with captured pieces and material.
// #52 (FR-24): a graded try shows as a short pop-up over the 'Bot' row, not in the tutor panel.
// #54 (FR-25): the move list shows the tutor's notes (MoveList.tsx).
// #84 (FR-1, NFR-14): a bot-strength picker for new games, and the saved game's own strength.
// #117: the modern look's page shell: a top bar and a code-written headline (PageShell.tsx, FR-10).
import { BOT_STRENGTH, type Color } from "@chess-tutor/chess-core";
import { useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties } from "react";
import { Chessboard, type ChessboardOptions } from "react-chessboard";
import { BoardSide } from "./BoardSide.tsx";
import { createApiClient } from "./api.ts";
import { isOwnPiece, legalTargets, moveToUci } from "./chess-rules.ts";
import { ConnectionNotice } from "./ConnectionNotice.tsx";
import { createGameController } from "./controller.ts";
import { GameActions } from "./GameActions.tsx";
import { MoveList } from "./MoveList.tsx";
import { focusNewGameControls, Headline, NEW_GAME_CONTROLS_ID, TopBar } from "./PageShell.tsx";
import { boardFen, gameReducer, initialGameState, isPlayersTurn, statusText } from "./game-state.ts";
import { createStore } from "./store.ts";
import { GameStrength, StrengthPicker } from "./Strength.tsx";
import { TryToast } from "./TryToast.tsx";
import { chessboardArrows, TutorPanel } from "./TutorPanel.tsx";

const SELECTED: CSSProperties = { background: "rgba(255, 213, 79, 0.55)" };
const LAST_MOVE: CSSProperties = { background: "rgba(155, 199, 0, 0.35)" };
const TARGET: CSSProperties = {
  background: "radial-gradient(circle, rgba(0, 0, 0, 0.25) 22%, transparent 24%)",
};
const CAPTURE_TARGET: CSSProperties = {
  background: "radial-gradient(circle, transparent 58%, rgba(0, 0, 0, 0.25) 60%)",
};

export function App() {
  const store = useMemo(() => createStore(gameReducer, initialGameState), []);
  const controller = useMemo(
    () =>
      createGameController({
        api: createApiClient(),
        openEvents: (url) => new EventSource(url),
        dispatch: store.dispatch,
        getState: store.getState,
        pushPath: (path) => window.history.pushState(null, "", path),
      }),
    [store],
  );
  useEffect(() => {
    const onPopState = () => void controller.navigate(window.location.pathname);
    window.addEventListener("popstate", onPopState);
    onPopState();
    return () => {
      window.removeEventListener("popstate", onPopState);
      controller.dispose();
    };
  }, [controller]);

  const state = useSyncExternalStore(store.subscribe, store.getState);
  const [color, setColor] = useState<Color>("w");
  const [strength, setStrength] = useState<number>(BOT_STRENGTH.default);

  const game = state.game;
  const fen = boardFen(state);
  const myTurn = isPlayersTurn(state);
  const playerColor = game?.playerColor ?? color;

  const squareStyles = useMemo(() => {
    const styles: Record<string, CSSProperties> = {};
    const last = game?.moves.at(-1);
    if (last && state.pendingFen === null) {
      styles[last.uci.slice(0, 2)] = LAST_MOVE;
      styles[last.uci.slice(2, 4)] = LAST_MOVE;
    }
    if (state.selected && myTurn) {
      styles[state.selected] = SELECTED;
      const opponent: Color = playerColor === "w" ? "b" : "w";
      for (const t of legalTargets(fen, state.selected)) {
        styles[t] = isOwnPiece(fen, t, opponent) ? CAPTURE_TARGET : TARGET;
      }
    }
    return styles;
  }, [game, state.pendingFen, state.selected, myTurn, fen, playerColor]);

  // Tutor arrows (FR-8, FR-11): the open question's, or its reveal's; at most 3.
  const arrows = useMemo(() => chessboardArrows(state), [state.tutor]);

  const options: ChessboardOptions = {
    id: "board",
    position: fen,
    boardOrientation: playerColor === "b" ? "black" : "white",
    allowDragging: myTurn,
    allowDrawingArrows: false,
    arrows,
    squareStyles,
    canDragPiece: ({ piece }) => myTurn && piece.pieceType.startsWith(playerColor),
    onPieceDrop: ({ sourceSquare, targetSquare }) => {
      if (!targetSquare || !moveToUci(fen, sourceSquare, targetSquare)) return false;
      void controller.play(sourceSquare, targetSquare);
      return true;
    },
    onSquareClick: ({ square }) => {
      void controller.clickSquare(square);
    },
  };

  const error = state.error;

  return (
    <div className="app">
      <TopBar game={game} onNewGame={() => focusNewGameControls(document)} />
      <main className="page">
        <Headline state={state} />
        <div className="columns">
          <div className="board-column">
            <TryToast result={state.tryResult} />
            <BoardSide fen={fen} playerColor={playerColor} side="top" />
            <section className="board" data-testid="board" data-locked={myTurn ? "false" : "true"} data-fen={fen}>
              <Chessboard options={options} />
            </section>
            <BoardSide fen={fen} playerColor={playerColor} side="bottom" />
          </div>
          <aside className="side">
            <div className="panel controls" id={NEW_GAME_CONTROLS_ID} tabIndex={-1}>
              <fieldset disabled={state.busy}>
                <legend>Play as</legend>
                <label>
                  <input
                    type="radio"
                    name="color"
                    data-testid="color-white"
                    checked={color === "w"}
                    onChange={() => setColor("w")}
                  />
                  White
                </label>
                <label>
                  <input
                    type="radio"
                    name="color"
                    data-testid="color-black"
                    checked={color === "b"}
                    onChange={() => setColor("b")}
                  />
                  Black
                </label>
              </fieldset>
              <StrengthPicker value={strength} disabled={state.busy} onChange={setStrength} />
              <button
                type="button"
                className="primary"
                data-testid="new-game"
                disabled={state.busy}
                onClick={() => void controller.newGame(color, strength)}
              >
                New game
              </button>
            </div>

            <div className="panel status" role="status" aria-live="polite">
              <p data-testid="status">{statusText(state)}</p>
              {error && (
                <p className="error" data-testid="status-error">
                  {error}
                </p>
              )}
              <GameStrength game={game} />
              <ConnectionNotice state={state} onNewGame={() => void controller.newGame(color, strength)} />
            </div>

            <div className="panel">
              <h2>Moves</h2>
              <MoveList moves={game?.moves ?? []} notes={game?.notes ?? []} />
              <GameActions state={state} controller={controller} />
            </div>

            <TutorPanel state={state} controller={controller} />
          </aside>
        </div>
      </main>
    </div>
  );
}
