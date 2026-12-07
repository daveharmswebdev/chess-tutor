import { describe, expect, it } from "vitest";
import { gitRepo } from "../src/git.ts";
import type { Source } from "../src/page.ts";
import { fingerprintSource, sourceKey } from "../src/sources.ts";
import { statusOf } from "../src/status.ts";
import type { IssueLookup } from "../src/types.ts";
import { fakeDeps, noIssues, page, pageText, tempRepo } from "./helpers.ts";

/** A repository whose page was agreed at its first commit (1 Dec), resting on `source`. */
function agreed(files: Record<string, string>, source: Source) {
  const t = tempRepo();
  const base = t.commit("2026-12-01", files);
  const deps = { repo: gitRepo(t.root), issues: noIssues };
  const f = fingerprintSource(source, base, deps);
  if (f.result !== "found") throw new Error(f.result);
  // JSON is YAML.
  const make = (commit: string) =>
    page(pageText({ sources: [JSON.stringify(source)], affirmed: { commit, fingerprints: { [sourceKey(source)]: f.fingerprint } } }));
  return { ...t, base, deps, make, page: make(base) };
}
const fileRepo = () => agreed({ "a.txt": "1", "b.txt": "1" }, { kind: "file", path: "a.txt" });

describe("file sources", () => {
  it("current after the agreement, and after unrelated changes", () => {
    const r = fileRepo();
    const head = r.commit("2026-12-03", { "b.txt": "2" });
    expect(statusOf(r.page, head, r.deps)).toEqual({
      status: "current",
      changed: [],
      unverified: [],
      freshness: `Current as of ${head.slice(0, 7)}, affirmed 6 Dec 2026 by Test Owner`,
    });
  });

  it("out of date after the file changes, dated by the first commit that changed it", () => {
    const r = fileRepo();
    r.commit("2026-12-07", { "b.txt": "2" });
    r.commit("2026-12-09", { "a.txt": "2" });
    const head = r.commit("2026-12-11", { "a.txt": "3" });
    expect(statusOf(r.page, head, r.deps)).toEqual({
      status: "out-of-date",
      changed: [{ key: "file:a.txt", changed_on: "2026-12-09" }],
      unverified: [],
      freshness: "Out of date: a.txt changed on 9 Dec 2026",
    });
  });

  it("current again when the change is undone", () => {
    const r = fileRepo();
    r.commit("2026-12-09", { "a.txt": "2" });
    expect(statusOf(r.page, r.commit("2026-12-10", { "a.txt": "1" }), r.deps).status).toBe("current");
  });

  it("out of date when the file is deleted", () => {
    const r = fileRepo();
    const head = r.commit("2026-12-09", { "a.txt": null });
    expect(statusOf(r.page, head, r.deps).changed).toEqual([{ key: "file:a.txt", changed_on: "2026-12-09" }]);
  });

  it.each(["d", "d/", "d/*", ":(glob)**"])("%s is not a file", (path) => {
    const t = tempRepo();
    const head = t.commit("2026-12-01", { "d/a.txt": "1" });
    expect(gitRepo(t.root).blobSha(head, path)).toBeNull();
  });
});

it("a JSON pointer changes only when its value changes", () => {
  const r = agreed({ "c.json": '{"bot":{"weakening":1},"x":1}' }, { kind: "file", path: "c.json", pointer: "bot.weakening" });
  const layout = r.commit("2026-12-07", { "c.json": '{\n"x":2, "bot":{"weakening":1}}' });
  expect(statusOf(r.page, layout, r.deps).status).toBe("current");
  const head = r.commit("2026-12-09", { "c.json": '{"x":2,"bot":{"weakening":2}}' });
  expect(statusOf(r.page, head, r.deps).changed).toEqual([{ key: "file:c.json#bot.weakening", changed_on: "2026-12-09" }]);
});

it("a requirement changes only when its own row does", () => {
  const rows = (three: string, four: string) => ({ "docs/requirements.md": `| FR-3 | ${three} | BR-1 |\n| FR-4 | ${four} | BR-1 |` });
  const r = agreed(rows("x", "y"), { kind: "requirement", id: "FR-3" });
  r.commit("2026-12-07", rows("x", "z"));
  const head = r.commit("2026-12-09", rows("xx", "z"));
  expect(statusOf(r.page, head, r.deps).freshness).toBe("Out of date: FR-3 changed on 9 Dec 2026");
});

describe("when the agreed commit isn't in the local history", () => {
  const undated = {
    status: "out-of-date",
    changed: [{ key: "file:a.txt", changed_on: null }],
    unverified: [],
    freshness: "Out of date: a.txt changed",
  };

  it("unknown commit: still out of date, without a date", () => {
    const r = fileRepo();
    const head = r.commit("2026-12-09", { "a.txt": "2" });
    expect(statusOf(r.make("deadbeef"), head, r.deps)).toEqual(undated);
  });

  it("unknown commit: current when the fingerprints match", () => {
    const r = fileRepo();
    expect(statusOf(r.make("deadbeef"), r.base, r.deps).status).toBe("current");
  });

  it("a branch commit lost to a squash merge gives no date, even if it is still on disk", () => {
    const r = fileRepo();
    r.git(["checkout", "-q", "-b", "side"]);
    const side = r.commit("2026-12-02", { "b.txt": "side" });
    r.git(["checkout", "-q", "main"]);
    const head = r.commit("2026-12-09", { "a.txt": "2" });
    expect(statusOf(r.make(side), head, r.deps)).toEqual(undated);
  });

  it("a shallow clone", () => {
    const r = fileRepo();
    r.commit("2026-12-09", { "a.txt": "2" });
    const clone = tempRepo();
    clone.git(["fetch", "-q", "--depth", "1", `file://${r.root}`, "main"]);
    const head = clone.git(["rev-parse", "FETCH_HEAD"]);
    expect(statusOf(r.page, head, { repo: gitRepo(clone.root), issues: noIssues })).toEqual(undated);
  });
});

