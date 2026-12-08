// A draft as the reader will see it, for the owner to agree to: one HTML file with changes and sources marked.
import { contentProblems } from "./check.ts";
import { Refusal, knownCommit, parsed, readDraft, writeOut, type CliEnv } from "./files.ts";
import { gitRepo, type GitRepo } from "./git.ts";
import type { Page, PromisePage, Source } from "./page.ts";
import { escape, renderBody, safeHref } from "./render.ts";
import { shownSha } from "./shown.ts";
import { fingerprintSource, sourceKey, sourceLabel, sourcePath, sourceText } from "./sources.ts";
import { plainDate } from "./status.ts";
import { topicTitle } from "./topics.ts";
import type { Deps } from "./types.ts";
import { wordingSha } from "./wording.ts";

/** Longer old and new texts aren't shown. */
const SHORT = 800;

interface Context {
  deps: Deps;
  repo: GitRepo;
  head: string;
  base: string;
  /** The page at base; null when the draft is a new page. */
  before: Page | null;
  repoUrl: string | null;
}

export function preview(env: CliEnv, o: { page: string; base: string; out: string; repo: string | null }): void {
  const { page } = readDraft(env, o.page);
  const repo = gitRepo(env.root);
  const head = repo.head();
  const base = knownCommit(repo, o.base);
  const repoUrl = o.repo === null ? null : checkRepoUrl(o.repo);
  const text = repo.readFile(base, page.path);
  const before = text === null ? null : parsed(page.path, text);
  const deps = { repo, issues: env.issues };

  writeOut(o.out, html(page, { deps, repo, head, base, before, repoUrl }));
  const shown = shownSha(page, head, deps);
  const problems = contentProblems(page, head, deps);
  env.log(JSON.stringify({ slug: page.slug, wording: wordingSha(page), shown, new: before === null, problems }, null, 2));
}

