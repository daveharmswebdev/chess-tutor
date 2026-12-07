// Board UI: choose a color, play the sparring bot, take back, resign, retry a failed bot move,
// and the tutor panel with its board arrows. FR-1, FR-4, IR-5, #23; #7: FR-8, FR-11, FR-12, NFR-9.
// #47 (NFR-14): the address is the game (/games/<id>); popstate and the first render navigate.
// #42 (FR-20): 'Bot' / 'You' rows above and below the board, with captured pieces and material.
// #52 (FR-24): a graded try shows as a short pop-up over the 'Bot' row, not in the tutor panel.
// #54 (FR-25): the move list shows the tutor's notes (MoveList.tsx).
// #84 (FR-1, NFR-14): a bot-strength picker for new games, and the saved game's own strength.
// #117: the modern look's page shell: a top bar and a code-written headline (PageShell.tsx, FR-10).
// #118: the modern board, light and dark, following the OS theme live (board-theme.ts).
// #120: the new-game card (NewGameControls.tsx), the Bot row's rating pill; the page itself is
// AppView, which has no hooks, so tests can check its wiring (the top bar's New game only focuses).
import { BOT_STRENGTH, type Color } from "@chess-tutor/chess-core";
import { useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties } from "react";
import { Chessboard, type ChessboardOptions } from "react-chessboard";
import { BoardSide } from "./BoardSide.tsx";
import { boardStyleOptions, highlightStyle, useBoardTheme } from "./board-theme.ts";
import { createApiClient } from "./api.ts";
import { isOwnPiece, legalTargets, moveToUci } from "./chess-rules.ts";
import { ConnectionNotice } from "./ConnectionNotice.tsx";
import { createGameController, type GameController } from "./controller.ts";
import { GameActions } from "./GameActions.tsx";
import { MoveList } from "./MoveList.tsx";
import { NewGameControls } from "./NewGameControls.tsx";
import { focusNewGameControls, Headline, TopBar, type FocusDocument } from "./PageShell.tsx";
import { boardFen, errorText, gameReducer, initialGameState, isPlayersTurn, statusText, type GameState } from "./game-state.ts";
import { createStore } from "./store.ts";
import { GameStrength, gameStrength } from "./Strength.tsx";
import { TryToast } from "./TryToast.tsx";
import { chessboardArrows, TutorPanel } from "./TutorPanel.tsx";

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
  const theme = useBoardTheme();

  const squareStyles = useMemo(() => {
    const styles: Record<string, CSSProperties> = {};
    const last = game?.moves.at(-1);
    if (last && state.pendingFen === null) {
      styles[last.uci.slice(0, 2)] = highlightStyle("lastMove", theme);
      styles[last.uci.slice(2, 4)] = highlightStyle("lastMove", theme);
    }
    if (state.selected && myTurn) {
      styles[state.selected] = highlightStyle("selected", theme);
      const opponent: Color = playerColor === "w" ? "b" : "w";
      for (const t of legalTargets(fen, state.selected)) {
        styles[t] = highlightStyle(isOwnPiece(fen, t, opponent) ? "capture" : "target", theme);
      }
    }
    return styles;
  }, [game, state.pendingFen, state.selected, myTurn, fen, playerColor, theme]);

  // Tutor arrows (FR-8, FR-11): the open question's, or its reveal's; at most 3.
  const arrows = useMemo(() => chessboardArrows(state, theme), [state.tutor, theme]);

  const options: ChessboardOptions = {
    ...boardStyleOptions(theme),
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

  return (
    <AppView
      state={state}
      controller={controller}
      color={color}
      strength={strength}
      onColor={setColor}
      onStrength={setStrength}
      boardOptions={options}
      doc={document}
    />
  );
}

export interface AppViewProps {
  state: GameState;
  controller: GameController;
  /** The new-game card's choices (not the game's: those come from GameView). */
  color: Color;
  strength: number;
  onColor: (color: Color) => void;
  onStrength: (strength: number) => void;
  boardOptions: ChessboardOptions;
  /** Where the top bar's New game moves focus: the page's document. */
  doc: FocusDocument;
}

/**
 * The page for a given state: no hooks, so tests can walk its tree and call its handlers (#120).
 * The top bar's New game only moves focus to the new-game card; the card's Start game starts one.
 */
export function AppView({ state, controller, color, strength, onColor, onStrength, boardOptions, doc }: AppViewProps) {
  const game = state.game;
  const fen = boardFen(state);
  const myTurn = isPlayersTurn(state);
  const playerColor = game?.playerColor ?? color;
  const botStrength = game ? gameStrength(game) : null;
  const error = errorText(state);

  return (
    <div className="app">
      <TopBar game={game} onNewGame={() => focusNewGameControls(doc)} />
      <main className="page">
        <Headline state={state} />
        <div className="columns">
          <div className="board-column">
            <TryToast result={state.tryResult} />
            <BoardSide fen={fen} playerColor={playerColor} side="top" strength={botStrength} />
            <section className="board" data-testid="board" data-locked={myTurn ? "false" : "true"} data-fen={fen}>
              <Chessboard options={boardOptions} />
            </section>
            <BoardSide fen={fen} playerColor={playerColor} side="bottom" />
          </div>
          <aside className="side">
            <NewGameControls
              color={color}
              strength={strength}
              busy={state.busy || state.creating}
              onColor={onColor}
              onStrength={onStrength}
              onStart={() => void controller.newGame(color, strength)}
            />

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
