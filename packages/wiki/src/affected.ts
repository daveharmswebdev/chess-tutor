// Which pages a round of merges touches: the ones to update, the ones to write, and the ones left alone and why.
import { DENIED, denialReason, denials, stillApplies, type Denial } from "./denied.ts";
import { Refusal, WIKI, findPages, knownCommit, parsed, type CliEnv } from "./files.ts";
import { gitRepo } from "./git.ts";
import { promisesOf, type Page } from "./page.ts";
import { REQUIREMENTS, fingerprintSource, glossaryEntry, pageSources, requirementText, sourceLabel, sourcePath } from "./sources.ts";
import type { Deps } from "./types.ts";

export interface Affected {
  from: string;
  to: string;
  update: { slug: string; path: string; why: string[] }[];
  create: { promise: string; why: string }[];
  skipped: ({ slug: string; why: string } | { promise: string; why: string })[];
}

const list = (s: string) => [...new Set(s.split(",").map((x) => x.trim()).filter(Boolean))];

export function affected(env: CliEnv, o: { from: string; promises: string; items: string }): void {
  const ids = list(o.promises);
  const items = new Set(
    list(o.items).map((x) => {
      const n = /^#?([1-9]\d*)$/.exec(x)?.[1];
      if (n === undefined) throw new Refusal(`--items: "${x}" isn't an issue or PR number`);
      return Number(n);
    }),
  );
  const repo = gitRepo(env.root);
  const from = knownCommit(repo, o.from);
  const to = repo.head();
  const deps: Deps = {
    repo,
    issues: () => {
      throw new Error("wiki:affected doesn't ask GitHub");
    },
  };
  const { pages: paths, problems } = findPages(repo.list(to, WIKI));
  if (problems.length) throw new Refusal(problems.join("\n"));
  const pages = paths.map((path) => parsed(path, repo.readFile(to, path) ?? ""));
  const denied = denials(repo.readFile(to, DENIED));
  const result: Affected = { from, to, update: [], create: [], skipped: [] };

  for (const page of pages) {
    const { slug, path } = page;
    const changed = changedSources(page, from, to, deps);
    const why = [...changed.values(), ...itemReasons(page, items), ...ids.filter((id) => promisesOf(page).includes(id)).map((id) => `work on ${id} was merged`)];
    if (!why.length) continue;
    const denial = denied.findLast((d) => d.slug === slug);
    if (denial && !overtaken(denial, page, changed) && !answered(denial, ids) && stillApplies(denial, [page], items, to, deps)) {
      result.skipped.push({ slug, why: denialReason(denial) });
    } else {
      result.update.push({ slug, path, why });
    }
  }

  const requirements = repo.readFile(to, REQUIREMENTS) ?? "";
  // A guide has no say in whether a promise needs a page.
  const promisePages = pages.filter((p) => p.kind === "promise");
  for (const promise of ids) {
    if (promisePages.some((p) => p.meta.promises.includes(promise))) continue;
    const skip = (why: string) => result.skipped.push({ promise, why });
    const excluded = (glossaryEntry(promise, to, deps) as { excluded?: unknown } | undefined)?.excluded;
    const denial = denied.findLast((d) => d.promises.includes(promise));
    if (/^(?:BR|IR)-/.test(promise)) skip(`${promise} is background to the promises, not a promise`);
    else if (requirementText(requirements, promise) === null) skip(`${promise} isn't in ${REQUIREMENTS}`);
    else if (excluded !== undefined) skip(String(excluded));
    else if (denial && !answered(denial, ids) && stillApplies(denial, promisePages, items, to, deps)) skip(denialReason(denial));
    else result.create.push({ promise, why: `work on ${promise} was merged and no page covers it` });
  }
  env.log(JSON.stringify(result, null, 2));
}

/** The reason for each of the page's sources in this repository that differs between the commits, by key. */
function changedSources(page: Page, from: string, to: string, deps: Deps): Map<string, string> {
  const reasons = new Map<string, string>();
  for (const [key, source] of pageSources(page)) {
    if (sourcePath(source) === null) continue;
    const before = fingerprintSource(source, from, deps);
    const now = fingerprintSource(source, to, deps);
    const was = before.result === "found" ? before.fingerprint : null;
    const is = now.result === "found" ? now.fingerprint : null;
    if (was !== is) reasons.set(key, `${sourceLabel(source)} ${was === null ? "was added" : is === null ? "was removed" : "changed"}`);
  }
  return reasons;
}

function itemReasons(page: Page, items: Set<number>): string[] {
  return [...pageSources(page).values()].flatMap((s) =>
    (s.kind === "issue" || s.kind === "pr") && items.has(s.number) ? [`${sourceLabel(s)} was ${s.kind === "pr" ? "merged" : "closed"}`] : [],
  );
}

/** A denial says nothing about a page agreed to since, or about a source the denied draft didn't have. */
function overtaken(denial: Denial, page: Page, changed: Map<string, string>): boolean {
  const agreedAt = page.meta.affirmed?.at;
  return (agreedAt !== undefined && agreedAt > denial.at) || [...changed.keys()].some((key) => !Object.hasOwn(denial.fingerprints, key));
}

/** The product broke its promise, and work on that promise has been merged since. The fix may be in no source at all. */
function answered(denial: Denial, promises: string[]): boolean {
  return denial.cause === "product" && denial.promises.some((id) => promises.includes(id));
}
