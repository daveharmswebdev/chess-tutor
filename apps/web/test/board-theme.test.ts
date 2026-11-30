// The board's modern look (#118): square colours and hatch, highlights, edge and arrows, in the light
// and dark themes, and the theme following prefers-color-scheme while the page is open.
import { describe, expect, it } from "vitest";
import {
  arrowColor,
  boardStyleOptions,
  colorSchemeSource,
  highlightStyle,
  type BoardTheme,
  type Highlight,
} from "../src/board-theme.ts";

const THEMES: BoardTheme[] = ["light", "dark"];
const HIGHLIGHTS: Highlight[] = ["lastMove", "selected", "target", "capture"];

/** Every colour written in a style value: hex, rgb(a), or a named transparent. */
function colours(value: unknown): string[] {
  return String(value ?? "").match(/#[0-9a-f]{3,8}\b|rgba?\([^)]*\)/gi) ?? [];
}

function alpha(colour: string): number {
  if (colour.startsWith("#")) return colour.length === 9 ? parseInt(colour.slice(7), 16) / 255 : 1;
  const parts = colour.replace(/rgba?\(|\)/g, "").split(",");
  return parts.length === 4 ? Number(parts[3]) : 1;
}

describe("board squares", () => {
  it("uses the design's cream and tan, with the hatch on dark squares (light)", () => {
    const o = boardStyleOptions("light");
    expect(o.lightSquareStyle).toEqual({ backgroundColor: "#F6F1E6" });
    expect(o.darkSquareStyle).toEqual({
      backgroundColor: "#DCD1BC",
      backgroundImage: "repeating-linear-gradient(135deg, rgba(31,29,26,.16) 0 1px, transparent 1px 6px)",
    });
  });

  it("uses the darker values in the dark theme", () => {
    const o = boardStyleOptions("dark");
    expect(o.lightSquareStyle).toEqual({ backgroundColor: "#CBC0A9" });
    expect(o.darkSquareStyle).toEqual({
      backgroundColor: "#968871",
      backgroundImage: "repeating-linear-gradient(135deg, rgba(20,19,17,.22) 0 1px, transparent 1px 6px)",
    });
  });

  it("has a 1px edge with a 4px radius", () => {
    expect(boardStyleOptions("light").boardStyle).toMatchObject({ border: "1px solid #CFC6B4", borderRadius: "4px" });
    expect(boardStyleOptions("dark").boardStyle).toMatchObject({ border: "1px solid #3A362F", borderRadius: "4px" });
  });

  it("keeps the arrows' width and offsets, changing only their opacity", () => {
    expect(boardStyleOptions("light").arrowOptions?.opacity).toBe(0.75);
    expect(boardStyleOptions("dark").arrowOptions?.opacity).toBe(0.85);
    expect(boardStyleOptions("light").arrowOptions?.arrowWidthDenominator).toBeGreaterThan(0);
  });
});

describe("square highlights", () => {
  it("tints the last move soft red", () => {
    expect(highlightStyle("lastMove", "light")).toEqual({ backgroundColor: "rgba(163,38,30,.16)" });
    expect(highlightStyle("lastMove", "dark")).toEqual({ backgroundColor: "rgba(196,74,60,.34)" });
  });

  it("marks the selected square differently from the last move", () => {
    for (const theme of THEMES) {
      expect(highlightStyle("selected", theme)).not.toEqual(highlightStyle("lastMove", theme));
      expect(highlightStyle("selected", theme).boxShadow).toMatch(/^inset /);
    }
  });

  it("draws legal-move dots and capture rings", () => {
    for (const theme of THEMES) {
      expect(highlightStyle("target", theme).backgroundImage).toMatch(/^radial-gradient\(circle, rgba.* 22%, transparent 24%\)$/);
      expect(highlightStyle("capture", theme).backgroundImage).toMatch(/^radial-gradient\(circle, transparent 58%, rgba.* 60%\)$/);
    }
  });

  it("never covers the square's colour or hatch: highlights are translucent overlays, not backgrounds", () => {
    // react-chessboard puts squareStyles on a layer inside the square, above the square's own
    // colour and hatch, so a highlight keeps the hatch as long as it is see-through.
    for (const theme of THEMES) {
      for (const kind of HIGHLIGHTS) {
        const style = highlightStyle(kind, theme);
        expect(style).not.toHaveProperty("background");
        const all = [...colours(style.backgroundColor), ...colours(style.backgroundImage), ...colours(style.boxShadow)];
        expect(all.length).toBeGreaterThan(0);
        for (const c of all) expect(alpha(c), `${theme} ${kind} ${c}`).toBeLessThan(1);
      }
    }
  });
});

describe("arrow colours", () => {
  it("are the theme's red, reveal and question visibly different", () => {
    expect(arrowColor("reveal", "light")).toBe("#A3261E");
    expect(arrowColor("reveal", "dark")).toBe("#B8382B");
    expect(arrowColor("question", "light")).toMatch(/^rgba\(163,38,30,0?\.\d+\)$/);
    expect(arrowColor("question", "dark")).toMatch(/^rgba\(184,56,43,0?\.\d+\)$/);
    for (const theme of THEMES) expect(arrowColor("question", theme)).not.toBe(arrowColor("reveal", theme));
  });
});

describe("colorSchemeSource", () => {
  function fakeMatchMedia(initial: boolean) {
    const listeners = new Set<() => void>();
    const mql = {
      matches: initial,
      addEventListener: (_: "change", l: () => void) => void listeners.add(l),
      removeEventListener: (_: "change", l: () => void) => void listeners.delete(l),
    };
    const matchMedia = (query: string) => {
      expect(query).toBe("(prefers-color-scheme: dark)");
      return mql;
    };
    const change = (dark: boolean) => {
      mql.matches = dark;
      for (const l of listeners) l();
    };
    return { matchMedia, change, listeners };
  }

  it("reads the OS theme", () => {
    expect(colorSchemeSource(fakeMatchMedia(false).matchMedia).getSnapshot()).toBe("light");
    expect(colorSchemeSource(fakeMatchMedia(true).matchMedia).getSnapshot()).toBe("dark");
  });

  it("follows a prefers-color-scheme change while the page is open, and unsubscribes", () => {
    const fake = fakeMatchMedia(false);
    const source = colorSchemeSource(fake.matchMedia);
    const seen: BoardTheme[] = [];
    const unsubscribe = source.subscribe(() => seen.push(source.getSnapshot()));
    fake.change(true);
    fake.change(false);
    expect(seen).toEqual(["dark", "light"]);
    unsubscribe();
    expect(fake.listeners.size).toBe(0);
  });

  it("is light without matchMedia (server render, tests)", () => {
    const source = colorSchemeSource(undefined);
    expect(source.getSnapshot()).toBe("light");
    expect(() => source.subscribe(() => {})()).not.toThrow();
  });
});
