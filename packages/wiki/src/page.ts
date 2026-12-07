// A wiki page: YAML front matter plus a Markdown body. The format is described in docs/wiki/README.md.
import { parseDocument } from "yaml";
import { z } from "zod";

const text = z.string().trim().min(1, "must not be blank");
const requirementId = z.string().regex(/^(?:FR|NFR|BR|IR)-\d+$/, "must be a requirement ID such as FR-3");
const sectionId = z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "must be lowercase letters, digits and hyphens");
const itemNumber = z
  .string()
  .regex(/^[1-9]\d{0,8}$/, "must be an issue or PR number")
  .transform(Number);
const repoPath = text.refine(
  (p) => !p.startsWith("/") && !p.split("/").some((part) => part === "" || part === "." || part === ".."),
  "must be a path from the top of the repository",
);

const sourceSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("requirement"), id: requirementId }),
  z.strictObject({ kind: z.literal("glossary"), id: text }),
  z.strictObject({ kind: z.literal("file"), path: repoPath, pointer: text.optional() }),
  z.strictObject({ kind: z.literal("issue"), number: itemNumber }),
  z.strictObject({ kind: z.literal("pr"), number: itemNumber }),
  // The fields are optional here so that the check can say which source is missing which one.
  z.strictObject({
    kind: z.literal("external"),
    url: z.string().optional(),
    retrieved: z.iso.date().optional(),
    fingerprint: z.string().optional(),
  }),
]);
export type Source = z.infer<typeof sourceSchema>;

/** `key:` with nothing after it reads as "" (see parsePage); treat that as left out. */
const blankAs = (value: unknown) => (v: unknown) => (v === "" ? value : v);

const metaSchema = z.strictObject({
  title: text,
  promises: z.array(requirementId),
  state: z.enum(["kept", "at-risk", "not-yet"]),
  claims: z.array(z.strictObject({ text, evidence: sectionId })).min(1, "a page needs at least one claim"),
  sections: z.record(
    sectionId,
    z.preprocess(
      blankAs({ sources: [] }),
      z.strictObject({ sources: z.preprocess(blankAs([]), z.array(sourceSchema)) }),
    ),
  ),
  affirmed: z.preprocess(
    blankAs(undefined),
    z
      .strictObject({
        by: text,
        at: z.iso.date(),
        commit: z.string().regex(/^[0-9a-f]{7,40}$/, "must be a commit sha"),
        wording: z.string().regex(/^[0-9a-f]{8}$/, "must be 8 lowercase hex characters"),
        fingerprints: z.record(z.string(), text),
      })
      .optional(),
  ),
});

export interface Page {
  /** From the top of the repository, e.g. docs/wiki/bot-strength.md. */
  path: string;
  slug: string;
  meta: z.infer<typeof metaSchema>;
  /** The Markdown after the front matter. */
  body: string;
  /** The body's `## ` headings; `id` comes from the marker on the next line, if there is one. */
  headings: { title: string; id: string | null }[];
}

export type ParseResult = { ok: true; page: Page } | { ok: false; problems: string[] };

const FRONT_MATTER = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

export function parsePage(path: string, source: string): ParseResult {
  const bad = (...problems: string[]): ParseResult => ({ ok: false, problems: problems.map((p) => `${path}: ${p}`) });
  const m = FRONT_MATTER.exec(source);
  if (!m) return bad("no front matter: the page must start with a block between --- lines");

  let raw: unknown;
  try {
    // "failsafe" reads every value as text. Otherwise YAML turns a sha such as 12345e67 into a number.
    const doc = parseDocument(m[1]!, { schema: "failsafe" });
    if (doc.errors[0]) return bad(`front matter isn't valid YAML: ${firstLine(doc.errors[0].message)}`);
    raw = doc.toJS();
  } catch (e) {
    return bad(`front matter isn't valid YAML: ${firstLine(String(e))}`);
  }
  const meta = metaSchema.safeParse(raw);
  if (!meta.success) {
    return bad(...meta.error.issues.map((i) => `front matter: ${i.path.length ? `${i.path.join(".")}: ` : ""}${i.message}`));
  }

  const body = source.slice(m[0].length);
  const slug = path.replace(/^.*\//, "").replace(/\.md$/, "");
  return { ok: true, page: { path, slug, meta: meta.data, body, headings: headings(body) } };
}

/** The `## ` headings, skipping code fences. */
function headings(body: string): Page["headings"] {
  const found: Page["headings"] = [];
  const lines = body.split(/\r?\n/);
  let fence: string | null = null;
  lines.forEach((line, i) => {
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence !== null) {
      if (mark?.[1]!.startsWith(fence) && mark[2]!.trim() === "") fence = null;
      return;
    }
    if (mark) {
      fence = mark[1]!;
      return;
    }
    const title = /^##[ \t]+(.+?)[ \t]*$/.exec(line)?.[1];
    if (title === undefined) return;
    const id = /^<!--\s*section:\s*([a-z0-9-]+)\s*-->\s*$/.exec(lines[i + 1] ?? "")?.[1] ?? null;
    found.push({ title, id });
  });
  return found;
}

function firstLine(s: string): string {
  return s.split("\n")[0]!;
}
