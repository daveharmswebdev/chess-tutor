import { describe, expect, it } from "vitest";
import { parsePage } from "../src/page.ts";
import { PATH, page, pageText } from "./helpers.ts";

const problems = (text: string): string => {
  const r = parsePage(PATH, text);
  expect(r.ok).toBe(false);
  return r.ok ? "" : r.problems.join("\n");
};

describe("parsePage", () => {
  it("reads the front matter and leaves it out of the body", () => {
    const p = page(pageText().replace("promises: []", "promises: [FR-3]"));
    expect(p.slug).toBe("strength");
    expect(p.meta.promises).toEqual(["FR-3"]);
    expect(p.meta.affirmed?.at).toBe("2026-12-06");
    expect(p.body.startsWith("# The bot plays")).toBe(true);
    expect(p.headings.map((h) => h.id)).toEqual(["strength"]);
  });

  it("keeps all-digit and exponent-shaped shas as text (YAML would read them as numbers)", () => {
    const fingerprints = { "file:a.txt": "12345e67", "file:b": "01234567" };
    const p = page(pageText({ affirmed: { commit: "1234567", fingerprints } }));
    expect(p.meta.affirmed?.commit).toBe("1234567");
    expect(p.meta.affirmed?.fingerprints).toEqual(fingerprints);
  });

  it("reads issue numbers as numbers", () => {
    const p = page(pageText({ sources: ["{ kind: issue, number: 44 }"] }));
    expect(p.meta.sections.strength?.sources).toEqual([{ kind: "issue", number: 44 }]);
  });

  it("accepts Windows line endings", () => {
    expect(page(pageText().replaceAll("\n", "\r\n")).headings.map((h) => h.id)).toEqual(["strength"]);
  });

  it("ignores headings inside code fences", () => {
    expect(page(pageText() + "\n```md\n## Not a section\n```\n").headings.map((h) => h.id)).toEqual(["strength"]);
  });

  it.each([
    ["no front matter", "# Hello\n", /front matter/],
    ["broken YAML", "---\ntitle: [\n---\n# x\n", /front matter/],
    ["a missing field", pageText().replace(/^title:.*\n/m, ""), /title/],
    ["an unknown state", pageText().replace("state: kept", "state: great"), /state/],
    ["a misspelt field", pageText().replace("affirmed:", "afirmed:"), /afirmed/],
    ["no claims", pageText().replace(/claims:\n.*\n/, "claims: []\n"), /claims/],
    ["an unknown source kind", pageText({ sources: ["{ kind: rumour }"] }), /sections\.strength\.sources\.0/],
    ["a path out of the repository", pageText({ sources: ["{ kind: file, path: ../secret }"] }), /path/],
    ["an absolute path", pageText({ sources: ["{ kind: file, path: /etc/passwd }"] }), /path/],
    ["a commit that is a git option", pageText({ affirmed: { commit: "--output=x", fingerprints: {} } }), /affirmed\.commit/],
    ["an agreement without the wording", pageText().replace(/ {2}wording:.*\n/, ""), /affirmed\.wording/],
    ["an agreement whose wording isn't a fingerprint", pageText().replace(/wording:.*/, "wording: yes"), /affirmed\.wording/],
    ["an impossible date", pageText().replace("at: 2026-12-06", "at: 2026-13-45"), /affirmed\.at/],
    ["an issue number that isn't one", pageText({ sources: ["{ kind: issue, number: --web }"] }), /number/],
  ])("reports %s, naming the page", (_name, text, want) => {
    const all = problems(text);
    expect(all).toMatch(want);
    expect(all.startsWith(`${PATH}: `)).toBe(true);
  });
});
