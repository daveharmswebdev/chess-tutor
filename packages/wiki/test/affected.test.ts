import { describe, expect, it } from "vitest";
import { pageText, tempRepo } from "./helpers.ts";
import { run } from "./run.ts";

const requirements = (three = "Plays at your strength.") =>
  ["| BR-1 | Business. |", `| FR-3 | ${three} | BR-1 |`, "| FR-4 | Legal moves. | BR-1 |", "| FR-16 | A tool. | BR-1 |", "| IR-1 | Node. | x |"].join("\n");
const glossary = (label = "Your strength") =>
  JSON.stringify({ requirements: [{ id: "FR-3", label }, { id: "FR-4", label: "Legal" }, { id: "FR-16", excluded: "Internal: a tool." }] });
const SOURCES = [
  "{ kind: requirement, id: FR-3 }",
  "{ kind: glossary, id: FR-3 }",
  "{ kind: file, path: a.txt }",
  "{ kind: file, path: c.json, pointer: x }",
  "{ kind: issue, number: 84 }",
  "{ kind: pr, number: 88 }",
  '{ kind: external, url: "https://example.com/x", retrieved: 2026-12-01, fingerprint: abc }',
];
const thePage = (sources = SOURCES) => pageText({ sources, affirmed: null }).replace("promises: []", "promises: [FR-3]");
const FILES = {
  "docs/requirements.md": requirements(),
  "docs/glossary.json": glossary(),
  "docs/wiki/README.md": "# How\n",
  "docs/wiki/strength.md": thePage(),
  "a.txt": "1",
  "b.txt": "1",
  "c.json": '{"x":1,"y":1}',
};

function setup(files: Record<string, string> = {}) {
  const t = tempRepo();
  const from = t.commit("2026-12-01", { ...FILES, ...files });
  const affected = (...args: string[]) => run(t.root, ["affected", "--from", from, ...args]);
  return { ...t, from, affected };
}

it("finds nothing when nothing relevant changed", () => {
  const t = setup();
  const to = t.commit("2026-12-02", { "b.txt": "2", "c.json": '{"x":1,"y":2}' });
  expect(t.affected().json()).toEqual({ from: t.from, to, update: [], create: [], skipped: [] });
  expect(run(t.root, ["affected", "--from", t.from.slice(0, 8), "--promises", "", "--items", ""]).json().from).toBe(t.from);
});

