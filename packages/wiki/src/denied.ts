// Drafts the owner refused, kept in docs/wiki/denied.json so that they aren't proposed again for the same sources.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { Refusal, WIKI, readDraft, writeOut, type CliEnv } from "./files.ts";
import { gitRepo } from "./git.ts";
import { promisesOf, requirementId, text, type Page, type Source } from "./page.ts";
import { fingerprintSource, pageSources, sourceKey } from "./sources.ts";
import { plainDate } from "./status.ts";
import type { Deps } from "./types.ts";

export const DENIED = `${WIKI}/denied.json`;
/** Recorded for a source that wasn't there, and for an issue or PR GitHub couldn't be asked about. */
const MISSING = "missing";
const UNVERIFIED = "unverified";

const deniedSchema = z.strictObject({
  denied: z.array(
    z.strictObject({
      slug: text,
      promises: z.array(requirementId),
      by: text,
      at: z.iso.date(),
      reason: text,
      cause: z.enum(["draft", "product"]),
      fingerprints: z.record(z.string().regex(/^(?:requirement|glossary|file|issue|pr|external):/, "must be a source key"), text),
    }),
  ),
});
export type Denial = z.infer<typeof deniedSchema>["denied"][number];

type ParseResult = { ok: true; denied: Denial[] } | { ok: false; problems: string[] };

export function parseDenied(json: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return { ok: false, problems: [`${DENIED}: isn't valid JSON`] };
  }
  const r = deniedSchema.safeParse(raw);
  if (r.success) return { ok: true, denied: r.data.denied };
  return { ok: false, problems: r.error.issues.map((i) => `${DENIED}: ${i.path.length ? `${i.path.join(".")}: ` : ""}${i.message}`) };
}

/** The denials in the file's text; none when there is no file. */
export function denials(json: string | null): Denial[] {
  if (json === null) return [];
  const r = parseDenied(json);
  if (!r.ok) throw new Refusal(r.problems.join("\n"));
  return r.denied;
}

export function deny(env: CliEnv, o: { page: string; by: string; at: string; reason: string; product: boolean }): void {
  const { page } = readDraft(env, o.page);
  if (!z.iso.date().safeParse(o.at).success) throw new Refusal(`--at ${o.at} isn't a date (YYYY-MM-DD)`);
  const file = join(env.root, DENIED);
  const before = denials(existsSync(file) ? readFileSync(file, "utf8") : null);

  const repo = gitRepo(env.root);
  const head = repo.head();
  // A draft can be denied because a source doesn't exist, so that is recorded rather than refused.
  const fingerprints: Record<string, string> = {};
  for (const [key, source] of pageSources(page)) {
    const f = fingerprintSource(source, head, { repo, issues: env.issues });
    fingerprints[key] = f.result === "found" ? f.fingerprint : f.result === "missing" ? MISSING : UNVERIFIED;
  }
  const { slug } = page;
  const denial: Denial = { slug, promises: promisesOf(page), by: o.by, at: o.at, reason: o.reason, cause: o.product ? "product" : "draft", fingerprints };
  const denied = [...before, denial].sort((a, b) => a.at.localeCompare(b.at));
  writeOut(file, JSON.stringify({ denied }, null, 2) + "\n");
  env.log(`Recorded in ${DENIED}: ${slug} denied.`);
}

export function denialReason(d: Denial): string {
  return `denied on ${plainDate(d.at)} by ${d.by}: ${d.reason}`;
}

/**
 * Whether nothing the denied draft rested on has changed. An issue or PR counts as changed when it is
 * one of this round's `items`; a web page, when a page in `pages` now records another fingerprint.
 */
export function stillApplies(d: Denial, pages: Page[], items: Set<number>, commit: string, deps: Deps): boolean {
  const fingerprint = (s: Source): string => {
    const f = fingerprintSource(s, commit, deps);
    return f.result === "found" ? f.fingerprint : MISSING;
  };
  return Object.entries(d.fingerprints).every(([key, recorded]) => {
    const colon = key.indexOf(":");
    const name = key.slice(colon + 1);
    switch (key.slice(0, colon)) {
      case "issue":
      case "pr":
        return !items.has(Number(name));
      case "external": {
        const now = pages
          .flatMap((p) => Object.values(p.meta.sections).flatMap((s) => s.sources))
          .filter((s) => sourceKey(s) === key)
          .map(fingerprint);
        return !now.length || now.includes(recorded);
      }
      case "file": {
        // A "#" can be part of the path or start the pointer. Fingerprints of the two don't look alike.
        const readings: Source[] = [{ kind: "file", path: name }];
        for (let i = name.indexOf("#"); i > 0; i = name.indexOf("#", i + 1)) {
          readings.push({ kind: "file", path: name.slice(0, i), pointer: name.slice(i + 1) });
        }
        const now = readings.map(fingerprint);
        return recorded === MISSING ? now.every((f) => f === MISSING) : now.includes(recorded);
      }
      default:
        return fingerprint({ kind: key.slice(0, colon) as "requirement" | "glossary", id: name }) === recorded;
    }
  });
}
