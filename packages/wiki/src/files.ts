// Finding and reading the pages in docs/wiki, for the commands.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import type { GitRepo } from "./git.ts";
import { parsePage, type Page } from "./page.ts";
import type { IssueResolver } from "./types.ts";

export const WIKI = "docs/wiki";
const NOT_PAGES = new Set([`${WIKI}/README.md`, `${WIKI}/index.md`]);

export interface CliEnv {
  /** The top of the repository. */
  root: string;
  /** What paths on the command line are relative to. */
  cwd: string;
  issues: IssueResolver;
  log: (line: string) => void;
  error: (line: string) => void;
}

/** A failure the person running the command should read as it is. */
export class Refusal extends Error {}

export function reason(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Sorts out everything under docs/wiki (a folder's path ends with "/"): the pages, sorted by slug, and
 * a problem for anything that looks like a page but would be left out.
 */
export function findPages(paths: string[]): { pages: string[]; problems: string[] } {
  const pages: string[] = [];
  const problems = new Set<string>();
  for (const path of [...paths].sort()) {
    const [name, ...below] = path.slice(WIKI.length + 1).split("/");
    const folders = below.length ? [name!, ...below.slice(0, -1)] : [];
    const misnamed = folders.findIndex((f) => f.endsWith(".md"));
    if (misnamed >= 0) problems.add(`${WIKI}/${folders.slice(0, misnamed + 1).join("/")}: this is a folder, not a page`);
    else if (!path.endsWith(".md")) continue;
    else if (folders.length) problems.add(`${path}: pages must be directly in ${WIKI}, not in a subfolder`);
    else if (!NOT_PAGES.has(path)) pages.push(path);
  }
  return { pages, problems: [...problems] };
}

/** Everything under docs/wiki on disk. */
export function onDisk(root: string): string[] {
  const dir = join(root, WIKI);
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true }).map(
    (e) => relative(root, join(e.parentPath, e.name)).replaceAll(sep, "/") + (e.isDirectory() ? "/" : ""),
  );
}

/** The draft named on the command line, as it is on disk. */
export function readDraft(env: CliEnv, arg: string): { page: Page; file: string; bytes: Buffer } {
  const file = resolve(env.cwd, arg);
  const path = relative(env.root, file).replaceAll(sep, "/");
  const { pages } = path.startsWith(`${WIKI}/`) ? findPages([path]) : { pages: [] };
  if (!pages.length) throw new Refusal(`${arg}: not a page: pages are .md files directly in ${WIKI}`);
  let bytes: Buffer;
  try {
    bytes = readFileSync(file);
  } catch (e) {
    throw new Refusal(`${path}: can't be read: ${reason(e)}`);
  }
  return { page: parsed(path, bytes.toString("utf8")), file, bytes };
}

/** A page that must parse. */
export function parsed(path: string, text: string): Page {
  const r = parsePage(path, text);
  if (!r.ok) throw new Refusal(r.problems.join("\n"));
  return r.page;
}

/** The full sha of a commit named on the command line. */
export function knownCommit(repo: GitRepo, name: string): string {
  const sha = repo.resolve(name);
  if (sha === null) throw new Refusal(`unknown commit ${name}`);
  return sha;
}

export function writeOut(file: string, text: string): void {
  try {
    writeFileSync(file, text);
  } catch (e) {
    throw new Refusal(`can't write ${file}: ${reason(e)}`);
  }
}
