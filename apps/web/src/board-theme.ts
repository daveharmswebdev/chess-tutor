// The board's modern look (#118, epic #116): every board and arrow colour lives here, light and dark.
// The theme is the OS's prefers-color-scheme (the app has no in-app switch) and follows it live.
// Board colours are code, not CSS tokens, because react-chessboard draws arrows as SVG attributes,
// where var(--token) does not resolve; one module keeps squares and arrows in step.
// Only colours: which squares are highlighted, and when, is App.tsx's business.
import { useSyncExternalStore, type CSSProperties } from "react";
import { defaultArrowOptions, type ChessboardOptions } from "react-chessboard";

export type BoardTheme = "light" | "dark";
export type Highlight = "lastMove" | "selected" | "target" | "capture";
export type ArrowKind = "question" | "reveal";

interface Palette {
  lightSquare: string;
  darkSquare: string;
  hatch: string;
  edge: string;
  lightNotation: string;
  darkNotation: string;
  lastMove: string;
  selectedTint: string;
  selectedRing: string;
  /** Legal-move dot and capture ring, see-through so cream, tan and the hatch show around it. */
  marker: string;
  /** Tutor arrow: the reveal is solid red, the question the same red, lighter. */
  arrow: string;
  arrowRgb: string;
  questionAlpha: number;
  arrowOpacity: number;
}

const PALETTES: Record<BoardTheme, Palette> = {
  light: {
    lightSquare: "#F6F1E6",
    darkSquare: "#DCD1BC",
    hatch: "repeating-linear-gradient(135deg, rgba(31,29,26,.16) 0 1px, transparent 1px 6px)",
    edge: "#CFC6B4",
    lightNotation: "#8A7D63",
    darkNotation: "#5F5648",
    lastMove: "rgba(163,38,30,.16)",
    selectedTint: "rgba(31,29,26,.10)",
    selectedRing: "rgba(163,38,30,.72)",
    marker: "rgba(31,29,26,.32)",
    arrow: "#A3261E",
    arrowRgb: "163,38,30",
    questionAlpha: 0.5,
    arrowOpacity: 0.75,
  },
  dark: {
    lightSquare: "#CBC0A9",
    darkSquare: "#968871",
    hatch: "repeating-linear-gradient(135deg, rgba(20,19,17,.22) 0 1px, transparent 1px 6px)",
    edge: "#3A362F",
    lightNotation: "#5E5444",
    darkNotation: "#2A2620",
    lastMove: "rgba(196,74,60,.34)",
    selectedTint: "rgba(20,19,17,.14)",
    selectedRing: "rgba(122,24,18,.8)",
    marker: "rgba(20,19,17,.42)",
    arrow: "#B8382B",
    arrowRgb: "184,56,43",
    questionAlpha: 0.5,
    arrowOpacity: 0.85,
  },
};

/**
 * A highlight's style, for `options.squareStyles`. react-chessboard paints squareStyles on a layer
 * inside the square, above the square's own colour and hatch, so every highlight is a translucent
 * overlay (never an opaque `background`) and the hatch stays visible under it.
 */
export function highlightStyle(kind: Highlight, theme: BoardTheme): CSSProperties {
  const p = PALETTES[theme];
  switch (kind) {
    case "lastMove":
      return { backgroundColor: p.lastMove };
    case "selected":
      return { backgroundColor: p.selectedTint, boxShadow: `inset 0 0 0 3px ${p.selectedRing}` };
    case "target":
      return { backgroundImage: `radial-gradient(circle, ${p.marker} 22%, transparent 24%)` };
    case "capture":
      return { backgroundImage: `radial-gradient(circle, transparent 58%, ${p.marker} 60%)` };
  }
}

/** The tutor's arrow colour (an SVG attribute, so a resolved colour, not a CSS variable). */
export function arrowColor(kind: ArrowKind, theme: BoardTheme): string {
  const p = PALETTES[theme];
  return kind === "reveal" ? p.arrow : `rgba(${p.arrowRgb},${p.questionAlpha})`;
}

export type BoardStyleOptions = Pick<
  ChessboardOptions,
  "boardStyle" | "lightSquareStyle" | "darkSquareStyle" | "lightSquareNotationStyle" | "darkSquareNotationStyle" | "arrowOptions"
>;

/** The board's own look: squares, hatch, edge, coordinates and arrow opacity. */
export function boardStyleOptions(theme: BoardTheme): BoardStyleOptions {
  const p = PALETTES[theme];
  return {
    boardStyle: { border: `1px solid ${p.edge}`, borderRadius: "4px" },
    lightSquareStyle: { backgroundColor: p.lightSquare },
    darkSquareStyle: { backgroundColor: p.darkSquare, backgroundImage: p.hatch },
    lightSquareNotationStyle: { color: p.lightNotation },
    darkSquareNotationStyle: { color: p.darkNotation },
    arrowOptions: { ...defaultArrowOptions, opacity: p.arrowOpacity },
  };
}

interface MediaQueryLike {
  matches: boolean;
  addEventListener(type: "change", listener: () => void): void;
  removeEventListener(type: "change", listener: () => void): void;
}

const DARK_QUERY = "(prefers-color-scheme: dark)";

/** The OS theme as an external store (for useSyncExternalStore); light without matchMedia. */
export function colorSchemeSource(matchMedia: ((query: string) => MediaQueryLike) | undefined) {
  const mql = matchMedia?.(DARK_QUERY);
  return {
    getSnapshot: (): BoardTheme => (mql?.matches ? "dark" : "light"),
    subscribe(onChange: () => void): () => void {
      mql?.addEventListener("change", onChange);
      return () => mql?.removeEventListener("change", onChange);
    },
  };
}

let browserSource: ReturnType<typeof colorSchemeSource> | null = null;

/** The current board theme, re-rendering when the OS theme changes while the page is open. */
export function useBoardTheme(): BoardTheme {
  browserSource ??= colorSchemeSource(
    typeof window !== "undefined" && typeof window.matchMedia === "function" ? (q) => window.matchMedia(q) : undefined,
  );
  return useSyncExternalStore(browserSource.subscribe, browserSource.getSnapshot, () => "light");
}
