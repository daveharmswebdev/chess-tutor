// The wiki's commands (ADR-008, #127):
//   pnpm wiki:check                checks every page in docs/wiki; exits 1 and names every problem
//   pnpm wiki:bundle --out <file>  writes every page at HEAD, with its status, as JSON
import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { checkPage } from "./check.ts";
import { gitRepo, type GitRepo } from "./git.ts";
import { defaultResolver } from "./issues.ts";
import { parsePage } from "./page.ts";
import { statusOf } from "./status.ts";
import type { Bundle, BundlePage, IssueResolver } from "./types.ts";

const WIKI = "docs/wiki";
const NOT_PAGES = new Set([`${WIKI}/README.md`, `${WIKI}/index.md`]);
const USAGE = "usage: pnpm wiki:check | pnpm wiki:bundle --out <file>";

export interface CliEnv {
  /** The top of the repository. */
  root: string;
  /** What `--out` is relative to. */
  cwd: string;
  issues: IssueResolver;
  log: (line: string) => void;
  error: (line: string) => void;
}

/** Returns the exit code. */
export function main(args: string[], env: CliEnv): number {
  let command: string | undefined;
  let out: string | undefined;
  try {
    const parsed = parseArgs({ args: args.filter((a) => a !== "--"), options: { out: { type: "string" } }, allowPositionals: true });
    if (parsed.positionals.length === 1) command = parsed.positionals[0];
    out = parsed.values.out;
  } catch {
    // An unknown option: fall through to the usage line.
  }
  if (command === "check" && out === undefined) return check(env);
  if (command === "bundle" && out) return bundle(env, resolve(env.cwd, out));
  env.error(USAGE);
  return 2;
}

/**
 * Sorts out everything under docs/wiki (a folder's path ends with "/"): the pages, sorted by slug, and
 * a problem for anything that looks like a page but would be left out.
 */
function findPages(paths: string[]): { pages: string[]; problems: string[] } {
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
function onDisk(root: string): string[] {
  const dir = join(root, WIKI);
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true }).map(
    (e) => relative(root, join(e.parentPath, e.name)).replaceAll(sep, "/") + (e.isDirectory() ? "/" : ""),
  );
}

function reason(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function checkFile(env: CliEnv, path: string, head: string, repo: GitRepo): string[] {
  let text: string;
  try {
    text = readFileSync(join(env.root, path), "utf8");
  } catch (e) {
    return [`${path}: can't be read: ${reason(e)}`];
  }
  const r = parsePage(path, text);
  return r.ok ? checkPage(r.page, head, { repo, issues: env.issues }) : r.problems;
}

/** Checks the pages as they are on disk, against sources at HEAD, so a draft can be checked before it is committed. */
function check(env: CliEnv): number {
  const { pages: paths, problems } = findPages(onDisk(env.root));
  if (!paths.length && !problems.length) {
    env.log(`${WIKI} has no pages yet.`);
    return 0;
  }
  const repo = gitRepo(env.root);
  const head = repo.head();
  problems.push(...paths.flatMap((path) => checkFile(env, path, head, repo)));
  for (const p of problems) env.error(p);
  const pages = `${paths.length} page${paths.length === 1 ? "" : "s"}`;
  if (problems.length) {
    env.error(`\n${WIKI}: ${problems.length} problem${problems.length === 1 ? "" : "s"} in ${pages}.`);
    return 1;
  }
  env.log(`${WIKI}: ${pages} checked, no problems.`);
  return 0;
}

/** Bundles the pages at HEAD. Writes nothing if any page can't be read or its status can't be established. */
function bundle(env: CliEnv, out: string): number {
  const repo = gitRepo(env.root);
  const commit = repo.head();
  const { pages: paths, problems } = findPages(repo.list(commit, WIKI));
  const pages: BundlePage[] = [];
  for (const path of paths) {
    const r = parsePage(path, repo.readFile(commit, path) ?? "");
    if (!r.ok) {
      problems.push(...r.problems);
      continue;
    }
    const { slug, meta, body } = r.page;
    const { status, changed, unverified, freshness } = statusOf(r.page, commit, { repo, issues: env.issues });
    problems.push(...unverified.map((key) => `${path}: source ${key} couldn't be verified`));
    const { title, promises, state, affirmed } = meta;
    pages.push({ slug, path, title, promises, state, status, changed, freshness, affirmed: affirmed ?? null, markdown: body });
  }
  if (problems.length) {
    for (const p of problems) env.error(p);
    env.error("\nNo bundle written.");
    return 1;
  }
  const result: Bundle = { schema_version: 1, commit, pages };
  try {
    writeFileSync(out, JSON.stringify(result, null, 2) + "\n");
  } catch (e) {
    env.error(`can't write ${out}: ${reason(e)}`);
    return 1;
  }
  env.log(`Wrote ${pages.length} page${pages.length === 1 ? "" : "s"} at ${commit.slice(0, 7)} to ${out}`);
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(import.meta.dirname, "../../..");
  process.exitCode = main(process.argv.slice(2), {
    root,
    cwd: process.cwd(),
    issues: defaultResolver(root),
    log: console.log,
    error: console.error,
  });
}
