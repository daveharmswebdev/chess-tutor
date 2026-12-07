// A source's key (its name in the agreement record) and fingerprint (what it said when it was agreed).
import { createHash } from "node:crypto";
import type { Page, Source } from "./page.ts";
import type { Deps } from "./types.ts";

export const REQUIREMENTS = "docs/requirements.md";
const GLOSSARY = "docs/glossary.json";

export function sourceKey(s: Source): string {
  switch (s.kind) {
    case "requirement":
    case "glossary":
      return `${s.kind}:${s.id}`;
    case "file":
      return `file:${s.path}${s.pointer ? `#${s.pointer}` : ""}`;
    case "issue":
    case "pr":
      return `${s.kind}:${s.number}`;
    case "external":
      return `external:${s.url ?? ""}`;
  }
}

/** How a reader sees a source named. */
export function sourceLabel(s: Source): string {
  switch (s.kind) {
    case "requirement":
      return s.id;
    case "glossary":
      return `the glossary wording of ${s.id}`;
    case "file":
      return s.pointer ? `${s.pointer} in ${s.path}` : s.path;
    case "issue":
      return `issue #${s.number}`;
    case "pr":
      return `PR #${s.number}`;
    case "external":
      return s.url ?? "an external source";
  }
}

/** The file in this repository that holds a source; null when it lives elsewhere. */
export function sourcePath(s: Source): string | null {
  switch (s.kind) {
    case "requirement":
      return REQUIREMENTS;
    case "glossary":
      return GLOSSARY;
    case "file":
      return s.path;
    default:
      return null;
  }
}

/** Every distinct source on a page, by key. */
export function pageSources(page: Page): Map<string, Source> {
  return new Map(Object.values(page.meta.sections).flatMap((s) => s.sources.map((src) => [sourceKey(src), src] as const)));
}

export type Fingerprint =
  /** `changedOn` is null for the repository's own sources, which are dated from git. */
  | { result: "found"; fingerprint: string; changedOn: string | null }
  | { result: "missing" }
  | { result: "unavailable"; reason: string };

export function fingerprintSource(s: Source, commit: string, deps: Deps): Fingerprint {
  if (s.kind === "issue" || s.kind === "pr") {
    const r = deps.issues(s.kind, s.number);
    if (r.result !== "found") return r;
    // GitHub doesn't say when an item was reopened, and its update date moves with every comment.
    return { result: "found", fingerprint: r.state, changedOn: r.state === "OPEN" ? null : r.changedOn };
  }
  if (s.kind === "external") {
    // The recorded fingerprint; the URL is never fetched here.
    return s.fingerprint ? { result: "found", fingerprint: s.fingerprint, changedOn: s.retrieved ?? null } : { result: "missing" };
  }
  const fingerprint = repoFingerprint(s, commit, deps);
  return fingerprint === null ? { result: "missing" } : { result: "found", fingerprint, changedOn: null };
}

function repoFingerprint(s: Extract<Source, { kind: "requirement" | "glossary" | "file" }>, commit: string, deps: Deps): string | null {
  if (s.kind === "file" && s.pointer === undefined) return deps.repo.blobSha(commit, s.path);
  const text = sourceText(s, commit, deps);
  return text === null ? null : sha8(text);
}

/**
 * The text a source's fingerprint is of: a requirement's wording, or a JSON value. Null when there is
 * none, and for a whole file or anything outside this repository.
 */
export function sourceText(s: Source, commit: string, deps: Deps): string | null {
  switch (s.kind) {
    case "requirement":
      return requirementText(deps.repo.readFile(commit, REQUIREMENTS) ?? "", s.id);
    case "glossary":
      return json(glossaryEntry(s.id, commit, deps));
    case "file":
      return s.pointer === undefined ? null : json(atPointer(parseJson(deps.repo.readFile(commit, s.path)), s.pointer));
    default:
      return null;
  }
}

/** The glossary's entry for a requirement ID or event code. */
export function glossaryEntry(id: string, commit: string, { repo }: Deps): unknown {
  const g = parseJson(repo.readFile(commit, GLOSSARY)) as { requirements?: unknown; events?: unknown } | null | undefined;
  const find = (list: unknown, field: string): unknown =>
    Array.isArray(list) ? list.find((e: Record<string, unknown> | null) => e?.[field] === id) : undefined;
  return find(g?.requirements, "id") ?? find(g?.events, "code");
}

/**
 * A requirement's text: the cells between its ID and its source, as .claude/scripts/check-glossary.ts
 * reads them, so the fingerprint equals the glossary's text_sha. BR rows have no source cell, and
 * the traceability table's rows ("| BR-1 Handle deviations | …") are not requirements.
 */
export function requirementText(requirementsMd: string, id: string): string | null {
  const business = id.startsWith("BR-");
  for (const line of requirementsMd.split("\n")) {
    const m = /^\|\s*((?:FR|NFR|BR|IR)-\d+)\b/.exec(line);
    if (m?.[1] !== id) continue;
    const cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|");
    if (business && cells[0]!.trim() !== id) continue;
    return collapse((business ? cells.slice(1) : cells.slice(1, -1)).join("|"));
  }
  return null;
}

/** First 8 hex characters of the SHA-256 of a requirement's text. */
export function textSha(text: string): string {
  return sha8(collapse(text));
}

function collapse(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

function sha8(s: string): string {
  return createHash("sha256").update(s).digest("hex").slice(0, 8);
}

function json(value: unknown): string | null {
  return value === undefined ? null : JSON.stringify(value);
}

function parseJson(text: string | null): unknown {
  if (text === null) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The value at a dotted path such as `bot.weakening`; undefined when there is none. */
function atPointer(value: unknown, pointer: string): unknown {
  let at = value;
  for (const key of pointer.split(".")) {
    if (typeof at !== "object" || at === null || !Object.hasOwn(at, key)) return undefined;
    at = (at as Record<string, unknown>)[key];
  }
  return at;
}
