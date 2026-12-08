import { existsSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.ts";
import { ghResolver } from "../src/issues.ts";
import type { Bundle, IssueResolver } from "../src/types.ts";
import { noIssues, pageText, stamp, tempRepo } from "./helpers.ts";

function run(root: string, args: string[], issues: IssueResolver = noIssues) {
  const out: string[] = [];
  const print = (s: string) => void out.push(s);
  const code = main(args, { root, cwd: root, issues, log: print, error: print });
  return { code, out: out.join("\n") };
}
const NO_PAGES = { "docs/wiki/index.md": "# Promises\n", "docs/wiki/README.md": "# Wiki\n" };

describe("check", () => {
  it("passes with no pages", () => {
    const t = tempRepo();
    t.commit("2026-12-01", NO_PAGES);
    expect(run(t.root, ["check"])).toEqual({ code: 0, out: expect.stringMatching(/no pages yet/) });
  });

  it("passes when docs/wiki doesn't exist", () => {
    const t = tempRepo();
    t.commit("2026-12-01", { "a.txt": "1" });
    expect(run(t.root, ["check"]).code).toBe(0);
  });

  it("names every problem on every page, including a page not committed yet", () => {
    const t = tempRepo();
    t.commit("2026-12-01", { ...NO_PAGES, "docs/wiki/one.md": "nothing here\n" });
    t.write("docs/wiki/two.md", pageText({ sources: ["{ kind: file, path: nope }"], affirmed: null }));
    const r = run(t.root, ["check"]);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/docs\/wiki\/one\.md: .*front matter/);
    expect(r.out).toMatch(/docs\/wiki\/two\.md: .*file:nope/);
    expect(r.out).toMatch(/docs\/wiki\/two\.md: .*not agreed/);
  });

  it("passes a good page", () => {
    const t = tempRepo();
    t.commit("2026-12-01", { "a.txt": "1", "docs/wiki/one.md": stamp(pageText()) });
    expect(run(t.root, ["check"])).toEqual({ code: 0, out: expect.stringMatching(/1 page/) });
  });
});

