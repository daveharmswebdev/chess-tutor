// The page shell (#117): the top bar (name, game summary, a New game shortcut) and the headline.
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { gameReducer, initialGameState, statusText, type GameState } from "../src/game-state.ts";
import { focusNewGameControls, Headline, NEW_GAME_CONTROLS_ID, TopBar, type FocusDocument } from "../src/PageShell.tsx";
import { view } from "./fixtures.ts";

function byTestId(node: ReactNode, id: string): ReactElement<Record<string, unknown>> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = byTestId(child, id);
      if (found) return found;
    }
    return null;
  }
  if (!isValidElement<Record<string, unknown>>(node)) return null;
  if (node.props["data-testid"] === id) return node;
  return byTestId(node.props["children"] as ReactNode, id);
}

function fakeDocument(log: string[], present = true, radioDisabled = false): FocusDocument {
  const radio = { focus: (o?: FocusOptions) => void log.push(`focus radio ${JSON.stringify(o ?? {})}`) };
  const panel = {
    scrollIntoView: (o?: ScrollIntoViewOptions) => void log.push(`scroll ${JSON.stringify(o ?? {})}`),
    focus: (o?: FocusOptions) => void log.push(`focus panel ${JSON.stringify(o ?? {})}`),
    // Like the browser: ':not(:disabled)' matches no radio while the fieldset is disabled.
    querySelector: (sel: string) => {
      if (!sel.includes(":checked")) return null;
      if (radioDisabled && sel.includes(":not(:disabled)")) return null;
      return radio;
    },
  };
  return {
    getElementById: (id: string) => {
      log.push(`get ${id}`);
      return present ? (panel as unknown as HTMLElement) : null;
    },
  };
}

describe("TopBar", () => {
  it("shows the app name as the page's only h1", () => {
    const out = renderToStaticMarkup(createElement(TopBar, { game: null, onNewGame: () => {} }));
    expect(out.match(/<h1/g)).toHaveLength(1);
    expect(out).toMatch(/<h1[^>]*>The Chess Tutor<\/h1>/);
  });

  it("summarises the game with the game's own strength", () => {
    const out = renderToStaticMarkup(createElement(TopBar, { game: view({ playerColor: "b", strength: 1700 }), onNewGame: () => {} }));
    expect(out).toContain('data-testid="game-summary"');
    expect(out).toContain("You have Black · Bot 1700");
  });

  it("has a neutral summary with no game", () => {
    const out = renderToStaticMarkup(createElement(TopBar, { game: null, onNewGame: () => {} }));
    expect(out).toContain("No game in progress");
  });

  it("has a New game button that only moves to the new-game controls, never starts a game", () => {
    const log: string[] = [];
    const doc = fakeDocument(log);
    const bar = TopBar({ game: view(), onNewGame: () => focusNewGameControls(doc) });
    const button = byTestId(bar, "top-new-game");
    expect(button).not.toBeNull();
    expect(button!.props["type"]).toBe("button");
    expect(button!.props["children"]).toBe("New game");
    // It is not the real new-game button (data-testid "new-game", which e2e tests click).
    expect(byTestId(bar, "new-game")).toBeNull();
    (button!.props["onClick"] as () => void)();
    // Scrolls to the controls and focuses the chosen color: no request, no new game.
    expect(log).toEqual([`get ${NEW_GAME_CONTROLS_ID}`, 'scroll {"block":"start"}', 'focus radio {"preventScroll":true}']);
  });

  it("focuses the panel when the checked radio is disabled (a request is in flight, #120)", () => {
    const log: string[] = [];
    focusNewGameControls(fakeDocument(log, true, true));
    expect(log).toEqual([`get ${NEW_GAME_CONTROLS_ID}`, 'scroll {"block":"start"}', 'focus panel {"preventScroll":true}']);
  });

  it("does nothing when the controls are missing", () => {
    const log: string[] = [];
    focusNewGameControls(fakeDocument(log, false));
    expect(log).toEqual([`get ${NEW_GAME_CONTROLS_ID}`]);
  });
});

describe("Headline", () => {
  function started(): GameState {
    return gameReducer(initialGameState, { type: "game_started", game: view() });
  }

  it("renders the code-written label, headline and deck", () => {
    const out = renderToStaticMarkup(createElement(Headline, { state: started() }));
    expect(out).toContain('data-testid="headline-label"');
    expect(out).toContain("Move 1 · White to play");
    expect(out).toContain('data-testid="headline"');
    expect(out).toContain("Your move.");
    expect(out).toContain('data-testid="headline-deck"');
    expect(out).toContain("Material is level.");
    expect(out).not.toContain("<h1");
  });

  it("is not a live region (the status panel keeps that role) and leaves statusText as it was", () => {
    const out = renderToStaticMarkup(createElement(Headline, { state: started() }));
    expect(out).not.toContain("aria-live");
    expect(out).not.toContain('role="status"');
    expect(statusText(started())).toBe("Your move.");
    expect(statusText(initialGameState)).toBe("Choose a color and start a new game.");
  });

  it("leaves out an empty deck", () => {
    const out = renderToStaticMarkup(createElement(Headline, { state: { ...initialGameState, loading: true } }));
    expect(out).not.toContain('data-testid="headline-deck"');
  });
});
