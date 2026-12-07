import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { checkPage } from "../src/check.ts";
import type { Deps } from "../src/types.ts";
import { PATH, fakeDeps, page, pageText } from "./helpers.ts";

const check = (text: string, deps: Deps = fakeDeps()): string[] => checkPage(page(text), "HEAD", deps);

/** Exactly one problem, naming the page and matching `want`. */
const one = (found: string[], want: RegExp) => {
  expect(found).toEqual([expect.stringMatching(want)]);
  expect(found[0]!.startsWith(`${PATH}: `)).toBe(true);
};
const SECTION = "  strength:\n    sources: [{ kind: file, path: a.txt }]\n";
const EXTRA = "  extra:\n    sources: [{ kind: file, path: a.txt }]\n";

describe("claims and sections", () => {
  it("passes a good page", () => expect(check(pageText())).toEqual([]));

  it("a claim whose evidence has no section in the front matter", () =>
    one(check(pageText({ affirmed: { fingerprints: {} } }).replace(`sections:\n${SECTION}`, "sections: {}\n")), /claim "It plays at your strength".*"strength".*front matter/));

  it("a claim whose evidence id is an inherited property name", () =>
    expect(check(pageText().replace("evidence: strength", "evidence: constructor")).join("\n")).toMatch(/"constructor".*front matter/));

  it("a claim whose evidence has no heading in the body", () =>
    one(check(pageText().replace(/## It plays[\s\S]*$/, "")), /claim "It plays at your strength".*"strength".*heading/));

  it("a front matter section that backs no claim", () =>
    one(check(pageText().replace(SECTION, SECTION + EXTRA)), /section "extra".*front matter.*no claim/));

  it("a body section that backs no claim", () =>
    one(check(pageText() + "\n## Extra\n<!-- section: extra -->\n\nx\n"), /section "extra".*body.*no claim/));

  it("a body heading with no section marker", () => one(check(pageText() + "\n## Extra\n\nx\n"), /"Extra".*<!-- section/));

  it("two body sections with one id", () =>
    one(check(pageText() + "\n## Again\n<!-- section: strength -->\n"), /section "strength".*more than once/));

  it("a section with no source", () => one(check(pageText({ sources: [], affirmed: { fingerprints: {} } })), /section "strength".*no source/));

  it("no headline", () => one(check(pageText().replace("# The bot plays at your strength\n\nIt", "It")), /headline/));

  it("no first paragraph", () => one(check(pageText().replace("It plays at your strength.\n", "")), /first paragraph/));
});

describe("sources that don't exist", () => {
  const files = {
    "a.json": '{"bot":{}}',
    "bad.json": "{",
    "docs/requirements.md": "| FR-3 | x | BR-1 |",
    "docs/glossary.json": '{"requirements":[],"events":[]}',
  };
  it.each([
    ["{ kind: file, path: nope.txt }", "file:nope.txt"],
    ["{ kind: file, path: a.json, pointer: bot.weakening }", "file:a.json#bot.weakening"],
    ["{ kind: file, path: bad.json, pointer: bot }", "file:bad.json#bot"],
    ["{ kind: requirement, id: FR-99 }", "requirement:FR-99"],
    ["{ kind: glossary, id: FR-3 }", "glossary:FR-3"],
    ["{ kind: issue, number: 9 }", "issue:9"],
    ["{ kind: pr, number: 9 }", "pr:9"],
  ])("%s", (source, key) => {
    const text = pageText({ sources: [source], affirmed: { fingerprints: { [key]: "x" } } });
    const found = check(text, fakeDeps(files, () => ({ result: "missing" })));
    one(found, /section "strength".*doesn't exist/);
    expect(found[0]).toContain(key);
  });

  it.each(["url", "retrieved", "fingerprint"])("an external source with no %s", (field) => {
    const fields: Record<string, string> = { url: "https://example.com/x", retrieved: "2026-12-01", fingerprint: "abc" };
    delete fields[field];
    const source = `{ kind: external, ${Object.entries(fields).map(([k, v]) => `${k}: "${v}"`).join(", ")} }`;
    const key = `external:${fields.url ?? ""}`;
    one(
      check(pageText({ sources: [source], affirmed: { fingerprints: { [key]: "abc" } } })),
      new RegExp(`section "strength".*external.*no ${field}`),
    );
  });

  it("says so when GitHub can't be reached, without crashing", () => {
    const text = pageText({ sources: ["{ kind: issue, number: 9 }"], affirmed: { fingerprints: { "issue:9": "OPEN" } } });
    const deps = fakeDeps({}, () => ({ result: "unavailable", reason: "gh not found" }));
    one(check(text, deps), /issue:9.*couldn't be verified.*gh not found/);
  });
});

describe("the agreement", () => {
  it("a page with no affirmed record", () => one(check(pageText({ affirmed: null })), /not agreed/));

  it("a blank affirmed record counts as none", () =>
    one(check(pageText({ affirmed: null }).replace("---\n# The", "affirmed:\n---\n# The")), /not agreed/));

  it("an agreement that misses a source", () =>
    one(check(pageText({ affirmed: { fingerprints: {} } })), /affirmed.*file:a\.txt/));

  it("an agreement to a source the page no longer has", () =>
    one(check(pageText({ affirmed: { fingerprints: { "file:a.txt": "blob:a", "file:gone.txt": "x" } } })), /affirmed.*file:gone\.txt/));

  it("doesn't fail when an external source's fingerprint changed", () => {
    const source = '{ kind: external, url: "https://example.com/x", retrieved: 2026-12-01, fingerprint: new }';
    expect(check(pageText({ sources: [source], affirmed: { fingerprints: { "external:https://example.com/x": "old" } } }))).toEqual([]);
  });

  it("doesn't fail a page that is merely out of date", () =>
    expect(check(pageText({ affirmed: { fingerprints: { "file:a.txt": "old" } } }))).toEqual([]));
});

it("the README's example page passes", () => {
  const readme = readFileSync(resolve(import.meta.dirname, "../../../docs/wiki/README.md"), "utf8");
  const example = /```md\n([\s\S]*?)\n```/.exec(readme)?.[1];
  expect(example).toBeDefined();
  const files = { "docs/requirements.md": "| FR-99 | x | BR-1 |", "config/shop.json": '{"hours":{"opens":"09:00"}}' };
  expect(check(example!, fakeDeps(files, () => ({ result: "found", state: "OPEN", changedOn: null })))).toEqual([]);
});
