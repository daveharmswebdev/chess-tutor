import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkPage } from "../src/check.ts";
import { gitRepo } from "../src/git.ts";
import { parsePage } from "../src/page.ts";
import { statusOf } from "../src/status.ts";
import type { IssueResolver } from "../src/types.ts";
import { PATH, noIssues, pageText, stamp, tempRepo } from "./helpers.ts";
import { run, shown } from "./run.ts";

const open: IssueResolver = () => ({ result: "found", state: "OPEN", changedOn: null });
const draft = (sources?: string[]) => pageText({ ...(sources ? { sources } : {}), affirmed: null });
const parsed = (text: string) => {
  const r = parsePage(PATH, text);
  if (!r.ok) throw new Error(r.problems.join("\n"));
  return r.page;
};

function setup(text: string, issues = noIssues) {
  const t = tempRepo();
  const base = t.commit("2026-12-01", { "a.txt": "1" });
  t.write(PATH, text);
  const seen = shown(t.root, PATH, issues) ?? "0".repeat(16);
  const agree = (o: Record<string, string> = {}, now = issues) => {
    const all = { by: "Dave Harms", at: "2026-12-06", commit: base, shown: seen, ...o };
    return run(t.root, ["agree", PATH, ...Object.entries(all).map(([k, v]) => `--${k}=${v}`)], now);
  };
  return { ...t, base, agree, read: () => readFileSync(join(t.root, PATH), "utf8") };
}

/** Agrees, checks that the agreement holds and the body didn't change, and returns the new text. */
function agreed(text: string, o: Record<string, string> = {}, issues = noIssues) {
  const t = setup(text, issues);
  expect(t.agree(o)).toMatchObject({ code: 0, err: "" });
  const now = t.read();
  const page = parsed(now);
  const deps = { repo: gitRepo(t.root), issues };
  expect(checkPage(page, t.base, deps)).toEqual([]);
  expect(statusOf(page, t.base, deps).status).toBe("current");
  expect(page.body).toBe(parsed(text).body);
  expect(page.meta.affirmed).toMatchObject({ by: "Dave Harms", at: "2026-12-06", commit: t.base, ...o });
  return now;
}

/** The text with its affirmed block, and that alone, cut out. */
const without = (text: string) => text.replace(/^affirmed:.*\r?\n(?:[ \t]+.*\r?\n)*/m, "");

describe("records the agreement", () => {
  it("on a new page", () => {
    const now = agreed(draft());
    expect(now).not.toBe(draft());
    expect(without(now)).toBe(draft());
  });

  it("replacing an old one", () => {
    const old = stamp(pageText({ affirmed: { fingerprints: { "file:gone": "x", "file:a.txt": "y" } } })).replace("Because.", "So.");
    const now = agreed(old);
    expect(now).not.toContain("file:gone");
    expect(without(now)).toBe(without(old));
  });

  it("in the middle of the front matter, keeping comments, order and flow style", () => {
    const old = "affirmed: # old\n  by: X\n  at: 2026-01-01\n  commit: e4baa08\n  wording: '00000000'\n  fingerprints: {a: b}   # the end\n\n# about the state\n\n";
    const text = draft().replace("---\n", "---\n# The top\n").replace("state: kept", `${old}state:   'kept'  # yes`);
    const now = agreed(text);
    expect(now.startsWith(text.slice(0, text.indexOf("affirmed:")))).toBe(true);
    expect(now.endsWith(text.slice(text.indexOf("   # the end")))).toBe(true);
  });

  it.each([
    "affirmed:\n",
    "affirmed: # none yet\n",
    "affirmed: {by: X, at: 2026-01-01, commit: e4baa08, wording: '00000000', fingerprints: {}} # flow\n",
  ])("over %j", (old) => {
    const text = draft().replace("state: kept\n", `${old}state: kept\n`);
    expect(without(agreed(text))).toBe(without(text));
  });

  it("with Windows line endings", () => {
    const text = draft().replace("state: kept", "state: kept # yes").replaceAll("\n", "\r\n");
    const now = agreed(text);
    expect(now).not.toMatch(/[^\r]\n/);
    expect(without(now)).toBe(text);
    const again = agreed(now.replace("Dave Harms", "Someone"));
    expect(again).not.toMatch(/[^\r]\n/);
    expect(without(again)).toBe(text);
  });

  it("with a BOM and a trailing comment, or an indented front matter", () => {
    const [, front, body] = /^---\n([\s\S]*?\n)---\n([\s\S]*)$/.exec(draft())!;
    expect(agreed(`﻿---\n${front}# the end\n---\n${body}`)).toContain("# the end\naffirmed:");
    agreed(`---\n${front!.trimEnd().replace(/^/gm, "  ")}\n---\n${body}`);
  });

  it("from every kind of source", () => {
    const sources = [
      "{ kind: file, path: a.txt }",
      "{ kind: issue, number: 9 }",
      '{ kind: external, url: "https://e.com/?a: b #c", retrieved: 2026-12-01, fingerprint: "1e5" }',
    ];
    const now = agreed(draft(sources), {}, open);
    expect(parsed(now).meta.affirmed!.fingerprints).toMatchObject({ "issue:9": "OPEN", "external:https://e.com/?a: b #c": "1e5" });
  });

  it.each(["yes", 'Dave: the "owner" # 1', "- x", "{a}", "O'Neil \\ é"])("by %s", (by) => void agreed(draft(), { by }));

  it("quotes what YAML could misread", () => {
    const block = /^affirmed:\n(?: +.*\n)*/m.exec(agreed(draft()))![0];
    for (const line of block.trim().split("\n")) expect(line).toMatch(/:$|: ".*"$/);
  });
});

