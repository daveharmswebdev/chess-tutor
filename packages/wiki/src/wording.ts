import { createHash } from "node:crypto";
import type { Page } from "./page.ts";

/**
 * Fingerprint of what the owner reads and agrees to: the title, promises, state, claims and body.
 * The fields are listed in a fixed order, so the front matter's order and formatting don't matter.
 * Changing this makes every agreed page out of date.
 */
export function wordingSha({ meta, body }: Page): string {
  const wording = {
    title: meta.title,
    promises: meta.promises,
    state: meta.state,
    claims: meta.claims.map((c) => ({ text: c.text, evidence: c.evidence })),
    body: body.replaceAll("\r\n", "\n"),
  };
  return createHash("sha256").update(JSON.stringify(wording)).digest("hex").slice(0, 8);
}
