// The rules for a page's Markdown: evidence the reader can see, and no heading the checks would miss.
import { describe, expect, it } from "vitest";
import { checkPage } from "../src/check.ts";
import { PATH, fakeDeps, page, pageText } from "./helpers.ts";

const check = (text: string): string[] => checkPage(page(text), "HEAD", fakeDeps());
/** Problems for a good page with `extra` at its end. */
const withExtra = (extra: string) => check(`${pageText()}\n${extra}\n`);
/** Exactly one problem, naming the page and matching `want`. */
const one = (found: string[], want: RegExp) => {
  expect(found).toEqual([expect.stringMatching(want)]);
  expect(found[0]!.startsWith(`${PATH}: `)).toBe(true);
};
const HEADING = "## It plays at your strength\n";
const MARKER = "<!-- section: strength -->";

it("passes a good page with a code fence, an inline triple-backtick span and a ### heading", () => {
  const extra = [
    "### A detail",
    "",
    "```x``` is the setting",
    "",
    "```js",
    "# not a heading",
    "## not a heading",
    "<!-- not a comment -->",
    "Out of date: not a freshness line",
    "Not a heading",
    "---",
    "```",
    "",
    "~~~ text with a ` in it",
    "```",
    "~~~",
    "",
    "---",
    "",
    "<details>",
    "<summary>History</summary>",
    "",
    "| A | B |",
    "|---|---|",
    "| 1 | 2 |",
    "",
    "</details>",
  ];
  expect(withExtra(extra.join("\n"))).toEqual([]);
});

describe("evidence", () => {
  it.each([
    ["ends right after the marker", ""],
    ["is blank", "\n\n  \n"],
    ["has only a smaller heading", "\n### Why\n"],
    ["has only an empty fold", "\n<details>\n</details>\n"],
    ["has only a rule", "\n\n---\n"],
    ["has only a link definition", "\n[a]: https://example.com\n"],
  ])("a section that %s", (_name, rest) => one(check(pageText().replace(/\n\nBecause\.\n$/, rest)), /claim "It plays at your strength".*section "strength".*no text/));

  it("a code block counts as evidence", () => expect(check(pageText().replace("Because.", "```\nBecause\n```"))).toEqual([]));

  it("a heading that isn't the claim", () =>
    one(check(pageText().replace(HEADING, "## Refunds are free\n")), /claim "It plays at your strength".*heading.*"Refunds are free"/));

  it.each(["## It plays  at your strength.\n", "## It plays at your strength ##\n"])("a heading that is the claim, give or take spacing and a full stop: %j", (h) =>
    expect(check(pageText().replace(HEADING, h))).toEqual([]));

  it("two claims sharing a section", () => {
    const claim = "  - { text: It plays at your strength, evidence: strength }\n";
    one(check(pageText().replace(claim, claim + claim)), /"strength".*more than one claim/);
  });

  it("a section inside a comment", () => {
    const found = check(pageText().replace(HEADING, `<!--\n${HEADING}`));
    expect(found).toEqual([expect.stringMatching(/comment/)]);
  });

  it("a section inside a fold", () => one(check(pageText().replace(HEADING, `<details>\n\n${HEADING}`)), /"It plays at your strength".*folded/));
});

describe("comments", () => {
  it.each(["<!-- a note -->", "Text <!-- a note -->", "<!--", "  <!-- section: strength -->", MARKER])("%s", (line) => one(withExtra(line), /comment/));

  it("a second marker under the heading", () => one(check(pageText().replace(MARKER, `${MARKER}\n${MARKER}`)), /comment/));
});

describe("headings", () => {
  it.each([
    [" ## Unbacked"],
    ["  ## Unbacked"],
    ["   ## Unbacked"],
    ["  # Unbacked"],
    ["> ## Unbacked"],
    ["- ## Unbacked"],
    ["1. # Unbacked"],
    ["- a list\n\n    ## Unbacked"],
  ])("indented or nested: %j", (text) => one(withExtra(text), /start of (its|the) line/));

  it.each([["Unbacked\n---"], ["Unbacked\n==="], ["Unbacked\n-"], ["Two\nlines\n  ----  "], ["> Unbacked\n> ---"]])("underlined: %j", (text) =>
    one(withExtra(text), /underlined/));

  it("a second headline", () => one(withExtra("# Another"), /more than one headline/));

  it.each(["##", "## ", "## ##"])("empty: %j", (text) => one(withExtra(text), /empty/));

  it("after a bare carriage return, which also ends a line in Markdown", () => one(withExtra("text\r## Unbacked"), /"Unbacked"/));

  it.each([["## Unbacked"], ["##\tUnbacked"]])("after a line that only looks like a fence: %j", (h) =>
    one(withExtra(`\`\`\`x\`\`\` is the setting\n\n${h}`), /"Unbacked".*<!-- section/));
});

describe("fences", () => {
  it.each(["```\ncode", "~~~\ncode\n```", "````\ncode\n```", "```\ncode\n``` js"])("unclosed: %j", (text) => one(withExtra(text), /code fence.*never closed/));

  it.each(["  ```", "> ```", "- ```", "    ~~~"])("indented or nested: %j", (text) => one(withExtra(text), /code fence.*start of the line/));
});

describe("HTML", () => {
  it.each(["<pre>", "<div hidden>", "  <script>", "</div>", "<?x", "<details hidden>"])("a line starting with %s", (text) => one(withExtra(text), /HTML/));

  it("a fold with no blank line after its tag (what follows isn't read as Markdown)", () => one(withExtra("<details>\n```\n```"), /blank line/));

  it("a link at the start of a line is fine", () => expect(withExtra("<https://example.com> says so")).toEqual([]));
});

it.each(["Current as of e4baa08", "Out of date: FR-3 changed", "Not agreed yet", "  Not agreed yet", "**Current as of e4baa08**", "> Out of date: x"])(
  "a written freshness line: %s",
  (line) => one(withExtra(line), /freshness/),
);

describe("promises", () => {
  const REQUIREMENTS = { "a.txt": "a", "docs/requirements.md": "| FR-3 | x | BR-1 |" };
  const promising = (id: string, sourceId: string | null) => {
    const sources = sourceId ? [`{ kind: requirement, id: ${sourceId} }`] : ["{ kind: file, path: a.txt }"];
    const key = sourceId ? `requirement:${sourceId}` : "file:a.txt";
    const text = pageText({ sources, affirmed: { fingerprints: { [key]: "x" } } }).replace("promises: []", `promises: [${id}]`);
    return checkPage(page(text), "HEAD", fakeDeps(REQUIREMENTS));
  };

  it("one that is also a source", () => expect(promising("FR-3", "FR-3")).toEqual([]));
  it("one that isn't a source in any section", () => one(promising("FR-3", null), /promise FR-3.*source/));
  it("one that isn't a requirement", () => expect(promising("FR-99", "FR-99")).toContainEqual(expect.stringMatching(/promise FR-99.*docs\/requirements\.md/)));
});