it("takes the fingerprints at --commit, not HEAD or disk, and accepts a short sha", () => {
  const t = setup(draft());
  t.commit("2026-12-02", { "a.txt": "2" });
  t.write("a.txt", "3");
  expect(t.agree({ commit: t.base.slice(0, 8) }).code).toBe(0);
  expect(parsed(t.read()).meta.affirmed).toMatchObject({ commit: t.base, fingerprints: { "file:a.txt": t.git(["rev-parse", `${t.base}:a.txt`]) } });
});

describe("what was shown", () => {
  const CHANGED = /the page or a source changed since it was shown; preview it again/;
  const state = (s: string): IssueResolver => () => ({ result: "found", state: s, changedOn: null });

  /** Agrees after `change`, at the new HEAD. */
  const refusedAfter = (text: string, change: (t: ReturnType<typeof setup>) => void, issues = noIssues, now = issues) => {
    const t = setup(text, issues);
    change(t);
    const before = t.read();
    expect(t.agree({ commit: t.git(["rev-parse", "HEAD"]) }, now)).toMatchObject({ code: 1, out: "", err: expect.stringMatching(CHANGED) });
    expect(t.read()).toBe(before);
  };

  it("a file changed since", () => refusedAfter(draft(), (t) => void t.commit("2026-12-02", { "a.txt": "the promise is now broken" })));
  it.each(["issue", "pr"])("the state of an %s changed since", (kind) =>
    refusedAfter(draft([`{ kind: ${kind}, number: 9 }`]), () => {}, state("OPEN"), state("CLOSED")));
  it("the wording changed since", () => refusedAfter(draft(), (t) => t.write(PATH, draft().replace("Because.", "So."))));

  const twice = "[{ kind: file, path: a.txt }, { kind: file, path: b.txt }]";
  it.each([
    ["a source added", "[{ kind: file, path: a.txt }]", twice],
    ["a source dropped", twice, "[{ kind: file, path: a.txt }]"],
    ["sources reordered", twice, "[{ kind: file, path: b.txt }, { kind: file, path: a.txt }]"],
    ["a source pointed elsewhere", "[{ kind: file, path: a.txt }]", "[{ kind: file, path: b.txt }]"],
    ["a web page's fingerprint", '[{ kind: external, url: "https://e.com", retrieved: 2026-12-01, fingerprint: a }]', '[{ kind: external, url: "https://e.com", retrieved: 2026-12-01, fingerprint: b }]'],
  ])("%s since", (_name, from, to) => {
    const t = setup(draft());
    t.commit("2026-12-02", { "b.txt": "1" });
    const saying = (s: string) => draft().replace("[{ kind: file, path: a.txt }]", s);
    t.write(PATH, saying(from));
    const seen = shown(t.root, PATH)!;
    expect(seen).toMatch(/^[0-9a-f]{16}$/);
    t.write(PATH, saying(to));
    expect(t.agree({ shown: seen, commit: t.git(["rev-parse", "HEAD"]) })).toMatchObject({ code: 1, err: expect.stringMatching(CHANGED) });
    expect(t.read()).toBe(saying(to));
  });

  it("an unrelated commit doesn't matter", () => {
    const t = setup(draft());
    const head = t.commit("2026-12-02", { "b.txt": "1" });
    expect(t.agree({ commit: head })).toMatchObject({ code: 0, err: "" });
  });

  it.each<[string, string, IssueResolver]>([
    ["unavailable", "{ kind: issue, number: 9 }", () => ({ result: "unavailable", reason: "no gh" })],
    ["missing", "{ kind: file, path: nope }", noIssues],
  ])("with a source %s, there is nothing to agree to", (_name, source, issues) => {
    const t = setup(draft([source]), issues);
    const r = run(t.root, ["preview", PATH, "--base", "HEAD", "--out", ".git/p.html"], issues).json();
    expect(r.shown).toBeNull();
    expect(r.problems).toEqual([expect.stringMatching(/issue:9|file:nope/)]);
  });
});

