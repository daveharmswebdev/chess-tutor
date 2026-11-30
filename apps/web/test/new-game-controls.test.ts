// The new-game card (#120): Play as as a two-part White/Black switch that is still a radio group
// (fieldset + legend 'Play as', two radios named color), the strength picker, and Start game.
import type { Color } from "@chess-tutor/chess-core";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NewGameControls, type NewGameControlsProps } from "../src/NewGameControls.tsx";
import { NEW_GAME_CONTROLS_ID } from "../src/PageShell.tsx";

function props(log: string[], overrides: Partial<NewGameControlsProps> = {}): NewGameControlsProps {
  return {
    color: "w",
    strength: 1400,
    busy: false,
    onColor: (c: Color) => void log.push(`color ${c}`),
    onStrength: (n: number) => void log.push(`strength ${n}`),
    onStart: () => void log.push("start"),
    ...overrides,
  };
}

const html = (p: NewGameControlsProps) => renderToStaticMarkup(createElement(NewGameControls, p));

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

const radios = (out: string) => out.match(/<input[^>]*type="radio"[^>]*>/g) ?? [];

describe("NewGameControls: the Play as switch", () => {
  it("is still a radio group: one fieldset with the legend Play as and two radios named color", () => {
    const out = html(props([]));
    const fieldset = out.match(/<fieldset class="color-switch"[^>]*>(.*?)<\/fieldset>/)?.[1] ?? "";
    expect(fieldset).toMatch(/^<legend>Play as<\/legend>/);
    const inside = radios(fieldset);
    expect(inside).toHaveLength(2);
    for (const r of inside) expect(r).toContain('name="color"');
    expect(inside[0]).toContain('data-testid="color-white"');
    expect(inside[1]).toContain('data-testid="color-black"');
    expect(radios(out)).toHaveLength(2);
  });

  it("each radio sits in its own label with the visible text White or Black (its accessible name)", () => {
    const out = html(props([]));
    expect(out).toMatch(/<label class="switch-option"><input[^>]*data-testid="color-white"[^>]*\/><span>White<\/span><\/label>/);
    expect(out).toMatch(/<label class="switch-option"><input[^>]*data-testid="color-black"[^>]*\/><span>Black<\/span><\/label>/);
  });

  it("keeps checked and onChange: the chosen color is checked and a change reports the other", () => {
    const white = html(props([], { color: "w" }));
    expect(radios(white)[0]).toContain("checked");
    expect(radios(white)[1]).not.toContain("checked");
    const black = html(props([], { color: "b" }));
    expect(radios(black)[0]).not.toContain("checked");
    expect(radios(black)[1]).toContain("checked");

    const log: string[] = [];
    const tree = NewGameControls(props(log));
    (byTestId(tree, "color-black")!.props["onChange"] as () => void)();
    (byTestId(tree, "color-white")!.props["onChange"] as () => void)();
    expect(log).toEqual(["color b", "color w"]);
  });

  it("is disabled as a whole while a request is in flight", () => {
    expect(html(props([], { busy: true }))).toMatch(/<fieldset class="color-switch" disabled="">/);
    expect(html(props([], { busy: false }))).toMatch(/<fieldset class="color-switch">/);
  });
});

describe("NewGameControls: the card", () => {
  it("is the panel the top bar's New game focuses", () => {
    expect(html(props([]))).toMatch(new RegExp(`^<div class="panel controls" id="${NEW_GAME_CONTROLS_ID}" tabindex="-1">`));
  });

  it("has the strength picker with the chosen strength", () => {
    const out = html(props([], { strength: 1700 }));
    expect(out).toContain('data-testid="strength"');
    expect(out).toMatch(/<option value="1700" selected="">1700<\/option>/);
  });

  it("starts with a primary Start game button that is disabled while busy", () => {
    const out = html(props([]));
    expect(out).toMatch(/<button type="button" class="primary" data-testid="new-game">Start game<\/button>/);
    expect(html(props([], { busy: true }))).toMatch(/<button[^>]*data-testid="new-game" disabled="">Start game<\/button>/);
    const log: string[] = [];
    (byTestId(NewGameControls(props(log)), "new-game")!.props["onClick"] as () => void)();
    expect(log).toEqual(["start"]);
  });
});