describe("issues and PRs", () => {
  const status = (kind: "issue" | "pr", now: IssueLookup) => {
    const text = pageText({ sources: [`{ kind: ${kind}, number: 9 }`], affirmed: { fingerprints: { [`${kind}:9`]: "OPEN" } } });
    return statusOf(page(text), "e4baa08", fakeDeps({}, () => now));
  };

  it("current while the state is the same", () =>
    expect(status("issue", { result: "found", state: "OPEN", changedOn: "2026-12-09" }).status).toBe("current"));

  it("out of date when the issue closes", () =>
    expect(status("issue", { result: "found", state: "CLOSED", changedOn: "2026-12-09" })).toMatchObject({
      status: "out-of-date",
      changed: [{ key: "issue:9", changed_on: "2026-12-09" }],
      freshness: "Out of date: issue #9 changed on 9 Dec 2026",
    }));

  it("no date when the issue is open again: GitHub's update date moves with every comment", () => {
    const text = pageText({ sources: ["{ kind: issue, number: 9 }"], affirmed: { fingerprints: { "issue:9": "CLOSED" } } });
    const deps = fakeDeps({}, () => ({ result: "found", state: "OPEN", changedOn: "2026-12-09" }));
    expect(statusOf(page(text), "e4baa08", deps)).toMatchObject({
      changed: [{ key: "issue:9", changed_on: null }],
      freshness: "Out of date: issue #9 changed",
    });
  });

  it("out of date when the PR merges", () =>
    expect(status("pr", { result: "found", state: "MERGED", changedOn: "2026-12-09" }).freshness).toBe(
      "Out of date: PR #9 changed on 9 Dec 2026",
    ));

  it("never current when GitHub can't be reached", () =>
    expect(status("issue", { result: "unavailable", reason: "no gh" })).toMatchObject({
      status: "out-of-date",
      changed: [],
      unverified: ["issue:9"],
      freshness: "Out of date: issue #9 couldn't be checked",
    }));
});

describe("agreement", () => {
  it("not agreed without a record", () =>
    expect(statusOf(page(pageText({ affirmed: null })), "e4baa08", fakeDeps())).toEqual({
      status: "not-agreed",
      changed: [],
      unverified: [],
      freshness: "Not agreed yet",
    }));

  it.each([
    ["{ kind: file, path: a.txt }", "file:a.txt", "a.txt"],
    ["{ kind: issue, number: 9 }", "issue:9", "issue #9"],
    ['{ kind: external, url: "https://example.com/x", retrieved: 2026-12-01, fingerprint: abc }', "external:https://example.com/x", "https://example.com/x"],
  ])("a source added since the agreement: %s", (source, key, label) => {
    const deps = fakeDeps({ "a.txt": "a" }, () => ({ result: "found", state: "CLOSED", changedOn: "2026-12-09" }));
    expect(statusOf(page(pageText({ sources: [source], affirmed: { fingerprints: {} } })), "e4baa08", deps)).toEqual({
      status: "out-of-date",
      changed: [{ key, changed_on: null }],
      unverified: [],
      freshness: `Out of date: ${label} was added to the page`,
    });
  });

  it("a source dropped since the agreement", () => {
    const text = pageText({ affirmed: { fingerprints: { "file:a.txt": "blob:a", "file:gone.txt": "x" } } });
    expect(statusOf(page(text), "e4baa08", fakeDeps())).toEqual({
      status: "out-of-date",
      changed: [{ key: "file:gone.txt", changed_on: null }],
      unverified: [],
      freshness: "Out of date: file:gone.txt was removed from the page",
    });
  });
});

describe("external sources", () => {
  const status = (agreed: string) => {
    const source = '{ kind: external, url: "https://example.com/x", retrieved: 2026-12-09, fingerprint: abc }';
    const text = pageText({ sources: [source], affirmed: { fingerprints: { "external:https://example.com/x": agreed } } });
    return statusOf(page(text), "e4baa08", fakeDeps());
  };

  it.each([["old, abc"], ["abc, old"]])("one URL recorded with two fingerprints (%s) is never current", (pair) => {
    const sources = pair.split(", ").map((f) => `{ kind: external, url: "https://example.com/x", retrieved: 2026-12-09, fingerprint: ${f} }`);
    const text = pageText({ sources, affirmed: { fingerprints: { "external:https://example.com/x": "abc" } } });
    expect(statusOf(page(text), "e4baa08", fakeDeps()).changed).toEqual([{ key: "external:https://example.com/x", changed_on: "2026-12-09" }]);
  });

  it("current while the recorded fingerprint is the agreed one", () => expect(status("abc").status).toBe("current"));

  it("out of date when it differs, dated by when it was retrieved", () =>
    expect(status("old")).toEqual({
      status: "out-of-date",
      changed: [{ key: "external:https://example.com/x", changed_on: "2026-12-09" }],
      unverified: [],
      freshness: "Out of date: https://example.com/x changed on 9 Dec 2026",
    }));
});
