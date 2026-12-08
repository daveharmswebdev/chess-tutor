// A wiki page, either a promise page or a guide: YAML front matter plus a Markdown body. The format is described in docs/wiki/README.md.
import { parseDocument } from "yaml";
import { z } from "zod";
import { scanBody, type Heading } from "./body.ts";
import { TOPICS } from "./topics.ts";

export const text = z.string().trim().min(1, "must not be blank");
export const requirementId = z.string().regex(/^(?:FR|NFR|BR|IR)-\d+$/, "must be a requirement ID such as FR-3");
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

/** What promise pages and guides both have. */
const shared = {
  title: text,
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
};

const promiseSchema = z.strictObject({
  ...shared,
  promises: z.array(requirementId),
  state: z.enum(["kept", "at-risk", "not-yet"]),
  claims: z.array(z.strictObject({ text, evidence: sectionId })).min(1, "a page needs at least one claim"),
});

const guideSchema = z.strictObject({
  ...shared,
  kind: z.literal("guide"),
  topic: z.enum(TOPICS.map((t) => t.id)),
  order: z
    .string()
    .regex(/^\d{1,9}$/, "must be a whole number, 0 or more")
    .transform(Number),
  sections: shared.sections.refine((s) => Object.keys(s).length > 0, "a guide needs at least one section"),
});

interface File {
  /** From the top of the repository, e.g. docs/wiki/bot-strength.md. */
  path: string;
  slug: string;
  /** The Markdown after the front matter. */
  body: string;
  /** The body's `## ` headings. */
  headings: Heading[];
}

export interface PromisePage extends File {
  kind: "promise";
  meta: z.infer<typeof promiseSchema>;
}

export interface Guide extends File {
  kind: "guide";
  meta: z.infer<typeof guideSchema>;
}

export type Page = PromisePage | Guide;

/** The promises a page is about. A guide is about none. */
export function promisesOf(page: Page): string[] {
  return page.kind === "promise" ? page.meta.promises : [];
}

export type ParseResult = { ok: true; page: Page } | { ok: false; problems: string[] };

const FRONT_MATTER = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/** The YAML between the --- lines, and where it starts in the page's text. */
export function frontMatter(source: string): { start: number; text: string } | null {
  const m = FRONT_MATTER.exec(source);
  return m && { start: source.indexOf("\n") + 1, text: m[1]! };
}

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
  const invalid = (e: z.ZodError) =>
    bad(...e.issues.map((i) => `front matter: ${i.path.length ? `${i.path.join(".")}: ` : ""}${i.message}`));

  const body = source.slice(m[0].length);
  const slug = path.replace(/^.*\//, "").replace(/\.md$/, "");
  const file: File = { path, slug, body, headings: scanBody(body).headings };
  if (typeof raw === "object" && raw !== null && "kind" in raw) {
    if (raw.kind !== "guide") return bad("front matter: kind: must be guide, or left out of a promise page");
    const meta = guideSchema.safeParse(raw);
    return meta.success ? { ok: true, page: { ...file, kind: "guide", meta: meta.data } } : invalid(meta.error);
  }
  const meta = promiseSchema.safeParse(raw);
  return meta.success ? { ok: true, page: { ...file, kind: "promise", meta: meta.data } } : invalid(meta.error);
}

function firstLine(s: string): string {
  return s.split("\n")[0]!;
}
