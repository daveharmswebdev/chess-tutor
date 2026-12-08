// The wiki's commands (ADR-008, #127, #128). They are described in docs/wiki/README.md.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { affected } from "./affected.ts";
import { agree } from "./agree.ts";
import { checkPage } from "./check.ts";
import { DENIED, deny, parseDenied } from "./denied.ts";
import { WIKI, findPages, onDisk, reason, writeOut, type CliEnv } from "./files.ts";
import { gitRepo, type GitRepo } from "./git.ts";
import { defaultResolver } from "./issues.ts";
import { parsePage } from "./page.ts";
import { preview } from "./preview.ts";
import { sourceKey } from "./sources.ts";
import { statusOf } from "./status.ts";
import { TOPICS } from "./topics.ts";
import type { Bundle, BundleGuide, BundlePage } from "./types.ts";

export type { CliEnv } from "./files.ts";

type Options = Record<string, string>;

interface Command {
  usage: string;
  /** Takes the path of a page. */
  page?: true;
  required?: string[];
  optional?: string[];
  flags?: string[];
  /** Returns the exit code; throws to fail with a message. `o.page` is the path; a flag that was given is "yes". */
  run: (env: CliEnv, o: Options) => number | void;
}

const COMMANDS = new Map<string, Command>([
  ["check", { usage: "", run: check }],
  ["bundle", { usage: "--out <file>", required: ["out"], run: (env, o) => bundle(env, resolve(env.cwd, o.out!)) }],
  [
    "affected",
    {
      usage: "--from <sha> [--promises FR-3,NFR-2] [--items 84,88]",
      required: ["from"],
      optional: ["promises", "items"],
      run: (env, o) => affected(env, { from: o.from!, promises: o.promises ?? "", items: o.items ?? "" }),
    },
  ],
  [
    "preview",
    {
      usage: "<page> --base <sha> --out <file.html> [--repo <https url>]",
      page: true,
      required: ["base", "out"],
      optional: ["repo"],
      run: (env, o) => preview(env, { page: o.page!, base: o.base!, out: resolve(env.cwd, o.out!), repo: o.repo ?? null }),
    },
  ],
  [
    "agree",
    {
      usage: "<page> --by <name> --at <YYYY-MM-DD> --commit <sha> --shown <16 hex>",
      page: true,
      required: ["by", "at", "commit", "shown"],
      run: (env, o) => agree(env, { page: o.page!, by: o.by!, at: o.at!, commit: o.commit!, shown: o.shown! }),
    },
  ],
  [
    "deny",
    {
      usage: "<page> --by <name> --at <YYYY-MM-DD> --reason <text> [--product]",
      page: true,
      required: ["by", "at", "reason"],
      flags: ["product"],
      run: (env, o) => deny(env, { page: o.page!, by: o.by!, at: o.at!, reason: o.reason!, product: o.product !== undefined }),
    },
  ],
]);

/** Returns the exit code. */
export function main(args: string[], env: CliEnv): number {
  const [name = "", ...rest] = args.filter((a) => a !== "--");
  const command = COMMANDS.get(name);
  const options = command && parse(command, rest);
  if (!options) {
    const commands = command ? [[name, command] as const] : [...COMMANDS];
    env.error(`usage: ${commands.map(([n, c]) => `pnpm wiki:${n} ${c.usage}`.trim()).join("\n       ")}`);
    return 2;
  }
  try {
    return command.run(env, options) ?? 0;
  } catch (e) {
    env.error(reason(e));
    return 1;
  }
}

/** The command's options; null when one is unknown, missing or blank. */
function parse(command: Command, args: string[]): Options | null {
  const strings = [...(command.required ?? []), ...(command.optional ?? [])];
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: Object.fromEntries([
        ...strings.map((n) => [n, { type: "string" as const }]),
        ...(command.flags ?? []).map((n) => [n, { type: "boolean" as const }]),
      ]),
    });
    const options: Options = {};
    for (const [n, v] of Object.entries(values)) options[n] = v === true ? "yes" : String(v).trim();
    if (positionals.length !== (command.page ? 1 : 0)) return null;
    if (positionals[0] !== undefined) options.page = positionals[0];
    return (command.required ?? []).every((n) => options[n]) ? options : null;
  } catch {
    return null;
  }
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

function checkDenied(env: CliEnv): string[] {
  const file = join(env.root, DENIED);
  if (!existsSync(file)) return [];
  try {
    const r = parseDenied(readFileSync(file, "utf8"));
    return r.ok ? [] : r.problems;
  } catch (e) {
    return [`${DENIED}: can't be read: ${reason(e)}`];
  }
}

/** Checks the pages as they are on disk, against sources at HEAD, so a draft can be checked before it is committed. */
function check(env: CliEnv): number {
  const { pages: paths, problems } = findPages(onDisk(env.root));
  problems.push(...checkDenied(env));
  if (!paths.length && !problems.length) {
    env.log(`${WIKI} has no pages yet.`);
    return 0;
  }
  if (paths.length) {
    const repo = gitRepo(env.root);
    const head = repo.head();
    problems.push(...paths.flatMap((path) => checkFile(env, path, head, repo)));
  }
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
  const guides: BundleGuide[] = [];
  for (const path of paths) {
    const r = parsePage(path, repo.readFile(commit, path) ?? "");
    if (!r.ok) {
      problems.push(...r.problems);
      continue;
    }
    const { page } = r;
    const { slug, meta } = page;
    const { status, changed, unverified, freshness } = statusOf(page, commit, { repo, issues: env.issues });
    problems.push(...unverified.map((key) => `${path}: source ${key} couldn't be verified`));
    const sections = Object.fromEntries(Object.entries(meta.sections).map(([id, s]) => [id, [...new Set(s.sources.map(sourceKey))]]));
    const name = { slug, path, title: meta.title };
    const rest = { status, changed, freshness, affirmed: meta.affirmed ?? null, sections, markdown: page.body };
    if (page.kind === "guide") guides.push({ ...name, topic: page.meta.topic, order: page.meta.order, ...rest });
    else pages.push({ ...name, promises: page.meta.promises, state: page.meta.state, ...rest });
  }
  const topicOrder = (g: BundleGuide) => TOPICS.findIndex((t) => t.id === g.topic);
  guides.sort((a, b) => topicOrder(a) - topicOrder(b) || a.order - b.order || (a.slug < b.slug ? -1 : 1));
  if (problems.length) {
    for (const p of problems) env.error(p);
    env.error("\nNo bundle written.");
    return 1;
  }
  const result: Bundle = { schema_version: 1, commit, pages, topics: TOPICS, guides };
  writeOut(out, JSON.stringify(result, null, 2) + "\n");
  const count = pages.length + guides.length;
  env.log(`Wrote ${count} page${count === 1 ? "" : "s"} at ${commit.slice(0, 7)} to ${out}`);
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
