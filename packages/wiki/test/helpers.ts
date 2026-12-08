import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { onTestFinished } from "vitest";
import { parsePage, type Page, type PromisePage } from "../src/page.ts";
import type { Deps, IssueResolver } from "../src/types.ts";
import { wordingSha } from "../src/wording.ts";

export const PATH = "docs/wiki/strength.md";

function parse(text: string): Page {
  const r = parsePage(PATH, text);
  if (!r.ok) throw new Error(r.problems.join("\n"));
  return r.page;
}

const UNSTAMPED = "wording: 00000000";

/** Agrees to the wording as it stands. A later edit to the text is then a change since the agreement. */
export function stamp(text: string): string {
  return text.includes(UNSTAMPED) ? text.replace(UNSTAMPED, `wording: "${wordingSha(parse(text))}"`) : text;
}

/** A parsed promise page, agreed as it stands unless `text` was already stamped. */
export function page(text: string): PromisePage {
  const p = parse(stamp(text));
  if (p.kind !== "promise") throw new Error("not a promise page");
  return p;
}

interface PageOptions {
  /** YAML flow items. */
  sources?: string[];
  affirmed?: { commit?: string; fingerprints: Record<string, string> } | null;
}

const sourceList = (o: PageOptions) => (o.sources ?? ["{ kind: file, path: a.txt }"]).join(", ");

function agreement(o: PageOptions): string[] {
  const a: PageOptions["affirmed"] = o.affirmed === undefined ? { fingerprints: { "file:a.txt": "blob:a" } } : o.affirmed;
  return a
    ? [
        "affirmed:",
        "  by: Test Owner",
        "  at: 2026-12-06",
        `  commit: ${a.commit ?? "e4baa08"}`,
        `  ${UNSTAMPED}`,
        "  fingerprints:" + (Object.keys(a.fingerprints).length ? "" : " {}"),
        ...Object.entries(a.fingerprints).map(([k, v]) => `    ${JSON.stringify(k)}: ${v}`),
      ]
    : [];
}

/** A promise page with one claim and one section, `strength`. */
export function pageText(o: PageOptions = {}): string {
  return [
    "---",
    "title: The bot plays at your strength",
    "promises: []",
    "state: kept",
    "claims:",
    "  - { text: It plays at your strength, evidence: strength }",
    "sections:",
    "  strength:",
    `    sources: [${sourceList(o)}]`,
    ...agreement(o),
    "---",
    "# The bot plays at your strength",
    "",
    "It plays at your strength.",
    "",
    "## It plays at your strength",
    "<!-- section: strength -->",
    "",
    "Because.",
    "",
  ].join("\n");
}

/** A guide with one section, `start`. */
export function guideText(o: PageOptions = {}): string {
  return [
    "---",
    "kind: guide",
    "title: How to play",
    "topic: playing",
    "order: 10",
    "sections:",
    "  start:",
    `    sources: [${sourceList(o)}]`,
    ...agreement(o),
    "---",
    "# How to play",
    "",
    "Start a game and move.",
    "",
    "## Start a game",
    "<!-- section: start -->",
    "",
    "Press New game.",
    "",
  ].join("\n");
}

export const noIssues: IssueResolver = () => {
  throw new Error("this test should not look up an issue");
};

export function fakeDeps(files: Record<string, string> = { "a.txt": "a" }, issues: IssueResolver = noIssues): Deps {
  const get = (p: string) => (Object.hasOwn(files, p) ? files[p]! : null);
  return {
    repo: {
      readFile: (_c, p) => get(p),
      blobSha: (_c, p) => (get(p) === null ? null : `blob:${get(p)}`),
      commitsTouching: () => null,
    },
    issues,
  };
}

/** A throwaway git repository, removed when the test ends. */
export function tempRepo() {
  const root = mkdtempSync(join(tmpdir(), "wiki-test-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const git = (args: string[], env: Record<string, string> = {}) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8", env: { ...process.env, ...env } }).trim();
  git(["init", "-q", "-b", "main"]);
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  /** Commits `files` (null deletes one) on `date`; returns the sha. */
  const commit = (date: string, files: Record<string, string | null>): string => {
    for (const [p, t] of Object.entries(files)) {
      if (t === null) rmSync(join(root, p));
      else write(p, t);
    }
    git(["add", "-A"]);
    const when = `${date}T12:00:00Z`;
    const config = ["-c", "user.name=T", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false"];
    git([...config, "commit", "-q", "--no-verify", "-m", date], { GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when });
    return git(["rev-parse", "HEAD"]);
  };
  return { root, git, write, commit };
}