describe("refuses, writing nothing", () => {
  const refused = (text: string, o: Record<string, string>, why: RegExp, issues = noIssues, code = 1) => {
    const t = setup(text, issues);
    expect(t.agree(o)).toMatchObject({ code, out: "", err: expect.stringMatching(why) });
    expect(t.read()).toBe(text);
  };

  it("something other than was shown", () => refused(draft(), { shown: "0".repeat(16) }, /preview it again/));
  it("--wording, which --shown replaced", () => refused(draft(), { wording: "00000000" }, /usage/, noIssues, 2));
  it("an unknown commit", () => refused(draft(), { commit: "deadbeef" }, /deadbeef/));
  it("an impossible date", () => refused(draft(), { at: "2026-02-30" }, /2026-02-30/));
  it("a name on two lines", () => refused(draft(), { by: "a\nb" }, /name/));
  it("no name", () => refused(draft(), { by: "" }, /usage/, noIssues, 2));
  it("a missing source", () => refused(draft(["{ kind: file, path: nope }"]), {}, /file:nope/));
  it("a source GitHub can't answer for", () =>
    refused(draft(["{ kind: pr, number: 9 }"]), {}, /pr:9/, () => ({ result: "unavailable", reason: "no gh" })));
  it("any other problem", () => refused(draft().replace("Because.", ""), {}, /no text/));

  it("one URL recorded two ways, which can't be current", () => {
    const s = (f: string) => `{ kind: external, url: "https://e.com", retrieved: 2026-12-01, fingerprint: ${f} }`;
    refused(draft([s("a"), s("b")]), {}, /e\.com/);
  });

  it("front matter it can't edit safely", () => {
    const { meta, body } = parsed(draft());
    refused(`---\n${JSON.stringify(meta)}\n---\n${body}`, {}, /front matter/);
  });

  it("a commit that isn't in HEAD's history", () => {
    const t = setup(draft());
    t.git(["checkout", "-q", "-b", "side"]);
    const side = t.commit("2026-12-02", { "b.txt": "1" });
    t.git(["checkout", "-q", "main"]);
    t.write(PATH, draft());
    expect(t.agree({ commit: side })).toMatchObject({ code: 1, err: expect.stringMatching(/HEAD/) });
    expect(t.read()).toBe(draft());
  });

  it("a source that isn't there at --commit yet", () => {
    const text = draft(["{ kind: file, path: late.txt }"]);
    const t = setup(text);
    t.commit("2026-12-02", { "late.txt": "1" });
    expect(t.agree()).toMatchObject({ code: 1, err: expect.stringMatching(/late\.txt/) });
    expect(t.read()).toBe(text);
  });

  it("a file that isn't UTF-8, which couldn't be kept byte for byte", () => {
    const t = setup(draft());
    const bytes = Buffer.concat([Buffer.from(draft()), Buffer.from([0xff])]);
    writeFileSync(join(t.root, PATH), bytes);
    expect(t.agree()).toMatchObject({ code: 1, err: expect.stringMatching(/UTF-8/) });
    expect(readFileSync(join(t.root, PATH)).equals(bytes)).toBe(true);
  });
});
