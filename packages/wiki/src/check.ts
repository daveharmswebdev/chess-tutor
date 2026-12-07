// What a page must satisfy to be on main (ADR-008 §1, §2, §6). Being out of date is not a problem here:
// a code merge makes pages out of date until the owner agrees again.
import type { Page, Source } from "./page.ts";
import { fingerprintSource, pageSources, sourceKey } from "./sources.ts";
import type { Deps } from "./types.ts";
import { wordingSha } from "./wording.ts";

/** Every problem with a page, each naming the page and the claim, section or source. */
export function checkPage(page: Page, commit: string, deps: Deps): string[] {
  return [...shape(page), ...evidence(page), ...sources(page, commit, deps), ...agreement(page)].map((p) => `${page.path}: ${p}`);
}

function shape(page: Page): string[] {
  const lines = page.body.split(/\r?\n/).filter((l) => l.trim() !== "");
  if (!/^#[ \t]+\S/.test(lines[0] ?? "")) return ["no headline: the body must start with a `# ` heading"];
  if (lines[1] === undefined || /^#{1,6}[ \t]/.test(lines[1])) return ["no first paragraph under the headline"];
  return [];
}

function evidence({ meta, headings }: Page): string[] {
  const problems: string[] = [];
  const inBody = headings.flatMap((h) => h.id ?? []);
  const claimed = new Set(meta.claims.map((c) => c.evidence));

  for (const c of meta.claims) {
    const claim = `claim "${c.text}": its evidence section "${c.evidence}"`;
    if (!Object.hasOwn(meta.sections, c.evidence)) problems.push(`${claim} isn't in the front matter's sections`);
    if (!inBody.includes(c.evidence)) problems.push(`${claim} has no heading in the body`);
  }
  for (const id of Object.keys(meta.sections)) {
    if (!claimed.has(id)) problems.push(`section "${id}" (front matter) backs no claim`);
  }
  for (const id of new Set(inBody)) {
    if (!claimed.has(id)) problems.push(`section "${id}" (body) backs no claim`);
    if (inBody.indexOf(id) !== inBody.lastIndexOf(id)) problems.push(`section "${id}" is in the body more than once`);
  }
  for (const h of headings) {
    if (h.id === null) problems.push(`heading "${h.title}" backs no claim: it needs a <!-- section: id --> line right after it`);
  }
  return problems;
}

function sources(page: Page, commit: string, deps: Deps): string[] {
  return Object.entries(page.meta.sections).flatMap(([id, section]) => {
    const found = section.sources.length ? section.sources.flatMap((s) => sourceProblems(s, commit, deps)) : ["has no source"];
    return found.map((p) => `section "${id}": ${p}`);
  });
}

function sourceProblems(s: Source, commit: string, deps: Deps): string[] {
  const key = sourceKey(s);
  if (s.kind === "external") {
    return (["url", "retrieved", "fingerprint"] as const).filter((f) => !s[f]?.trim()).map((f) => `source ${key} has no ${f}`);
  }
  const f = fingerprintSource(s, commit, deps);
  if (f.result === "missing") return [`source ${key} doesn't exist`];
  if (f.result === "unavailable") return [`source ${key} couldn't be verified: ${f.reason}`];
  return [];
}

function agreement(page: Page): string[] {
  const { affirmed } = page.meta;
  if (!affirmed) return ["not agreed: there is no `affirmed` record"];
  const keys = pageSources(page);
  const agreed = Object.keys(affirmed.fingerprints);
  return [
    ...(wordingSha(page) === affirmed.wording ? [] : ["the page's wording changed since it was agreed"]),
    ...[...keys.keys()].filter((k) => !agreed.includes(k)).map((k) => `the \`affirmed\` record doesn't cover source ${k}`),
    ...agreed.filter((k) => !keys.has(k)).map((k) => `the \`affirmed\` record covers ${k}, which is no longer a source on the page`),
  ];
}
