import { createHash } from "node:crypto";
import type { Page } from "./page.ts";
import { fingerprintSource, sourceKey } from "./sources.ts";
import type { Deps } from "./types.ts";
import { wordingSha } from "./wording.ts";

/**
 * Fingerprint of everything the owner is shown: the wording, each section's sources in order, and what each
 * source says at `commit`. Null when a source is missing or can't be checked: there is nothing to agree to yet.
 */
export function shownSha(page: Page, commit: string, deps: Deps): string | null {
  const sections: [id: string, sources: [key: string, fingerprint: string][]][] = [];
  for (const [id, { sources }] of Object.entries(page.meta.sections)) {
    const shown: [string, string][] = [];
    for (const s of sources) {
      const f = fingerprintSource(s, commit, deps);
      if (f.result !== "found") return null;
      shown.push([sourceKey(s), f.fingerprint]);
    }
    sections.push([id, shown]);
  }
  return createHash("sha256").update(JSON.stringify([wordingSha(page), sections])).digest("hex").slice(0, 16);
}
