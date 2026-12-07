import { describe, expect, it } from "vitest";
import { checkPage } from "../src/check.ts";
import { wordingSha } from "../src/index.ts";
import { statusOf } from "../src/status.ts";
import { PATH, fakeDeps, page, pageText, stamp } from "./helpers.ts";

const agreed = () => stamp(pageText());
const status = (text: string) => statusOf(page(text), "e4baa08", fakeDeps());
const check = (text: string) => checkPage(page(text), "e4baa08", fakeDeps());

it("is 8 hex characters", () => expect(wordingSha(page(pageText()))).toMatch(/^[0-9a-f]{8}$/));

describe.each([
  ["title", "title: The bot", "title: Our bot"],
  ["promises", "promises: [FR-3]", "promises: [FR-3, FR-4]"],
  ["state", "state: kept", "state: at-risk"],
  ["a claim's text", "{ text: It plays", "{ text: It always plays"],
  ["the body", "Because.", "Because we say so."],
])("%s changed since the agreement", (_name, from, to) => {
  const text = agreed().replace(from, to);

  it("is out of date", () => {
    expect(text).not.toBe(agreed());
    expect(status(text)).toEqual({
      status: "out-of-date",
      changed: [{ key: "wording", changed_on: null }],
      unverified: [],
      freshness: "Out of date: the page's wording changed",
    });
  });

  it("fails the check", () => expect(check(text)).toEqual([`${PATH}: the page's wording changed since it was agreed`]));
});

it("a claim pointed at different evidence is a change of wording", () => {
  const text = agreed().replace("evidence: strength", "evidence: other");
  expect(status(text).changed).toEqual([{ key: "wording", changed_on: null }]);
  expect(check(text)).toContain(`${PATH}: the page's wording changed since it was agreed`);
});

it("is reported along with a changed source", () => {
  const text = stamp(pageText({ affirmed: { fingerprints: { "file:a.txt": "old" } } })).replace("Because.", "So.");
  expect(status(text)).toMatchObject({
    changed: [
      { key: "file:a.txt", changed_on: null },
      { key: "wording", changed_on: null },
    ],
    freshness: "Out of date: a.txt changed; the page's wording changed",
  });
});

describe("not a change of wording", () => {
  const same = (text: string) => {
    expect(text).not.toBe(agreed());
    expect(status(text).status).toBe("current");
    expect(check(text)).toEqual([]);
  };

  it("reordered YAML keys", () =>
    same(
      agreed()
        .replace("title: The bot plays at your strength\npromises: [FR-3]\n", "promises: [FR-3]\ntitle: The bot plays at your strength\n")
        .replace("{ text: It plays at your strength, evidence: strength }", "{ evidence: strength, text: It plays at your strength }"),
    ));

  it("YAML formatting", () => same(agreed().replace("promises: [FR-3]", 'promises:\n  - "FR-3" # the promise')));

  it("Windows line endings", () => same(agreed().replaceAll("\n", "\r\n")));

  it("sources, and the agreement itself", () => {
    const other = pageText({ sources: ["{ kind: issue, number: 9 }"], affirmed: null });
    expect(wordingSha(page(other))).toBe(wordingSha(page(pageText())));
  });
});