describe("bundle", () => {
  const read = (p: string) => JSON.parse(readFileSync(p, "utf8")) as Bundle;

  it("writes an empty bundle with no pages", () => {
    const t = tempRepo();
    const head = t.commit("2026-12-01", NO_PAGES);
    expect(run(t.root, ["bundle", "--out", "b.json"]).code).toBe(0);
    expect(read(join(t.root, "b.json"))).toEqual({ schema_version: 1, commit: head, pages: [], topics: expect.any(Array), guides: [] });
  });

  it("writes every page at HEAD with its status, sorted, ignoring uncommitted edits", () => {
    const t = tempRepo();
    const base = t.commit("2026-12-01", { "a.txt": "1" });
    const blob = t.git(["rev-parse", "HEAD:a.txt"]);
    const good = stamp(pageText({ affirmed: { commit: base, fingerprints: { "file:a.txt": blob } } }));
    const head = t.commit("2026-12-02", { ...NO_PAGES, "docs/wiki/zed.md": good, "docs/wiki/abc.md": pageText({ affirmed: null }) });
    t.write("docs/wiki/zed.md", "edited, not committed");
    t.write("docs/wiki/new.md", "not committed");

    expect(run(t.root, ["bundle", "--out", join(t.root, "b.json")]).code).toBe(0);
    const b = read(join(t.root, "b.json"));
    expect(b.pages.map((p) => [p.slug, p.status, p.affirmed === null])).toEqual([
      ["abc", "not-agreed", true],
      ["zed", "current", false],
    ]);
    expect(b.pages[1]).toEqual({
      slug: "zed",
      path: "docs/wiki/zed.md",
      title: "The bot plays at your strength",
      promises: [],
      state: "kept",
      status: "current",
      changed: [],
      freshness: `Current as of ${head.slice(0, 7)}, affirmed 6 Dec 2026 by Test Owner`,
      affirmed: { by: "Test Owner", at: "2026-12-06", commit: base, wording: expect.stringMatching(/^[0-9a-f]{8}$/), fingerprints: { "file:a.txt": blob } },
      sections: { strength: ["file:a.txt"] },
      markdown: good.slice(good.indexOf("# The bot")),
    });

    const first = readFileSync(join(t.root, "b.json"), "utf8");
    run(t.root, ["bundle", "--out", "b.json"]);
    expect(readFileSync(join(t.root, "b.json"), "utf8")).toBe(first);
  });

  it.each([
    ["not-agreed", null],
    ["out-of-date", { fingerprints: { "file:a.txt": "old" } }],
  ])("lists each section's sources, each once, in the page's order (%s)", (status, affirmed) => {
    const t = tempRepo();
    const sections = [
      "sections:",
      "  zebra:",
      "    sources:",
      "      - { kind: issue, number: 9 }",
      "      - { kind: file, path: c.json, pointer: x.y }",
      "      - { kind: issue, number: 9 }",
      "      - { kind: file, path: a.txt }",
      "  none:",
      "    sources: []",
      "  blank:",
      "  apple:",
      "    sources: [{ kind: file, path: a.txt }, { kind: requirement, id: FR-3 }]",
      "",
    ].join("\n");
    const text = stamp(pageText({ affirmed }).replace("sections:\n", sections));
    t.commit("2026-12-01", { "a.txt": "1", "docs/wiki/one.md": text });

    expect(run(t.root, ["bundle", "--out", "b.json"], () => ({ result: "found", state: "OPEN", changedOn: null })).code).toBe(0);
    const b = read(join(t.root, "b.json"));
    expect(b.schema_version).toBe(1);
    expect(b.pages[0]!.status).toBe(status);
    // As text, because toEqual ignores the order of an object's keys.
    expect(JSON.stringify(b.pages[0]!.sections)).toBe(
      JSON.stringify({
        zebra: ["issue:9", "file:c.json#x.y", "file:a.txt"],
        none: [],
        blank: [],
        apple: ["file:a.txt", "requirement:FR-3"],
        strength: ["file:a.txt"],
      }),
    );
  });

  it("writes nothing when a page can't be read", () => {
    const t = tempRepo();
    t.commit("2026-12-01", { "docs/wiki/bad.md": "x" });
    expect(run(t.root, ["bundle", "--out", "b.json"])).toEqual({ code: 1, out: expect.stringContaining("docs/wiki/bad.md") });
    expect(existsSync(join(t.root, "b.json"))).toBe(false);
  });

  it("writes nothing when GitHub can't be reached", () => {
    const t = tempRepo();
    const text = pageText({ sources: ["{ kind: pr, number: 9 }"], affirmed: { fingerprints: { "pr:9": "OPEN" } } });
    t.commit("2026-12-02", { "docs/wiki/one.md": text });
    const r = run(t.root, ["bundle", "--out", "b.json"], () => ({ result: "unavailable", reason: "no gh" }));
    expect(r).toEqual({ code: 1, out: expect.stringContaining("pr:9") });
    expect(existsSync(join(t.root, "b.json"))).toBe(false);
  });

  it.each(["nowhere/b.json", "docs"])("says so when it can't write to %s", (out) => {
    const t = tempRepo();
    t.commit("2026-12-01", NO_PAGES);
    expect(run(t.root, ["bundle", "--out", out])).toEqual({ code: 1, out: expect.stringMatching(/^can't write .*: E/) });
  });

  it("needs --out", () => expect(run("/", ["bundle"]).code).toBe(2));
});

describe.each([
  ["a page in a subfolder", "docs/wiki/sub/one.md", "docs/wiki/sub/one.md: "],
  ["a page two folders down", "docs/wiki/a/b/README.md", "docs/wiki/a/b/README.md: "],
  ["a folder named like a page", "docs/wiki/dir.md/x.txt", "docs/wiki/dir.md: "],
])("%s", (_name, file, problem) => {
  it("fails the check", () => {
    const t = tempRepo();
    t.commit("2026-12-01", { ...NO_PAGES, [file]: stamp(pageText()) });
    expect(run(t.root, ["check"])).toEqual({ code: 1, out: expect.stringContaining(problem) });
  });

  it("stops the bundle", () => {
    const t = tempRepo();
    t.commit("2026-12-01", { ...NO_PAGES, [file]: stamp(pageText()) });
    expect(run(t.root, ["bundle", "--out", "b.json"])).toEqual({ code: 1, out: expect.stringContaining(problem) });
    expect(existsSync(join(t.root, "b.json"))).toBe(false);
  });
});

it("a page that can't be opened fails the check readably", () => {
  const t = tempRepo();
  t.commit("2026-12-01", NO_PAGES);
  symlinkSync("missing", join(t.root, "docs/wiki/link.md"));
  expect(run(t.root, ["check"])).toEqual({ code: 1, out: expect.stringMatching(/docs\/wiki\/link\.md: can't be read/) });
});

it.each([[[]], [["dance"]], [["check", "--nope"]]])("prints usage for %j", (args) => {
  expect(run("/", args)).toEqual({ code: 2, out: expect.stringMatching(/usage/) });
});

describe("the gh resolver (gh itself faked)", () => {
  const json = (o: object) => ghResolver(() => JSON.stringify(o));
  const failing = (stderr: string) =>
    ghResolver(() => {
      throw Object.assign(new Error("exit 1"), { stderr });
    });

  it("passes arguments as a list and asks once per item", () => {
    const calls: string[][] = [];
    const r = ghResolver((args) => {
      calls.push(args);
      return JSON.stringify({ state: "OPEN", closedAt: null, updatedAt: "2026-12-09T01:02:03Z", url: "https://github.com/o/r/issues/9" });
    });
    expect(r("issue", 9)).toEqual({ result: "found", state: "OPEN", changedOn: null });
    r("issue", 9);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.slice(0, 3)).toEqual(["issue", "view", "9"]);
  });

  it("dates a closed issue and a merged PR by when that happened", () => {
    const at = { closedAt: "2026-12-08T01:00:00Z", updatedAt: "2026-12-09T01:00:00Z" };
    expect(json({ ...at, state: "CLOSED", url: "u/issues/9" })("issue", 9)).toMatchObject({ changedOn: "2026-12-08" });
    expect(json({ ...at, state: "MERGED", mergedAt: "2026-12-07T01:00:00Z", url: "u/pull/9" })("pr", 9)).toMatchObject({ changedOn: "2026-12-07" });
  });

  it("a PR's number is not an issue (gh issue view accepts it)", () =>
    expect(json({ state: "OPEN", updatedAt: "2026-12-09T01:00:00Z", url: "https://github.com/o/r/pull/9" })("issue", 9)).toEqual({ result: "missing" }));

  it.each([
    "GraphQL: Could not resolve to an issue or pull request with the number of 9. (repository.issue)",
    "GraphQL: Could not resolve to a PullRequest with the number of 9. (repository.pullRequest)",
  ])("missing: %s", (stderr) => expect(failing(stderr)("pr", 9)).toEqual({ result: "missing" }));

  it.each(["error connecting to api.github.com", "GraphQL: Could not resolve to a Repository with the name 'o/r'."])(
    "unavailable: %s",
    (stderr) => expect(failing(stderr + "\nmore")("issue", 9)).toEqual({ result: "unavailable", reason: stderr }),
  );

  it("unavailable when gh isn't installed or answers nonsense", () => {
    const absent = ghResolver(() => {
      throw new Error("spawnSync gh ENOENT");
    });
    expect(absent("issue", 9)).toEqual({ result: "unavailable", reason: "spawnSync gh ENOENT" });
    expect(ghResolver(() => "not json")("issue", 9).result).toBe("unavailable");
  });
});
