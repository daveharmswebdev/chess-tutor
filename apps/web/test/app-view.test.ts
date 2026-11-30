// The App's wiring (#120, review 133): the top bar's New game only moves focus to the new-game
// controls (focusNewGameControls) and never starts a game; Start game does; the Bot row gets the
// game's own strength. AppView has no hooks, so its tree is walked and its handlers called.
import { BOT_STRENGTH } from "@chess-tutor/chess-core";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { AppView, type AppViewProps } from "../src/App.tsx";
import { BoardSide } from "../src/BoardSide.tsx";
import type { GameController } from "../src/controller.ts";
import { gameReducer, initialGameState, type GameState } from "../src/game-state.ts";
import { NewGameControls } from "../src/NewGameControls.tsx";
import { NEW_GAME_CONTROLS_ID, TopBar, type FocusDocument } from "../src/PageShell.tsx";
import { view } from "./fixtures.ts";

type El = ReactElement<Record<string, unknown>>;

function allOfType(node: ReactNode, type: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) {
    for (const child of node) allOfType(child, type, out);
    return out;
  }
  if (!isValidElement<Record<string, unknown>>(node)) return out;
  if (node.type === type) out.push(node);
  allOfType(node.props["children"] as ReactNode, type, out);
  return out;
}

/** A controller that records every method called on it. */
function recordingController(log: string[]): GameController {
  return new Proxy({} as GameController, {
    get: (_t, name) => (...args: unknown[]) => {
      log.push(`controller.${String(name)}(${args.map((a) => JSON.stringify(a)).join(",")})`);
      return Promise.resolve();
    },
  });
}

function fakeDocument(log: string[]): FocusDocument {
  const radio = { focus: () => void log.push("focus radio") };
  const panel = {
    scrollIntoView: () => void log.push("scroll"),
    focus: () => void log.push("focus panel"),
    querySelector: (sel: string) => (sel.includes(":checked") ? radio : null),
  };
  return {
    getElementById: (id: string) => {
      log.push(`get ${id}`);
      return panel as unknown as HTMLElement;
    },
  };
}

function props(log: string[], state: GameState = initialGameState): AppViewProps {
  return {
    state,
    controller: recordingController(log),
    color: "b",
    strength: 1700,
    onColor: () => {},
    onStrength: () => {},
    boardOptions: {},
    doc: fakeDocument(log),
  };
}

const started = (overrides: Parameters<typeof view>[0] = {}) =>
  gameReducer(initialGameState, { type: "game_started", game: view(overrides) });

describe("AppView: the top bar's New game", () => {
  it("calls focusNewGameControls on the document and never the controller's newGame", () => {
    for (const state of [initialGameState, started({ strength: 1200 })]) {
      const log: string[] = [];
      const bars = allOfType(AppView(props(log, state)), TopBar);
      expect(bars).toHaveLength(1);
      (bars[0]!.props["onNewGame"] as () => void)();
      expect(log).toEqual([`get ${NEW_GAME_CONTROLS_ID}`, "scroll", "focus radio"]);
      expect(log.join(" ")).not.toContain("controller.");
    }
  });

  it("Start game is the one that starts a game, with the chosen color and strength", () => {
    const log: string[] = [];
    const controls = allOfType(AppView(props(log)), NewGameControls);
    expect(controls).toHaveLength(1);
    (controls[0]!.props["onStart"] as () => void)();
    expect(log).toEqual(['controller.newGame("b",1700)']);
  });
});

describe("AppView: the rows above and below the board", () => {
  it("gives the Bot row the game's own strength, not the picker's", () => {
    const sides = allOfType(AppView(props([], started({ strength: 1200 }))), BoardSide);
    expect(sides.map((s) => [s.props["side"], s.props["strength"]])).toEqual([
      ["top", 1200],
      ["bottom", undefined],
    ]);
  });

  it("an older server's game without a strength shows the default", () => {
    const sides = allOfType(AppView(props([], started())), BoardSide);
    expect(sides[0]!.props["strength"]).toBe(BOT_STRENGTH.default);
  });

  it("no strength (so no pill) without a game", () => {
    const sides = allOfType(AppView(props([])), BoardSide);
    expect(sides.map((s) => s.props["strength"])).toEqual([null, undefined]);
  });
});
