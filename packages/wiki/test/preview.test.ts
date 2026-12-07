import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { IssueResolver } from "../src/types.ts";
import { wordingSha } from "../src/wording.ts";
import { PATH, noIssues, page, pageText, stamp, tempRepo } from "./helpers.ts";
import { run } from "./run.ts";

const REPO = "https://github.com/o/r";
const files = (n: number) => ({
  "docs/requirements.md": `| FR-3 | Plays at strength ${n}. | BR-1 |`,
  "docs/glossary.json": "{}",
  "c.json": `{"x":"value ${n}"}`,
  "a.txt": `${n}`,
  "same.txt": "same",
});
const SAME = ["{ kind: file, path: same.txt }"];

/** A page agreed on 1 Dec in a repository whose sources then changed, with `edit` applied as its draft. */
function setup(sources: string[], edit: (text: string) => string = (t) => t, issues: IssueResolver = noIssues) {
  const t = tempRepo();
  const read = () => readFileSync(join(t.root, PATH), "utf8");
  const one = t.commit("2026-12-01", files(1));
  const text = pageText({ sources, affirmed: null });
  t.write(PATH, text);
  const r = run(t.root, ["agree", PATH, "--by", "D", "--at", "2026-12-01", "--commit", one, "--wording", wordingSha(page(text))], () => ({
    result: "found",
    state: "OPEN",
    changedOn: null,
  }));
  if (r.code) throw new Error(r.err);
  const base = t.commit("2026-12-02", files(2));
  t.write(PATH, edit(read()));
  const preview = (...extra: string[]) => {
    const r = run(t.root, ["preview", PATH, "--base", base, "--out", "p.html", ...extra], issues);
    const out = join(t.root, "p.html");
    return { ...r, html: existsSync(out) ? readFileSync(out, "utf8") : "" };
  };
  return { ...t, read, base, preview };
}

/** The preview of a page whose section said `before` and now says `after`. */
function changed(before: string, after: string): string {
  const t = tempRepo();
  const saying = (s: string) => stamp(pageText()).replace("Because.", () => s);
  const base = t.commit("2026-12-01", { "a.txt": "1", [PATH]: saying(before) });
  t.write(PATH, saying(after));
  expect(run(t.root, ["preview", PATH, "--base", base, "--out", "p.html"])).toMatchObject({ code: 0, err: "" });
  return readFileSync(join(t.root, "p.html"), "utf8");
}

const marks = (html: string) => [...html.matchAll(/<mark>([\s\S]*?)<\/mark>/g)].map((m) => m[1]);
const removed = (html: string) => [...html.matchAll(/<li><del>([\s\S]*?)<\/del><\/li>/g)].map((m) => m[1]);

