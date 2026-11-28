import { describe, expect, it } from "vitest";
import { checkIssues, parseImplements } from "../check-implements.ts";

const known = new Set(["FR-1", "FR-3", "NFR-3", "NFR-14"]);
const body = (...lines: string[]) => ["## What you'll be able to see or do", "", ...lines, "", "## Done when", "- FR-1 works"].join("\n");

describe("parseImplements (#112)", () => {
  it("reads the IDs on the line, and only those", () => {
    expect(parseImplements(body("Implements: FR-3, NFR-3"), known)).toEqual({ ok: true, ids: ["FR-3", "NFR-3"] });
  });

  it("accepts `none` as no requirements", () => {
    expect(parseImplements(body("Implements: none"), known)).toEqual({ ok: true, ids: [] });
  });

  it("tolerates CRLF line endings and trailing spaces (bodies edited on github.com)", () => {
    expect(parseImplements("intro\r\nImplements: FR-1  \r\nmore", known)).toEqual({ ok: true, ids: ["FR-1"] });
  });

  it.each([
    ["no line", body(), /no `Implements:` line/],
    ["null body", null, /no `Implements:` line/],
    ["two lines", body("Implements: FR-1", "Implements: none"), /2 `Implements:` lines/],
    ["empty value", body("Implements:"), /empty/],
    ["not an ID", body("Implements: FR-1, the picker"), /not an FR or NFR ID: "the picker"/],
    ["BR and IR don't count", body("Implements: BR-1, IR-2"), /not an FR or NFR ID/],
    ["unknown ID", body("Implements: FR-99"), /not in docs\/requirements.md: FR-99/],
    ["duplicate", body("Implements: FR-1, FR-1"), /listed twice: FR-1/],
    ["mixed with none", body("Implements: none, FR-1"), /not an FR or NFR ID: "none"/],
  ])("rejects %s", (_name, text, problem) => {
    const r = parseImplements(text, known);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problem).toMatch(problem);
  });

  it("ignores the word inside a sentence or a list item", () => {
    expect(parseImplements(body("- Implements: FR-1", "It Implements: FR-3"), known).ok).toBe(false);
  });
});

describe("checkIssues (#112)", () => {
  it("lists each bad issue once, by number", () => {
    const problems = checkIssues(
      [
        { number: 9, body: body() },
        { number: 2, body: body("Implements: none") },
        { number: 5, body: body("Implements: FR-99") },
      ],
      known,
    );
    expect(problems).toEqual(["#5: not in docs/requirements.md: FR-99", "#9: no `Implements:` line"]);
  });
});
