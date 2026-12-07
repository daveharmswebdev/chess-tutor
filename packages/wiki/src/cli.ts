// The wiki's commands (ADR-008, #127):
//   pnpm wiki:check                checks every page in docs/wiki; exits 1 and names every problem
//   pnpm wiki:bundle --out <file>  writes every page at HEAD, with its status, as JSON
import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { checkPage } from "./check.ts";
import { gitRepo } from "./git.ts";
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

/** The page files among `paths`, sorted by slug. */
function pagePaths(paths: string[]): string[] {
  return paths.filter((p) => p.endsWith(".md") && !NOT_PAGES.has(p)).sort();
}

/** Checks the pages as they are on disk, against sources at HEAD, so a draft can be checked before it is committed. */
function check(env: CliEnv): number {
  const dir = join(env.root, WIKI);
  const paths = pagePaths(existsSync(dir) ? readdirSync(dir).map((name) => `${WIKI}/${name}`) : []);
  if (!paths.length) {
    env.log(`${WIKI} has no pages yet.`);
    return 0;
  }
  const repo = gitRepo(env.root);
  const head = repo.head();
  const problems = paths.flatMap((path) => {
    const r = parsePage(path, readFileSync(join(env.root, path), "utf8"));
    return r.ok ? checkPage(r.page, head, { repo, issues: env.issues }) : r.problems;
  });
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
  const problems: string[] = [];
  const pages: BundlePage[] = [];
  for (const path of pagePaths(repo.list(commit, WIKI))) {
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
  writeFileSync(out, JSON.stringify(result, null, 2) + "\n");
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
