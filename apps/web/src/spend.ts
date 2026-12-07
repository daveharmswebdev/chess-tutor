// What the tutor has cost (#9: NFR-4, NFR-5): checks the server's figures and words the readout.
import type { GameView } from "@chess-tutor/chess-core";

export type SpendView = NonNullable<GameView["spend"]>;

const isAmount = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

/** Guards the readout against a malformed "spend" event or GameView. */
export function isSpendView(v: unknown): v is SpendView {
  if (typeof v !== "object" || v === null) return false;
  const s = v as Record<string, unknown>;
  const amountOrNull = (key: string) => s[key] === null || isAmount(s[key]);
  return amountOrNull("gameUsd") && amountOrNull("monthUsd") && isAmount(s["monthlyCapUsd"]);
}

/** "$0.04"; above 0 but under half a cent is "under $0.01". */
function dollars(usd: number): string {
  if (usd > 0 && usd < 0.005) return "under $0.01";
  // The server sends 4 decimals; rounding those first keeps e.g. 1.005 from becoming $1.00.
  const cents = Math.round(Math.round(usd * 10_000) / 100);
  return `$${(cents / 100).toFixed(2)}`;
}

/** The readout's line, or null for none: no count kept, or neither figure known. */
export function spendText(spend: unknown): string | null {
  if (!isSpendView(spend)) return null;
  const parts: string[] = [];
  if (spend.gameUsd !== null) parts.push(`${dollars(spend.gameUsd)} this game`);
  if (spend.monthUsd !== null) {
    const cap = Number.isInteger(spend.monthlyCapUsd) ? `$${spend.monthlyCapUsd}` : `$${spend.monthlyCapUsd.toFixed(2)}`;
    parts.push(`${dollars(spend.monthUsd)} of ${cap} this month`);
  }
  return parts.length > 0 ? `Tutor cost: ${parts.join(", ")}` : null;
}
