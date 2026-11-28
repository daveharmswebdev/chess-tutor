// The bot-strength picker and the game's own strength (#84: FR-1 as amended by A11, NFR-14).
import { BOT_STRENGTH } from "@chess-tutor/chess-core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GameStrength, StrengthPicker, gameStrength, isApproximate, strengthOptions } from "../src/Strength.tsx";
import { view } from "./fixtures.ts";

function picker(value: number, disabled = false): string {
  return renderToStaticMarkup(createElement(StrengthPicker, { value, disabled, onChange: () => {} }));
}

function shown(game: Parameters<typeof GameStrength>[0]["game"]): string {
  return renderToStaticMarkup(createElement(GameStrength, { game }));
}

describe("strength picker", () => {
  it("offers 500 to 2500 in steps of 100, from BOT_STRENGTH", () => {
    const options = strengthOptions();
    expect(options[0]).toBe(BOT_STRENGTH.min);
    expect(options.at(-1)).toBe(BOT_STRENGTH.max);
    expect(options).toHaveLength((BOT_STRENGTH.max - BOT_STRENGTH.min) / BOT_STRENGTH.step + 1);
    expect(options.every((n, i) => i === 0 || n - options[i - 1]! === BOT_STRENGTH.step)).toBe(true);
    expect(options).toEqual(Array.from({ length: 21 }, (_, i) => 500 + 100 * i));
  });

  it("renders a labelled native select with every option, the default selected", () => {
    const out = picker(BOT_STRENGTH.default);
    expect(out).toContain("Bot strength (Lichess-style rating)");
    expect(out).toMatch(/<select[^>]*data-testid="strength"/);
    expect(out.match(/<option /g)).toHaveLength(21);
    expect(out).toMatch(/<option value="1400" selected="">1400<\/option>/);
    expect(out).toContain('<option value="500"');
    expect(out).toContain('<option value="2500"');
  });

  it("says the strength is approximate below 1320, not at 1320 and above", () => {
    expect(isApproximate(1300)).toBe(true);
    expect(isApproximate(BOT_STRENGTH.uciEloMin)).toBe(false);
    expect(isApproximate(1400)).toBe(false);
    expect(picker(1300)).toContain('data-testid="strength-approximate"');
    expect(picker(500)).toContain('data-testid="strength-approximate"');
    expect(picker(1400)).not.toContain('data-testid="strength-approximate"');
  });

  it("is disabled while a request is in flight", () => {
    expect(picker(1400, true)).toMatch(/<fieldset[^>]*disabled=""/);
  });
});

describe("game strength", () => {
  it("shows the game's own strength", () => {
    const out = shown(view({ strength: 900 }));
    expect(out).toMatch(/data-testid="game-strength"[^>]*>[^<]*900/);
    expect(out).toContain('data-testid="game-strength-approximate"');
  });

  it("falls back to 1400 for an older server that sends no strength", () => {
    const game = view();
    delete game.strength;
    expect(gameStrength(game)).toBe(BOT_STRENGTH.default);
    const out = shown(game);
    expect(out).toMatch(/data-testid="game-strength"[^>]*>[^<]*1400/);
    expect(out).not.toContain('data-testid="game-strength-approximate"');
  });

  it("has no approximate note at 1320", () => {
    expect(shown(view({ strength: 1320 }))).not.toContain("game-strength-approximate");
  });

  it("shows nothing without a game", () => {
    expect(shown(null)).toBe("");
  });
});