describe("update", () => {
  it.each<[string, Record<string, string | null>, RegExp]>([
    ["a requirement", { "docs/requirements.md": requirements("Plays stronger.") }, /^FR-3 changed$/],
    ["a glossary entry", { "docs/glossary.json": glossary("Other") }, /^the glossary wording of FR-3 changed$/],
    ["a file", { "a.txt": "2" }, /^a\.txt changed$/],
    ["a deleted file", { "a.txt": null }, /^a\.txt was removed$/],
    ["a JSON value", { "c.json": '{"x":2}' }, /^x in c\.json changed$/],
  ])("%s", (_name, change, why) => {
    const t = setup();
    t.commit("2026-12-02", change);
    expect(t.affected().json().update).toEqual([{ slug: "strength", path: "docs/wiki/strength.md", why: [expect.stringMatching(why)] }]);
  });

  it.each([
    ["--items", "7,84", /issue #84/],
    ["--items", "#88", /PR #88/],
    ["--promises", "FR-3", /FR-3/],
  ])("%s %s", (option, value, why) => {
    const r = setup().affected(option, value).json();
    expect(r.update).toEqual([{ slug: "strength", path: "docs/wiki/strength.md", why: [expect.stringMatching(why)] }]);
    expect(r.create).toEqual([]);
  });

  it("gives every reason, once, for the page at HEAD, not on disk", () => {
    const t = setup();
    t.commit("2026-12-02", { "a.txt": "2", "c.json": "{}" });
    t.write("docs/wiki/strength.md", "broken");
    expect(t.affected("--items", "84,84", "--promises", "FR-3").json().update[0].why).toHaveLength(4);
  });
});

it("creates a page for a promise no page holds, and says why the others aren't proposed", () => {
  const r = setup().affected("--promises", "FR-4, FR-16,FR-99,BR-1,IR-1,FR-4").json();
  expect(r.create).toEqual([{ promise: "FR-4", why: expect.stringMatching(/no page/) }]);
  expect(r.update).toEqual([]);
  expect(r.skipped).toEqual([
    { promise: "FR-16", why: "Internal: a tool." },
    { promise: "FR-99", why: expect.stringMatching(/isn't in docs\/requirements\.md/) },
    { promise: "BR-1", why: expect.stringMatching(/not a promise/) },
    { promise: "IR-1", why: expect.stringMatching(/not a promise/) },
  ]);
});

describe("errors", () => {
  it.each(["deadbeef", "-x", "--output=x"])("an unknown commit: %s", (from) => {
    const r = run(setup().root, ["affected", `--from=${from}`]);
    expect(r).toMatchObject({ code: 1, out: "", err: expect.stringContaining(from) });
  });

  it("a page that doesn't parse", () => {
    const t = setup({ "docs/wiki/bad.md": "x" });
    expect(t.affected()).toMatchObject({ code: 1, out: "", err: expect.stringContaining("docs/wiki/bad.md") });
  });

  it("an item that isn't a number", () => expect(setup().affected("--items", "84,x")).toMatchObject({ code: 1, err: expect.stringContaining('"x"') }));

  it("a malformed denied.json", () =>
    expect(setup({ "docs/wiki/denied.json": "{}" }).affected()).toMatchObject({ code: 1, err: expect.stringContaining("docs/wiki/denied.json") }));

  it.each([[[]], [["--from", "x", "extra"]], [["--from", "x", "--out", "y"]]])("usage for %j", (args) =>
    expect(run("/", ["affected", ...args])).toMatchObject({ code: 2, err: expect.stringMatching(/^usage/) }));
});

describe("denials", () => {
  const fr4 = pageText({ sources: ["{ kind: requirement, id: FR-4 }", "{ kind: file, path: b.txt }"], affirmed: null }).replace("promises: []", "promises: [FR-4]");
  const WHY = expect.stringMatching(/6 Dec 2026.*Too vague/);

  /** After `change`, denies a draft, drops it and commits the record. */
  function denied(slug = "strength", text = thePage(), change: Record<string, string> = { "a.txt": "2" }, ...flags: string[]) {
    const t = setup();
    t.commit("2026-12-02", change);
    const path = `docs/wiki/${slug}.md`;
    const deny = (at: string, reason: string) => {
      t.write(path, text);
      const state = () => ({ result: "found", state: "OPEN", changedOn: null }) as const;
      expect(run(t.root, ["deny", path, "--by", "Dave", "--at", at, "--reason", reason, ...flags], state)).toMatchObject({ code: 0, err: "" });
      t.commit(at, slug === "strength" ? { [path]: thePage() } : { [path]: null });
    };
    deny("2026-12-06", "Too vague");
    return { ...t, deny };
  }

  it("a page is skipped while its sources are as they were", () => {
    const r = denied().affected("--promises", "FR-3").json();
    expect(r.update).toEqual([]);
    expect(r.skipped).toEqual([{ slug: "strength", why: WHY }]);
  });

  it("isn't mentioned when the page wouldn't be proposed anyway", () => {
    expect(denied("strength", thePage(), { "b.txt": "2" }).affected().json()).toMatchObject({ update: [], skipped: [] });
  });

  it.each<[string, Record<string, string | null>]>([
    ["file", { "a.txt": "3" }],
    ["deleted file", { "a.txt": null }],
    ["JSON value", { "c.json": '{"x":9}' }],
    ["requirement", { "docs/requirements.md": requirements("New.") }],
    ["glossary entry", { "docs/glossary.json": glossary("New") }],
    ["recorded external source", { "docs/wiki/strength.md": thePage().replace("fingerprint: abc", "fingerprint: def") }],
  ])("a changed %s proposes it again", (_name, change) => {
    const t = denied();
    t.commit("2026-12-07", change);
    const r = t.affected("--promises", "FR-3").json();
    expect(r.update).toHaveLength(1);
    expect(r.skipped).toEqual([]);
  });

  it("a listed item proposes it again; another doesn't", () => {
    const t = denied();
    expect(t.affected("--items", "84").json().update).toHaveLength(1);
    expect(t.affected("--items", "85").json().skipped).toHaveLength(1);
  });

  it("a change to a source the denied draft didn't have proposes it again", () => {
    const t = denied("strength", thePage(SOURCES.filter((s) => !s.includes("c.json"))));
    t.commit("2026-12-07", { "c.json": '{"x":2}' });
    expect(t.affected().json().update).toHaveLength(1);
  });

  it("a denial older than the page's agreement no longer counts", () => {
    const t = denied();
    const agreement = 'affirmed: { by: D, at: 2026-12-08, commit: e4baa08, wording: "00000000", fingerprints: {} }\n---\n# ';
    t.commit("2026-12-08", { "docs/wiki/strength.md": thePage().replace("---\n# ", agreement) });
    expect(t.affected().json().update).toHaveLength(1);
  });

  it("a denied new page is matched by promise", () => {
    const t = denied("legal", fr4);
    expect(t.affected("--promises", "FR-4").json()).toMatchObject({ create: [], skipped: [{ promise: "FR-4", why: WHY }] });
    t.commit("2026-12-07", { "b.txt": "3" });
    expect(t.affected("--promises", "FR-4").json()).toMatchObject({ create: [{ promise: "FR-4" }], skipped: [] });
  });

  describe("because the product broke its promise", () => {
    it("a page is proposed again once merged work names its promise", () => {
      const t = denied("strength", thePage(), { "a.txt": "2" }, "--product");
      t.commit("2026-12-07", { "fix.txt": "1" });
      expect(t.affected().json()).toMatchObject({ update: [], skipped: [{ slug: "strength", why: WHY }] });
      expect(t.affected("--promises", "FR-4").json().skipped).toEqual([{ slug: "strength", why: WHY }]);
      expect(t.affected("--promises", "FR-3").json()).toMatchObject({ update: [{ slug: "strength" }], skipped: [] });
    });

    it("so is a new page", () => {
      const t = denied("legal", fr4, { "a.txt": "2" }, "--product");
      t.commit("2026-12-07", { "fix.txt": "1" });
      expect(t.affected("--promises", "FR-4").json()).toMatchObject({ create: [{ promise: "FR-4" }], skipped: [] });
    });
  });

  it("the latest denial decides", () => {
    const t = denied("legal", fr4);
    t.commit("2026-12-07", { "b.txt": "3" });
    t.deny("2026-12-07", "Still vague");
    expect(t.affected("--promises", "FR-4").json().skipped).toEqual([{ promise: "FR-4", why: expect.stringContaining("Still vague") }]);
  });
});
