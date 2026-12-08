// Guides (#143): ordinary pages next to the promises, through every command.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { checkPage } from "../src/check.ts";
import { parsePage, type Page } from "../src/page.ts";
import { statusOf } from "../src/status.ts";
import type { Bundle, Deps, IssueResolver } from "../src/types.ts";
import { wordingSha } from "../src/wording.ts";
import { PATH, fakeDeps, guideText, pageText, stamp, tempRepo } from "./helpers.ts";
import { run, shown } from "./run.ts";

const GUIDE = "docs/wiki/how-to-play.md";
const draft = (sources?: string[]) => guideText({ ...(sources ? { sources } : {}), affirmed: null });
const open: IssueResolver = () => ({ result: "found", state: "OPEN", changedOn: null });

function parse(text: string): Page {
  const r = parsePage(GUIDE, text);
  if (!r.ok) throw new Error(r.problems.join("\n"));
  return r.page;
}

/** `text` with one edit, which must change something. */
function edited(text: string, from: string | RegExp, to: string): string {
  const now = text.replace(from, () => to);
  expect(now).not.toBe(text);
  return now;
}

describe("parsing", () => {
  it("reads a guide", () => {
    const p = parse(stamp(guideText()));
    expect(p).toMatchObject({ kind: "guide", slug: "how-to-play", meta: { title: "How to play", topic: "playing", order: 10 } });
    expect(p.headings.map((h) => h.id)).toEqual(["start"]);
    expect(p.meta.affirmed?.by).toBe("Test Owner");
  });

  it("a file without a kind is a promise page", () => expect(parse(pageText()).kind).toBe("promise"));

  it.each(["start", "playing", "help"])("accepts the topic %s", (topic) =>
    expect(parse(guideText().replace("topic: playing", `topic: ${topic}`)).meta).toMatchObject({ topic }));

  it.each([
    ["0", 0],
    ["205", 205],
  ])("accepts order %s", (order, want) => expect(parse(edited(guideText(), "order: 10", `order: ${order}`)).meta).toMatchObject({ order: want }));

  it.each<[string, string | RegExp, string, RegExp]>([
    ["promises", "topic:", "promises: []\ntopic:", /promises/],
    ["state", "topic:", "state: kept\ntopic:", /state/],
    ["claims", "topic:", "claims: []\ntopic:", /claims/],
    ["no title", /title:.*\n/, "", /title/],
    ["no topic", /topic:.*\n/, "", /topic/],
    ["an unknown topic", "topic: playing", "topic: chess", /topic/],
    ["no order", /order:.*\n/, "", /order/],
    ["a blank order", "order: 10", "order:", /order/],
    ["a negative order", "order: 10", "order: -1", /order/],
    ["a fractional order", "order: 10", "order: 1.5", /order/],
    ["an order in words", "order: 10", "order: first", /order/],
    ["no sections field", /sections:\n.*\n.*\n/, "", /sections/],
    ["no sections in it", /sections:\n.*\n.*\n/, "sections: {}\n", /sections.*at least one/],
    ["another kind", "kind: guide\n", "kind: page\n", /kind.*guide/],
    ["kind: promise", "kind: guide\n", "kind: promise\n", /kind.*guide/],
    ["a blank kind", "kind: guide\n", "kind:\n", /kind.*guide/],
    ["no kind, so a promise page's fields are missing", "kind: guide\n", "", /state/],
  ])("reports %s", (_name, from, to, want) => {
    const r = parsePage(GUIDE, edited(guideText(), from, to));
    expect(r.ok ? "" : r.problems.join("\n")).toMatch(want);
    expect(!r.ok && r.problems.every((p) => p.startsWith(`${GUIDE}: `))).toBe(true);
  });

  it.each(["kind: promise", "kind: page", "topic: playing", "order: 1"])("a promise page can't have %s", (extra) =>
    expect(parsePage(PATH, edited(pageText(), "state:", `${extra}\nstate:`)).ok).toBe(false));
});