describe("the page", () => {
  it("is one self-contained file, and what agreeing needs is printed", () => {
    const t = setup(SAME);
    const r = t.preview("--repo", REPO);
    expect(r).toMatchObject({ code: 0, err: "" });
    expect(r.json()).toEqual({ slug: "strength", wording: wordingSha(page(t.read())), new: false, problems: [] });
    expect(r.html).toMatch(/^<!doctype html>/i);
    expect(r.html).toContain('name="viewport"');
    expect(r.html).toContain("prefers-color-scheme: dark");
    expect(r.html).toContain("<h1>The bot plays at your strength</h1>");
    expect(r.html).toContain("Proposed: not agreed yet");
    expect(r.html).not.toMatch(/Current as of|New page|<script|<img|<link|@import|url\(|section: strength/);
    expect([...marks(r.html), ...removed(r.html)]).toEqual([]);
  });

  it("a new page says so and isn't marked", () => {
    const t = tempRepo();
    const base = t.commit("2026-12-01", { "a.txt": "1" });
    t.write(PATH, pageText({ affirmed: null }));
    expect(run(t.root, ["preview", PATH, "--base", base, "--out", "p.html"]).json()).toMatchObject({ new: true, problems: [] });
    const html = readFileSync(join(t.root, "p.html"), "utf8");
    expect(html).toContain("New page");
    expect(marks(html)).toEqual([]);
  });

  it("reports problems, though not the agreement ones", () => {
    const t = tempRepo();
    const base = t.commit("2026-12-01", { "b.txt": "1" });
    t.write(PATH, pageText({ affirmed: null }));
    const r = run(t.root, ["preview", PATH, "--base", base, "--out", "p.html"]);
    expect(r.code).toBe(0);
    expect(r.json().problems).toEqual([expect.stringMatching(/file:a\.txt doesn't exist/)]);
  });

  it("marks a changed title and state, which are agreed to as well", () => {
    const html = setup(SAME, (t) => t.replace("state: kept", "state: at-risk").replace("title: The bot", "title: Our bot")).preview().html;
    expect(marks(html)).toEqual(["Our bot plays at your strength", "At risk"]);
  });
});

describe("changes", () => {
  it("an added sentence", () => {
    const html = changed("One. Two.", "One. New! Two.");
    expect(marks(html)).toEqual(["New!"]);
    expect(removed(html)).toEqual([]);
  });

  it("a changed sentence", () => {
    const html = changed("One. Two is here. Three.", "One. Two is gone. Three.");
    expect(marks(html)).toEqual(["Two is gone."]);
    expect(removed(html)).toEqual(["Two is here."]);
  });

  it("a removed sentence, listed in the section it came from", () => {
    const html = changed("One. Two.", "One.");
    expect(marks(html)).toEqual([]);
    expect(removed(html)).toEqual(["Two."]);
    const section = html.slice(html.indexOf("<h2>It plays"));
    expect(section.slice(0, section.indexOf("</section>"))).toContain("<del>Two.</del>");
  });

  it("nothing for a change of layout alone", () => {
    const html = changed("One. Two.\n\n- a\n- b", "One.\nTwo.\n\n* a\n* b");
    expect([...marks(html), ...removed(html)]).toEqual([]);
  });

  it("formatting stays whole", () => {
    expect(marks(changed("**Bold.** Old **x** `y`.", "**Bold.** New **x** `y`."))).toEqual(["New <strong>x</strong> <code>y</code>."]);
    expect(marks(changed("A **b. c** d.", "A **b. X** d."))).toEqual(["A <strong>b. X</strong> d."]);
  });

  it("a link's target", () => {
    expect(marks(changed("See [it][a].\n\n[a]: https://a.com", "See [it][a].\n\n[a]: https://b.com"))).toEqual([expect.stringContaining("https://b.com")]);
  });

  it("lists, tables and code", () => {
    expect(marks(changed("- a\n- b", "- a\n- c"))).toEqual(["c"]);
    expect(marks(changed("- [ ] a", "- [x] a"))).toHaveLength(1);
    const table = (x: string) => `| A | B |\n|---|---|\n| 1 | 2 |\n| 3 | ${x} |`;
    const html = changed(table("4"), table("5"));
    expect(marks(html)).toEqual(["3", "5"]);
    expect(removed(html)).toEqual(["3 | 4"]);
    expect(marks(changed("```\nx < 1\n```", "```\nx < 2\n```"))).toEqual(["x &lt; 2"]);
  });

  it("opens a fold that holds a change, and leaves others folded", () => {
    const fold = (s: string, x: string) => `<details>\n<summary>${s}</summary>\n\n${x}\n\n</details>`;
    const html = changed(fold("History", "Old."), fold("Past", "New."));
    expect(marks(html)).toEqual(["Past", "New."]);
    expect(html).toContain("<details open>");
    const same = changed(fold("H", "x"), fold("H", "x"));
    expect(same).toContain("<details>");
    expect(same).toContain("<summary>H</summary>");
  });

  it("a fold left open can't hide the sources", () => {
    expect(changed("x", "<details>\n\nx")).toMatch(/<\/div>\s*<div class="removed">[\s\S]*?<\/div>\s*<aside>|<\/div>\s*<aside>/);
  });

  it("a removed section goes under Removed", () => {
    const t = tempRepo();
    const base = t.commit("2026-12-01", { "a.txt": "1", [PATH]: `${pageText()}\n## Gone\n<!-- section: gone -->\n\nOld stuff.\n` });
    t.write(PATH, pageText());
    run(t.root, ["preview", PATH, "--base", base, "--out", "p.html"]);
    const html = readFileSync(join(t.root, "p.html"), "utf8");
    expect(html.slice(html.indexOf("<h2>Removed</h2>"))).toMatch(/^<h2>Removed<\/h2>[\s\S]*Gone[\s\S]*Old stuff\./);
  });
});

describe("sources", () => {
  const item = (html: string, label: string) =>
    [...html.matchAll(/<li class="source">[\s\S]*?<\/li>/g)].map((m) => m[0]).find((s) => s.includes(label)) ?? "";

  it("unchanged, changed and new, with links", () => {
    const html = setup(
      [...SAME, "{ kind: file, path: a.txt }", "{ kind: file, path: c.json, pointer: x }", "{ kind: requirement, id: FR-3 }"],
      (t) => t.replace("sources: [", "sources: [{ kind: file, path: docs/glossary.json }, "),
    ).preview("--repo", `${REPO}/`).html;
    expect(item(html, "same.txt")).toMatch(/>unchanged</);
    expect(item(html, "a.txt")).toMatch(/>changed</);
    expect(item(html, "docs/glossary.json")).toMatch(/>new</);
    expect(item(html, "c.json")).toMatch(/>changed<[\s\S]*value 1[\s\S]*value 2/);
    expect(item(html, "FR-3")).toMatch(/>changed<[\s\S]*strength 1\.[\s\S]*strength 2\./);
    expect(item(html, "a.txt")).toMatch(new RegExp(`href="${REPO}/blob/[0-9a-f]{40}/a\\.txt"`));
    expect(item(html, "FR-3")).toMatch(/\/docs\/requirements\.md"/);
  });

  it("long text is only called changed", () => {
    const t = setup(["{ kind: file, path: c.json, pointer: x }"]);
    t.commit("2026-12-03", { "c.json": JSON.stringify({ x: "long ".repeat(500) }) });
    const { html } = t.preview();
    expect(item(html, "c.json")).toMatch(/>changed</);
    expect(html).not.toContain("value 1");
  });

  it("issues, PRs and web pages", () => {
    const sources = ["{ kind: issue, number: 9 }", "{ kind: pr, number: 8 }", '{ kind: external, url: "https://e.com/x", retrieved: 2026-12-01, fingerprint: abc }'];
    const t = setup(sources, (x) => x, (kind) => (kind === "pr" ? { result: "unavailable", reason: "no gh" } : { result: "found", state: "CLOSED", changedOn: null }));
    const { html } = t.preview("--repo", REPO);
    expect(item(html, "ssue #9")).toMatch(new RegExp(`href="${REPO}/issues/9"[\\s\\S]*>changed<`));
    expect(item(html, "PR #8")).toMatch(new RegExp(`href="${REPO}/pull/8"[\\s\\S]*couldn&#39;t be checked`));
    expect(item(html, "e.com")).toMatch(/href="https:\/\/e\.com\/x"[\s\S]*>unchanged</);
    const bare = t.preview().html;
    expect(item(bare, "ssue #9")).not.toContain("href");
    expect(item(bare, "e.com")).toContain("href");
  });

  it("no longer there, and no longer used", () => {
    const t = setup(["{ kind: file, path: a.txt }", ...SAME], (x) => x.replace("sources: [{ kind: file, path: a.txt }, ", "sources: ["));
    t.git(["rm", "-q", "same.txt"]);
    t.commit("2026-12-03", {});
    const { html } = t.preview();
    expect(item(html, "same.txt")).toMatch(/>changed<[\s\S]*doesn&#39;t exist/);
    expect(html).toMatch(/No longer a source[\s\S]*a\.txt/);
  });
});

describe("hostile input comes out inert", () => {
  const inert = (html: string) => {
    const tags = html.match(/<[a-z][^>]*>/gi) ?? [];
    for (const tag of tags) {
      expect(tag).toMatch(/^<(?:html|head|meta|title|style|body|main|header|section|aside|footer|div|p|h[1-6]|ul|ol|li|a|mark|del|strong|em|code|pre|span|br|hr|table|thead|tbody|tr|th|td|blockquote|details|summary|input)[ >]/);
      expect(tag).not.toMatch(/\son\w+\s*=/i);
      const href = /^<a .*?href="([^"]*)"/.exec(tag)?.[1];
      if (href !== undefined) expect(href).toMatch(/^(?:https:\/\/|[#.\w](?![^/]*:))/);
      if (href !== undefined) expect(href).not.toMatch(/script|evil/i);
    }
  };

  it.each([
    "<script>alert(1)</script>",
    "Text <script>alert('<img src=x onerror=alert(1)>')</script> more",
    "<pre><img src=x onerror=alert(1)></pre>",
    "Text <code><img src=x onerror=alert(1)></code>",
    "<details ontoggle=alert(1) open>\n\nx\n\n</details>",
    "<DETAILS><svg onload=alert(1)>",
    "[x](javascript:alert(1)) [x](JaVaScRiPt:alert(1)) [x](<java\tscript:alert(1)>) [x](javascript&colon;alert(1)) [x](&#106;avascript:alert(1))",
    "[x][a]\n\n[a]: data:text/html,hi",
    "<javascript:alert(1)> [x](//evil.com) [x](/\\evil.com) [x](vbscript:x)",
    '[x](https://e.com/"onclick="alert(1))',
    '[x](https://e.com "t\\" onclick=alert(1)")',
    "![<img src=x onerror=alert(1)>](https://e.com/x.png)",
    '```"><script>alert(1)</script>\n<script>\n```',
    "`<script>`",
    "| <script>x</script> |\n|---|\n| <img src=x> |",
    "<!-- <img src=x> -->",
    "- [x] <iframe src=x>",
  ])("%s", (text) => {
    inert(changed("Because.", text));
    inert(changed(text, "Because."));
    inert(changed(`${text}\n\nOther.`, text));
  });

  it("shows raw HTML as text", () => expect(changed("x", "Hi <script>a</script>")).toContain("&lt;script&gt;a&lt;/script&gt;"));

  it("keeps good links", () => {
    const html = changed("x", "[a](https://e.com/?a=1&b=2) [b](../adr/x.md) [c](#top)");
    for (const href of ["https://e.com/?a=1&amp;b=2", "../adr/x.md", "#top"]) expect(html).toContain(`href="${href}"`);
  });

  it("in a title, a claim, a heading and a source label", () => {
    const evil = `<img src=x onerror=alert(1)>"'&`;
    const q = JSON.stringify(evil);
    const t = tempRepo();
    const base = t.commit("2026-12-01", { "b.txt": "1" });
    const sources = [`{ kind: file, path: ${q} }`, `{ kind: glossary, id: ${q} }`, `{ kind: external, url: "javascript:alert(1)//<b>", retrieved: 2026-12-01, fingerprint: ${q} }`];
    const text = pageText({ affirmed: null, sources })
      .replace(/title: .*/, () => `title: ${q}`)
      .replace(/text: [^,]*/, () => `text: ${q}`)
      .replace("\n# The bot", () => `\n# ${evil} The bot`)
      .replace("## It plays", () => `## ${evil} It plays`);
    t.write(PATH, text);
    expect(run(t.root, ["preview", PATH, "--base", base, "--out", "p.html", "--repo", REPO])).toMatchObject({ code: 0, err: "" });
    const html = readFileSync(join(t.root, "p.html"), "utf8");
    inert(html);
    expect(html.match(/&lt;img src=x onerror=alert\(1\)&gt;/g)!.length).toBeGreaterThanOrEqual(5);
  });

  it("in a source's old and new text", () => {
    const t = setup(["{ kind: requirement, id: FR-3 }"]);
    t.commit("2026-12-03", { "docs/requirements.md": "| FR-3 | <script>alert(1)</script> | BR-1 |" });
    const { html } = t.preview();
    inert(html);
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("errors write nothing", () => {
  it.each<[string, string[], number]>([
    ["an unknown base", ["preview", PATH, "--base", "deadbeef", "--out", "p.html"], 1],
    ["a repo that isn't https", ["preview", PATH, "--base", "HEAD", "--out", "p.html", "--repo", "javascript:x"], 1],
    ["no base", ["preview", PATH, "--out", "p.html"], 2],
    ["no out", ["preview", PATH, "--base", "HEAD"], 2],
    ["nowhere to write", ["preview", PATH, "--base", "HEAD", "--out", "no/p.html"], 1],
    ["a page elsewhere", ["preview", "../x.md", "--base", "HEAD", "--out", "p.html"], 1],
  ])("%s", (_name, args, code) => {
    const t = setup(SAME);
    const r = run(t.root, args);
    expect(r).toMatchObject({ code, out: "" });
    expect(r.err).not.toBe("");
    expect(existsSync(join(t.root, "p.html"))).toBe(false);
  });

  it("a draft that doesn't parse", () => expect(setup(SAME, () => "x").preview()).toMatchObject({ code: 1, err: expect.stringContaining(PATH), html: "" }));
});
