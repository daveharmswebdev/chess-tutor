import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { IssueResolver } from "../src/types.ts";
import { PATH, noIssues, pageText, tempRepo } from "./helpers.ts";
import { run } from "./run.ts";

const DENIED = "docs/wiki/denied.json";

function setup(sources = ["{ kind: file, path: a.txt }"]) {
  const t = tempRepo();
  t.commit("2026-12-01", { "a.txt": "1", "docs/requirements.md": "| FR-3 | Plays. | BR-1 |" });
  t.write(PATH, pageText({ sources, affirmed: null }).replace("promises: []", "promises: [FR-3]"));
  const deny = (extra: string[] = [], issues: IssueResolver = noIssues, at = "2026-12-06") =>
    run(t.root, ["deny", PATH, "--by", "Dave", "--at", at, "--reason", "Too vague", ...extra], issues);
  const read = () => readFileSync(join(t.root, DENIED), "utf8");
  return { ...t, deny, read, blob: t.git(["rev-parse", "HEAD:a.txt"]) };
}

it("creates the file, with sources as at HEAD, and leaves the draft alone", () => {
  const t = setup();
  const before = readFileSync(join(t.root, PATH), "utf8");
  t.write("a.txt", "not committed");
  expect(t.deny()).toMatchObject({ code: 0, err: "" });
  const entry = { slug: "strength", promises: ["FR-3"], by: "Dave", at: "2026-12-06", reason: "Too vague", cause: "draft", fingerprints: { "file:a.txt": t.blob } };
  expect(t.read()).toBe(JSON.stringify({ denied: [entry] }, null, 2) + "\n");
  expect(readFileSync(join(t.root, PATH), "utf8")).toBe(before);
});

it("appends, oldest first, and records a broken promise", () => {
  const t = setup();
  t.deny();
  expect(t.deny(["--product"], noIssues, "2026-12-07").code).toBe(0);
  t.deny([], noIssues, "2026-12-05");
  const { denied } = JSON.parse(t.read()) as { denied: { at: string; cause: string }[] };
  expect(denied.map((d) => [d.at, d.cause])).toEqual([
    ["2026-12-05", "draft"],
    ["2026-12-06", "draft"],
    ["2026-12-07", "product"],
  ]);
});

it("records every kind of source, even a missing one or one GitHub can't answer for", () => {
  const t = setup([
    "{ kind: file, path: nope }",
    "{ kind: issue, number: 9 }",
    "{ kind: pr, number: 8 }",
    '{ kind: external, url: "https://e.com", retrieved: 2026-12-01, fingerprint: abc }',
  ]);
  t.deny([], (kind) => (kind === "issue" ? { result: "found", state: "OPEN", changedOn: null } : { result: "unavailable", reason: "no gh" }));
  expect(JSON.parse(t.read()).denied[0].fingerprints).toEqual({
    "file:nope": "missing",
    "issue:9": "OPEN",
    "pr:8": "unverified",
    "external:https://e.com": "abc",
  });
});

describe("refusals write nothing", () => {
  it("a malformed denied.json", () => {
    const t = setup();
    t.write(DENIED, "[]");
    expect(t.deny()).toMatchObject({ code: 1, err: expect.stringContaining(DENIED) });
    expect(t.read()).toBe("[]");
  });

  it.each<[string, string[], number]>([
    ["an impossible date", ["deny", PATH, "--by", "D", "--at", "2026-13-01", "--reason", "x"], 1],
    ["a page that isn't there", ["deny", "docs/wiki/no.md", "--by", "D", "--at", "2026-12-01", "--reason", "x"], 1],
    ["a file that isn't a page", ["deny", "a.txt", "--by", "D", "--at", "2026-12-01", "--reason", "x"], 1],
    ["the README", ["deny", "docs/wiki/README.md", "--by", "D", "--at", "2026-12-01", "--reason", "x"], 1],
    ["no reason", ["deny", PATH, "--by", "D", "--at", "2026-12-01"], 2],
    ["a blank reason", ["deny", PATH, "--by", "D", "--at", "2026-12-01", "--reason", " "], 2],
    ["no page", ["deny", "--by", "D", "--at", "2026-12-01", "--reason", "x"], 2],
  ])("%s", (_name, args, code) => {
    const t = setup();
    const r = run(t.root, args);
    expect(r.code).toBe(code);
    expect(r.err).not.toBe("");
    expect(existsSync(join(t.root, DENIED))).toBe(false);
  });
});

describe("wiki:check", () => {
  const good = { slug: "s", promises: [], by: "D", at: "2026-12-06", reason: "r", cause: "draft", fingerprints: { "file:a": "x" } };
  const check = (text: string) => {
    const t = tempRepo();
    t.commit("2026-12-01", { [DENIED]: text });
    return run(t.root, ["check"]);
  };

  it("accepts a good denied.json", () => expect(check(JSON.stringify({ denied: [good] })).code).toBe(0));

  it.each([
    ["not JSON", "{"],
    ["the wrong shape", "[]"],
    ["an unknown field", JSON.stringify({ denied: [{ ...good, x: 1 }] })],
    ["a bad cause", JSON.stringify({ denied: [{ ...good, cause: "x" }] })],
    ["a bad date", JSON.stringify({ denied: [{ ...good, at: "yesterday" }] })],
    ["a source of no known kind", JSON.stringify({ denied: [{ ...good, fingerprints: { "x:a": "x" } }] })],
  ])("reports %s", (_name, text) => expect(check(text)).toMatchObject({ code: 1, err: expect.stringContaining(`${DENIED}: `) }));

  it("the bundle ignores the file", () => {
    const t = tempRepo();
    t.commit("2026-12-01", { [DENIED]: "{" });
    expect(run(t.root, ["bundle", "--out", "b.json"]).code).toBe(0);
  });
});