describe("checks", () => {
  const check = (text: string, deps: Deps = fakeDeps()) => checkPage(parse(stamp(text)), "HEAD", deps);
  /** Exactly one problem, naming the guide and matching `want`. */
  const one = (text: string, want: RegExp) => {
    const found = check(text);
    expect(found).toEqual([expect.stringMatching(want)]);
    expect(found[0]!.startsWith(`${GUIDE}: `)).toBe(true);
  };

  it("passes a good guide", () => expect(check(guideText())).toEqual([]));

  it("a front matter section that isn't in the body", () =>
    one(edited(guideText(), "sections:\n", "sections:\n  extra:\n    sources: [{ kind: file, path: a.txt }]\n"), /section "extra".*no heading in the body/));

  it("a body section that isn't in the front matter", () =>
    one(`${guideText()}\n## Extra\n<!-- section: extra -->\n\nText.\n`, /section "extra".*front matter/));

  it("a body section named like an inherited property", () =>
    one(`${guideText()}\n## Extra\n<!-- section: constructor -->\n\nText.\n`, /section "constructor".*front matter/));

  it("a section twice in the body", () => one(`${guideText()}\n## Again\n<!-- section: start -->\n\nText.\n`, /section "start".*more than once/));

  it("a heading with no marker", () => one(`${guideText()}\n## Extra\n\nText.\n`, /"Extra".*<!-- section/));

  it("a section with no text", () => one(edited(guideText(), "Press New game.\n", ""), /section "start".*no text/));

  it("a section with no source", () => one(guideText({ sources: [], affirmed: { fingerprints: {} } }), /section "start".*no source/));

  it("a source that doesn't exist", () => expect(check(guideText(), fakeDeps({}))).toEqual([expect.stringMatching(/file:a\.txt doesn't exist/)]));

  it("no headline", () => one(edited(guideText(), "# How to play\n\n", ""), /no headline/));

  it("no first paragraph", () => one(edited(guideText(), "Start a game and move.\n", ""), /no first paragraph/));

  it("the rules of every body", () => one(`${guideText()}\nNot agreed yet\n`, /freshness line/));

  it("a headline that isn't the title", () => one(edited(guideText(), "# How to play", "# How to win"), /headline "How to win".*"How to play"/));

  it.each(["#  How  to play.", "# How to play #"])("%s is the title, spacing and a full stop aside", (headline) =>
    expect(check(edited(guideText(), "# How to play", headline))).toEqual([]));

  it("a promise page's headline needn't be its title", () => expect(check(edited(pageText(), "# The bot", "# Kept: the bot"))).toEqual([]));

  it("needs the owner's agreement", () => one(draft(), /not agreed/));

  it("wiki:check counts it as a page", () => {
    const t = tempRepo();
    t.commit("2026-12-01", { "a.txt": "1", [GUIDE]: stamp(guideText()), [PATH]: stamp(pageText()) });
    expect(run(t.root, ["check"])).toMatchObject({ code: 0, out: "docs/wiki: 2 pages checked, no problems." });
  });

  it("the README's example guide lacks only the agreement", () => {
    const readme = readFileSync(resolve(import.meta.dirname, "../../../docs/wiki/README.md"), "utf8");
    const example = [...readme.matchAll(/```md\n([\s\S]*?)\n```/g)].map((m) => m[1]!).find((e) => e.includes("kind: guide\n"));
    const found = checkPage(parse(example ?? ""), "HEAD", fakeDeps({ "config/shop.json": '{"orders":{"phone":"555"}}' }));
    expect(found).toEqual([expect.stringMatching(/not agreed/)]);
  });
});

describe("the wording's fingerprint", () => {
  const sha = (text: string) => wordingSha(parse(text));

  it.each([
    ["the title", "title: How to play", "title: How to win"],
    ["the topic", "topic: playing", "topic: help"],
    ["the body", "Press New game.", "Press Start."],
  ])("changes with %s, which makes the guide out of date", (_name, from, to) => {
    const now = edited(stamp(guideText()), from, to);
    expect(sha(now)).not.toBe(sha(guideText()));
    expect(statusOf(parse(now), "e4baa08", fakeDeps())).toMatchObject({ status: "out-of-date", changed: [{ key: "wording" }] });
  });

  it("doesn't change with the order or the sources", () => {
    const reordered = edited(stamp(guideText()), "order: 10", "order: 99");
    expect(sha(reordered)).toBe(sha(guideText()));
    expect(statusOf(parse(reordered), "e4baa08", fakeDeps()).status).toBe("current");
    expect(sha(draft(["{ kind: file, path: other.txt }"]))).toBe(sha(guideText()));
  });

  // Agreed pages record this. The value was computed before there were guides (at 89b5172): never update it.
  it("of a promise page is what it always was", () => {
    const text = [
      "---",
      "title: The shop opens at nine",
      "promises: [FR-99]",
      "state: kept",
      "claims:",
      "  - { text: It opens at nine, evidence: opening }",
      "sections:",
      "  opening:",
      "    sources: [{ kind: requirement, id: FR-99 }]",
      "---",
      "# The shop opens at nine: kept",
      "",
      "It opens at nine.",
      "",
      "## It opens at nine",
      "<!-- section: opening -->",
      "",
      "The time is set to 09:00.",
      "",
    ].join("\n");
    expect(sha(text)).toBe("a644357b");
  });
});

describe("bundle", () => {
  const bundle = (root: string): Bundle => {
    expect(run(root, ["bundle", "--out", "b.json"])).toMatchObject({ code: 0, err: "" });
    return JSON.parse(readFileSync(join(root, "b.json"), "utf8")) as Bundle;
  };

  it("keeps guides apart from promise pages", () => {
    const t = tempRepo();
    const base = t.commit("2026-12-01", { "a.txt": "1" });
    const blob = t.git(["rev-parse", "HEAD:a.txt"]);
    const text = stamp(guideText({ affirmed: { commit: base, fingerprints: { "file:a.txt": blob } } }));
    const head = t.commit("2026-12-02", { [GUIDE]: text, [PATH]: pageText({ affirmed: null }) });
    const b = bundle(t.root);
    expect(b.schema_version).toBe(1);
    expect(b.pages.map((p) => [p.slug, p.state])).toEqual([["strength", "kept"]]);
    expect(b.topics).toEqual([
      { id: "start", title: "Getting started" },
      { id: "playing", title: "Playing" },
      { id: "help", title: "Help" },
    ]);
    expect(b.guides).toEqual([
      {
        slug: "how-to-play",
        path: GUIDE,
        title: "How to play",
        topic: "playing",
        order: 10,
        status: "current",
        changed: [],
        freshness: `Current as of ${head.slice(0, 7)}, affirmed 6 Dec 2026 by Test Owner`,
        affirmed: { by: "Test Owner", at: "2026-12-06", commit: base, wording: wordingSha(parse(text)), fingerprints: { "file:a.txt": blob } },
        sections: { start: ["file:a.txt"] },
        markdown: text.slice(text.indexOf("# How")),
      },
    ]);
  });

  it("sorts guides by topic, then order as a number, then slug", () => {
    const t = tempRepo();
    const at = (topic: string, order: number) => draft().replace("topic: playing", `topic: ${topic}`).replace("order: 10", `order: ${order}`);
    t.commit("2026-12-01", {
      "a.txt": "1",
      "docs/wiki/a.md": at("help", 1),
      "docs/wiki/b.md": at("playing", 10),
      "docs/wiki/c.md": at("playing", 9),
      // As file names, "d-x.md" comes before "d.md".
      "docs/wiki/d-x.md": at("playing", 10),
      "docs/wiki/d.md": at("playing", 10),
      "docs/wiki/z.md": at("start", 50),
    });
    const b = bundle(t.root);
    expect(b.guides.map((g) => g.slug)).toEqual(["z", "c", "b", "d", "d-x", "a"]);
    expect(b.guides[0]).toMatchObject({ status: "not-agreed", affirmed: null });
    expect(b.pages).toEqual([]);
  });

  it.each([
    ["read", draft().replace("topic: playing", "topic: x")],
    ["verified", guideText({ sources: ["{ kind: issue, number: 9 }"], affirmed: { fingerprints: { "issue:9": "OPEN" } } })],
  ])("stops at a guide that can't be %s", (_name, text) => {
    const t = tempRepo();
    t.commit("2026-12-01", { [GUIDE]: text });
    const r = run(t.root, ["bundle", "--out", "b.json"], () => ({ result: "unavailable", reason: "no gh" }));
    expect(r).toMatchObject({ code: 1, err: expect.stringMatching(/how-to-play\.md[\s\S]*No bundle written/) });
  });
});

describe("affected", () => {
  const web = (fingerprint: string) => `{ kind: external, url: "https://e.com", retrieved: 2026-12-01, fingerprint: ${fingerprint} }`;
  const SOURCES = ["{ kind: requirement, id: FR-3 }", "{ kind: file, path: a.txt }", "{ kind: issue, number: 84 }"];

  function setup(sources = SOURCES) {
    const t = tempRepo();
    const from = t.commit("2026-12-01", { "a.txt": "1", "b.txt": "1", "docs/requirements.md": "| FR-3 | Plays. | BR-1 |", [GUIDE]: draft(sources) });
    const deny = (path: string) => expect(run(t.root, ["deny", path, "--by", "D", "--at", "2026-12-02", "--reason", "No"], open)).toMatchObject({ code: 0, err: "" });
    return { ...t, deny, affected: (...args: string[]) => run(t.root, ["affected", "--from", from, ...args]).json() };
  }
  const update = (why: string) => [{ slug: "how-to-play", path: GUIDE, why: [why] }];

  it("updates a guide when a source changed", () => {
    const t = setup();
    t.commit("2026-12-02", { "a.txt": "2" });
    expect(t.affected()).toMatchObject({ update: update("a.txt changed"), create: [], skipped: [] });
  });

  it("updates a guide when a listed item is a source", () =>
    expect(setup().affected("--items", "84")).toMatchObject({ update: update("issue #84 was closed"), create: [], skipped: [] }));

  it("leaves it alone otherwise", () => {
    const t = setup();
    t.commit("2026-12-02", { "b.txt": "2" });
    expect(t.affected("--items", "85")).toMatchObject({ update: [], create: [], skipped: [] });
  });

  it("a guide that rests on a requirement doesn't stand in for its promise page", () =>
    expect(setup().affected("--promises", "FR-3")).toMatchObject({ update: [], create: [{ promise: "FR-3" }], skipped: [] }));

  it("nor does a denied guide hold it back", () => {
    const t = setup();
    t.deny(GUIDE);
    t.commit("2026-12-02", {});
    expect(t.affected("--promises", "FR-3")).toMatchObject({ create: [{ promise: "FR-3" }], skipped: [] });
  });

  it("a guide's record of a web page doesn't decide whether a denied promise page is proposed", () => {
    const t = setup([web("new")]);
    const path = "docs/wiki/refused.md";
    t.write(path, edited(pageText({ sources: [web("old")], affirmed: null }), "promises: []", "promises: [FR-3]"));
    t.deny(path);
    t.commit("2026-12-02", { [path]: null });
    expect(t.affected("--promises", "FR-3")).toMatchObject({ create: [], skipped: [{ promise: "FR-3" }] });
  });

  it("a denied guide is skipped until a source changes again", () => {
    const t = setup(["{ kind: file, path: a.txt }"]);
    t.commit("2026-12-02", { "a.txt": "2" });
    t.deny(GUIDE);
    t.commit("2026-12-02", {});
    expect(t.affected()).toMatchObject({ update: [], skipped: [{ slug: "how-to-play" }] });
    t.commit("2026-12-03", { "a.txt": "3" });
    expect(t.affected()).toMatchObject({ update: update("a.txt changed"), skipped: [] });
  });
});

describe("preview", () => {
  function preview(before: string | null, after: string) {
    const t = tempRepo();
    const base = t.commit("2026-12-01", { "a.txt": "1", ...(before === null ? {} : { [GUIDE]: before }) });
    t.write(GUIDE, after);
    const r = run(t.root, ["preview", GUIDE, "--base", base, "--out", "p.html"]);
    expect(r).toMatchObject({ code: 0, err: "" });
    const html = readFileSync(join(t.root, "p.html"), "utf8");
    return { result: r.json(), html, facts: /<p class="facts">([\s\S]*?)<\/p>/.exec(html)![1]! };
  }

  it("shows the title and topic", () => {
    const { result, html, facts } = preview(null, draft());
    expect(result).toMatchObject({ slug: "how-to-play", new: true, problems: [], shown: expect.stringMatching(/^[0-9a-f]{16}$/) });
    expect(facts).toBe("Title: How to play<br>\nTopic: Playing");
    expect(html).toContain("<h1>How to play</h1>");
    expect(html).not.toContain('class="layout"');
  });

  it("marks a changed topic", () =>
    expect(preview(draft(), edited(draft(), "topic: playing", "topic: start")).facts).toContain("Topic: <mark>Getting started</mark> (was: Playing)"));

  it("of a promise page that became a guide", () => {
    const { result, html, facts } = preview(pageText({ affirmed: null }), draft());
    expect(result).toMatchObject({ new: false, problems: [] });
    expect(facts).toBe("Title: <mark>How to play</mark> (was: The bot plays at your strength)<br>\nTopic: Playing");
    expect(html).toContain("This was a promise page and is now a guide");
  });

  it("of a guide that became a promise page", () => {
    const { result, html, facts } = preview(draft(), pageText({ affirmed: null }));
    expect(result).toMatchObject({ new: false, problems: [] });
    expect(facts).toBe("Title: <mark>The bot plays at your strength</mark> (was: How to play)<br>\nState: Kept<br>\nPromises: none");
    expect(html).toContain("This was a guide and is now a promise page");
  });
});

describe("the owner's decision", () => {
  function setup() {
    const t = tempRepo();
    const base = t.commit("2026-12-01", { "a.txt": "1" });
    t.write(GUIDE, draft());
    const read = () => readFileSync(join(t.root, GUIDE), "utf8");
    const agree = () => run(t.root, ["agree", GUIDE, "--by", "Dave", "--at", "2026-12-06", "--commit", base, `--shown=${seen}`]);
    const seen = shown(t.root, GUIDE);
    return { ...t, read, agree };
  }

  it("agree", () => {
    const t = setup();
    expect(t.agree()).toMatchObject({ code: 0, err: "" });
    expect(parse(t.read())).toMatchObject({ kind: "guide", meta: { order: 10, affirmed: { by: "Dave", wording: wordingSha(parse(draft())) } } });
    expect(run(t.root, ["check"])).toMatchObject({ code: 0, err: "" });
  });

  it("agree refuses a guide whose topic changed since it was shown", () => {
    const t = setup();
    const now = edited(draft(), "topic: playing", "topic: help");
    t.write(GUIDE, now);
    expect(t.agree()).toMatchObject({ code: 1, err: expect.stringContaining("preview it again") });
    expect(t.read()).toBe(now);
  });

  it("deny", () => {
    const t = setup();
    expect(run(t.root, ["deny", GUIDE, "--by", "Dave", "--at", "2026-12-06", "--reason", "Too long"])).toMatchObject({ code: 0, err: "" });
    const fingerprints = { "file:a.txt": t.git(["rev-parse", "HEAD:a.txt"]) };
    expect(JSON.parse(readFileSync(join(t.root, "docs/wiki/denied.json"), "utf8"))).toEqual({
      denied: [{ slug: "how-to-play", promises: [], by: "Dave", at: "2026-12-06", reason: "Too long", cause: "draft", fingerprints }],
    });
    expect(t.read()).toBe(draft());
  });
});
