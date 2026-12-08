import { createHash } from "node:crypto";
import type { Page } from "./page.ts";

/**
 * Fingerprint of what the owner reads and agrees to: a promise page's title, promises, state, claims and
 * body, or a guide's title, topic and body. A guide's order is left out, so guides can be rearranged freely.
 * The fields are listed in a fixed order, so the front matter's order and formatting don't matter.
 * Changing this makes every agreed page out of date.
 */
export function wordingSha(page: Page): string {
  return createHash("sha256").update(JSON.stringify(wording(page))).digest("hex").slice(0, 8);
}

function wording(page: Page): object {
  const body = page.body.replaceAll("\r\n", "\n");
  if (page.kind === "guide") {
    const { title, topic } = page.meta;
    return { kind: page.kind, title, topic, body };
  }
  const { title, promises, state, claims } = page.meta;
  return { title, promises, state, claims: claims.map((c) => ({ text: c.text, evidence: c.evidence })), body };
}
