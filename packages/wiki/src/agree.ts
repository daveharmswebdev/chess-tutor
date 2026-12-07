// Records the owner's agreement in a page's front matter: exactly what they were shown, checked at a commit.
import { isMap, isPair, isScalar, parseDocument, type Node, type Pair, type YAMLMap } from "yaml";
import { z } from "zod";
import { checkPage, contentProblems } from "./check.ts";
import { Refusal, knownCommit, readDraft, writeOut, type CliEnv } from "./files.ts";
import { gitRepo } from "./git.ts";
import { frontMatter, parsePage, type Page } from "./page.ts";
import { shownSha } from "./shown.ts";
import { fingerprintSource, pageSources } from "./sources.ts";
import { statusOf } from "./status.ts";
import { wordingSha } from "./wording.ts";

type Affirmed = NonNullable<Page["meta"]["affirmed"]>;

export function agree(env: CliEnv, o: { page: string; by: string; at: string; commit: string; shown: string }): void {
  const { page, file, bytes } = readDraft(env, o.page);
  const source = bytes.toString("utf8");
  if (!Buffer.from(source).equals(bytes)) throw new Refusal(`${page.path}: isn't UTF-8 text`);
  if (!z.iso.date().safeParse(o.at).success) throw new Refusal(`--at ${o.at} isn't a date (YYYY-MM-DD)`);
  if (/\p{Cc}/u.test(o.by)) throw new Refusal("--by: the name must be one line of plain text");

  const repo = gitRepo(env.root);
  const deps = { repo, issues: env.issues };
  const head = repo.head();
  const commit = knownCommit(repo, o.commit);
  if (!repo.isAncestor(commit, head)) throw new Refusal(`commit ${o.commit} isn't in HEAD's history`);
  const problems = new Set([...contentProblems(page, commit, deps), ...contentProblems(page, head, deps)]);
  if (problems.size) throw new Refusal([...problems].join("\n"));

  if (o.shown !== shownSha(page, commit, deps)) {
    throw new Refusal(`${page.path}: the page or a source changed since it was shown; preview it again`);
  }

  const wording = wordingSha(page);
  const fingerprints: Record<string, string> = {};
  for (const [key, s] of pageSources(page)) {
    const f = fingerprintSource(s, commit, deps);
    if (f.result !== "found") throw new Refusal(`${page.path}: source ${key} couldn't be verified at ${o.commit}`);
    fingerprints[key] = f.fingerprint;
  }
  const affirmed: Affirmed = { by: o.by, at: o.at, commit, wording, fingerprints };
  const text = withAffirmed(source, affirmed);

  // Nothing is written unless the result is the same page, agreed.
  const after = text === null ? null : parsePage(page.path, text);
  if (text === null || !after?.ok || !sameExceptAgreement(page, after.page)) {
    throw new Refusal(`${page.path}: the agreement can't be added to this front matter safely. Write it as plain "key: value" lines.`);
  }
  const left = checkPage(after.page, commit, deps);
  if (left.length) throw new Refusal(left.join("\n"));
  const { status, freshness } = statusOf(after.page, commit, deps);
  if (status !== "current") throw new Refusal(`${page.path}: would not be current once agreed. ${freshness}`);

  writeOut(file, text);
  env.log(`${page.path}: agreed by ${o.by} on ${o.at}, at ${commit.slice(0, 7)}, wording ${wording}.`);
}

function sameExceptAgreement(a: Page, b: Page): boolean {
  const rest = ({ meta, body }: Page) => JSON.stringify([{ ...meta, affirmed: undefined }, body]);
  return rest(a) === rest(b);
}

/** The page's text with its affirmed block replaced, or added at the end of the front matter. Null when it can't be. */
function withAffirmed(source: string, affirmed: Affirmed): string | null {
  const front = frontMatter(source);
  if (!front) return null;
  const root = parseDocument(front.text, { schema: "failsafe" }).contents;
  if (!isMap(root) || root.flow) return null;
  const eol = source.slice(0, front.start).endsWith("\r\n") ? "\r\n" : "\n";
  const first = start(root.items[0]);
  if (first === null) return null;
  const indent = front.text.slice(front.text.lastIndexOf("\n", first) + 1, first);
  const block = record(affirmed).join(eol + indent);
  const splice = (from: number, to: number, text: string) => source.slice(0, front.start + from) + text + source.slice(front.start + to);

  const old = root.items.find((p) => isScalar(p.key) && p.key.value === "affirmed");
  if (!old) return splice(front.text.length, front.text.length, eol + indent + block);
  const from = start(old);
  return from === null ? null : splice(from, Math.max(end(old, front.text), from), block);
}

/** Every value is quoted: YAML would read some shas, dates and names as something else. */
function record(a: Affirmed): string[] {
  const q = (s: string) => JSON.stringify(s);
  return [
    "affirmed:",
    `  by: ${q(a.by)}`,
    `  at: ${q(a.at)}`,
    `  commit: ${q(a.commit)}`,
    `  wording: ${q(a.wording)}`,
    "  fingerprints:",
    ...Object.entries(a.fingerprints).map(([key, f]) => `    ${q(key)}: ${q(f)}`),
  ];
}

function start(pair: YAMLMap["items"][number] | undefined): number | null {
  return (pair?.key as Node | undefined)?.range?.[0] ?? null;
}

/** Where a pair's own text ends, leaving out any comment or blank line after it. */
function end(pair: Pair, text: string): number {
  const last = (node: unknown): number => {
    if (isPair(node)) return Math.max(colon(node), last(node.value));
    if (isMap(node) && !node.flow && node.items.length) return last(node.items.at(-1));
    const range = (node as Node | null)?.range;
    if (!range || range[0] === range[1]) return -1; // nothing after the colon
    return text.slice(0, range[1]).trimEnd().length;
  };
  const colon = (p: Pair): number => text.indexOf(":", (p.key as Node | null)?.range?.[1] ?? 0) + 1;
  return last(pair);
}