function checkRepoUrl(arg: string): string {
  const url = arg.replace(/\/+$/, "").replace(/\.git$/, "");
  if (!/^https:\/\/[^\s"'<>\\?#]+$/.test(url)) throw new Refusal(`--repo ${arg} isn't an https address`);
  return url;
}

const STATES: Record<PromisePage["meta"]["state"], string> = { kept: "Kept", "at-risk": "At risk", "not-yet": "Not yet" };
const KINDS: Record<Page["kind"], string> = { promise: "a promise page", guide: "a guide" };

/** What the owner agrees to besides the body. */
function facts(page: Page): [name: string, value: string][] {
  const title: [string, string] = ["Title", page.meta.title];
  if (page.kind === "guide") return [title, ["Topic", topicTitle(page.meta.topic)]];
  return [title, ["State", STATES[page.meta.state]], ["Promises", page.meta.promises.join(", ") || "none"]];
}

function html(page: Page, c: Context): string {
  const { meta } = page;
  const body = renderBody(page.body, c.before?.body ?? null);
  const shown = new Set(body.parts.map((p) => p.id));
  // The <div> ends a fold the page left open, so it can't hide the sources.
  const parts = body.parts.map(
    (p) => `<section>\n${p.layout ? note("The layout of this part changed") : ""}<div>\n${p.html}</div>\n${removedList(p.removed)}${p.id !== null && Object.hasOwn(meta.sections, p.id) ? sourcesOf(meta.sections[p.id]!.sources, c) : ""}</section>`,
  );
  // Sources are never left out, even when the body lacks their section.
  for (const [id, s] of Object.entries(meta.sections)) {
    if (!shown.has(id)) parts.push(`<section>\n<h2>No section in the page: ${escape(id)}</h2>\n${sourcesOf(s.sources, c)}</section>`);
  }
  if (body.removed.length) parts.push(`<section>\n<h2>Removed</h2>\n${removedList(body.removed)}</section>`);
  const dropped = Object.entries(c.before?.meta.sections ?? {}).flatMap(([id, s]) => {
    const now = Object.hasOwn(meta.sections, id) ? meta.sections[id]!.sources.map(sourceKey) : [];
    return s.sources.filter((old) => !now.includes(sourceKey(old))).map((old) => `${label(old)}, in section "${id}"`);
  });
  if (dropped.length) {
    parts.push(`<aside>\n<p class="label">No longer a source</p>\n<ul>${dropped.map((d) => `<li>${escape(d)}</li>`).join("\n")}</ul>\n</aside>`);
  }

  const was = new Map(c.before ? facts(c.before) : []);
  const rekinded = c.before && c.before.kind !== page.kind ? note(`This was ${KINDS[c.before.kind]} and is now ${KINDS[page.kind]}`) : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${escape(meta.title)}</title>
<style>${CSS}</style>
</head>
<body>
<main>
<header>
<p><span class="badge">Proposed: not agreed yet</span>${c.before ? "" : ' <span class="badge">New page</span>'}</p>
<p class="facts">${facts(page)
    .map(([name, value]) => fact(name, value, was.get(name)))
    .join("<br>\n")}</p>
${rekinded}${body.reordered ? note("The order of the sections changed") : ""}</header>
${parts.join("\n")}
</main>
</body>
</html>
`;
}

function fact(name: string, now: string, was: string | undefined): string {
  const value = was === undefined || was === now ? escape(now) : `<mark>${escape(now)}</mark> (was: ${escape(was)})`;
  return `${name}: ${value}`;
}

function note(text: string): string {
  return `<p class="layout">${text}</p>\n`;
}

function removedList(removed: string[]): string {
  if (!removed.length) return "";
  return `<div class="removed">\n<p class="label">No longer says</p>\n<ul>\n${removed.map((r) => `<li><del>${r}</del></li>`).join("\n")}\n</ul>\n</div>\n`;
}

function sourcesOf(sources: Source[], c: Context): string {
  const items = sources.map((s) => sourceItem(s, c));
  return `<aside>\n<p class="label">Sources</p>\n${items.length ? `<ul>\n${items.join("\n")}\n</ul>` : "<p>None</p>"}\n</aside>\n`;
}

function label(s: Source): string {
  if (s.kind === "requirement") return `Requirement ${s.id}`;
  const plain = sourceLabel(s);
  if (s.kind === "external") return s.retrieved ? `${plain} (retrieved ${plainDate(s.retrieved)})` : plain;
  // A path or a JSON key keeps its own capitals.
  return s.kind === "file" ? plain : plain[0]!.toUpperCase() + plain.slice(1);
}

function link(s: Source, c: Context): string | null {
  if (s.kind === "external") {
    const url = safeHref(s.url ?? "");
    return url !== null && /^https?:/i.test(url) ? url : null;
  }
  if (c.repoUrl === null) return null;
  if (s.kind === "issue") return `${c.repoUrl}/issues/${s.number}`;
  if (s.kind === "pr") return `${c.repoUrl}/pull/${s.number}`;
  // At base, because a draft's own commits may not be on GitHub yet.
  return `${c.repoUrl}/blob/${c.base}/${sourcePath(s)!.split("/").map(encodeURIComponent).join("/")}`;
}

function sourceItem(s: Source, c: Context): string {
  const url = link(s, c);
  const name = url === null ? escape(label(s)) : `<a href="${escape(url)}" rel="noreferrer">${escape(label(s))}</a>`;
  const { status, notes } = sourceStatus(s, c);
  return `<li class="source">${name} <span class="status ${status === "changed" || status === "new" ? "news" : ""}">${escape(status)}</span>${notes
    .map((n) => `<p class="note">${escape(n)}</p>`)
    .join("")}</li>`;
}

/** How the source compares with what it was when the page at base was agreed. */
function sourceStatus(s: Source, c: Context): { status: string; notes: string[] } {
  const affirmed = c.before?.meta.affirmed;
  const key = sourceKey(s);
  const agreed = affirmed && Object.hasOwn(affirmed.fingerprints, key) ? affirmed.fingerprints[key] : undefined;
  const now = fingerprintSource(s, c.head, c.deps);
  if (now.result === "unavailable") return { status: "couldn't be checked", notes: [] };
  const missing = now.result === "missing" ? ["This source doesn't exist."] : [];
  if (agreed === undefined) return { status: "new", notes: missing };
  if (now.result === "found" && now.fingerprint === agreed) return { status: "unchanged", notes: [] };

  const isItem = s.kind === "issue" || s.kind === "pr";
  const text = isItem ? (now.result === "found" ? now.fingerprint.toLowerCase() : null) : sourceText(s, c.head, c.deps);
  const old = isItem ? agreed.toLowerCase() : agreedText(s, agreed, affirmed!.commit, c);
  const long = (text?.length ?? 0) > SHORT || (old?.length ?? 0) > SHORT;
  if (long) return { status: "changed", notes: missing };
  return { status: "changed", notes: [...(old === null ? [] : [`Was: ${old}`]), ...(text === null ? [] : [`Now: ${text}`]), ...missing] };
}

/** What the source said when it was agreed; null when the local history can't show it. */
function agreedText(s: Source, agreed: string, commit: string, c: Context): string | null {
  const sha = c.repo.resolve(commit);
  if (sha === null) return null;
  const f = fingerprintSource(s, sha, c.deps);
  return f.result === "found" && f.fingerprint === agreed ? sourceText(s, sha, c.deps) : null;
}

const CSS = `:root { color-scheme: light dark; --bg: #fff; --text: #1d2126; --soft: #5b6470; --line: #dde1e6; --panel: #f5f6f8; --mark: #fff0a8; --link: #0b5cad; }
@media (prefers-color-scheme: dark) { :root { --bg: #15181c; --text: #e6e8eb; --soft: #9aa4b0; --line: #333a42; --panel: #1e2329; --mark: #5a4b00; --link: #7db8f5; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font: 1.0625rem/1.6 system-ui, sans-serif; overflow-wrap: anywhere; }
main { max-width: 44rem; margin: 0 auto; padding: 1.25rem 1rem 4rem; }
h1 { font-size: 1.75rem; line-height: 1.2; }
h2 { font-size: 1.25rem; line-height: 1.3; margin-top: 2.5rem; }
a { color: var(--link); }
mark { background: var(--mark); color: inherit; padding: 0 .1em; border-radius: 2px; }
pre { background: var(--panel); padding: .75rem; overflow-x: auto; white-space: pre-wrap; }
table { display: block; overflow-x: auto; border-collapse: collapse; }
th, td { border: 1px solid var(--line); padding: .3rem .6rem; text-align: left; overflow-wrap: normal; }
aside, .removed { margin: 1rem 0; padding: .6rem .9rem; background: var(--panel); border-left: 3px solid var(--line); font-size: .9rem; }
aside ul, .removed ul { margin: .25rem 0; padding-left: 1.1rem; }
.label { margin: 0; color: var(--soft); font-weight: 600; }
.facts, .note { color: var(--soft); font-size: .9rem; }
.note { margin: .25rem 0; }
.badge { display: inline-block; padding: .1rem .6rem; border: 1px solid var(--soft); border-radius: 1rem; font-size: .85rem; font-weight: 600; }
.status { color: var(--soft); }
.layout { display: inline-block; margin: .5rem 0; padding: .1rem .6rem; background: var(--mark); border-radius: 2px; font-size: .9rem; }
.news { background: var(--mark); color: inherit; padding: 0 .3em; border-radius: 2px; }`;
