import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { gitRepo } from "../src/git.ts";
import type { Source } from "../src/page.ts";
import { fingerprintSource, requirementText, textSha } from "../src/sources.ts";
import { fakeDeps } from "./helpers.ts";

const REQ = [
  "| ID | Requirement | Source |",
  "| BR-1 | Handle   deviations. |",
  "| FR-3 | Plays at | your strength. | BR-1 |",
  "| NFR-1 **Fast** | Replies quickly. | BR-1 |",
  "| IR-1 | Node. | NFR-13 |",
  // The traceability table's rows start with a BR id too, but aren't the requirement.
  "| BR-1 Handle deviations | FR-3 | NFR-1 | IR-1 |",
  "| BR-2 Only traced | FR-3 | NFR-1 | IR-1 |",
].join("\n");

describe("requirementText", () => {
  it.each([
    ["BR-1", "Handle deviations."],
    ["FR-3", "Plays at | your strength."],
    ["NFR-1", "Replies quickly."],
    ["IR-1", "Node."],
    ["BR-2", null],
    ["FR-33", null],
  ])("%s", (id, text) => expect(requirementText(REQ, id)).toBe(text));
});

describe("fingerprintSource", () => {
  it("FR-3 at HEAD matches the glossary's text_sha at HEAD", () => {
    const repo = gitRepo(resolve(import.meta.dirname, "../../.."));
    const glossary = JSON.parse(repo.readFile("HEAD", "docs/glossary.json")!) as {
      requirements: { id: string; text_sha: string }[];
    };
    const want = glossary.requirements.find((r) => r.id === "FR-3")!.text_sha;
    expect(fingerprintSource({ kind: "requirement", id: "FR-3" }, "HEAD", { ...fakeDeps(), repo })).toEqual({
      result: "found",
      fingerprint: want,
      changedOn: null,
    });
  });

  it("hashes the value of a glossary entry or JSON pointer, ignoring layout", () => {
    const fp = (files: Record<string, string>, s: Source) => fingerprintSource(s, "c", fakeDeps(files));
    const found = (json: string) => ({ result: "found", fingerprint: textSha(json), changedOn: null });
    const glossary = '{"requirements":[{ "id":"FR-3", "label":"x" }],"events":[{"code":"deploy.live"}]}';
    expect(fp({ "docs/glossary.json": glossary }, { kind: "glossary", id: "FR-3" })).toEqual(found('{"id":"FR-3","label":"x"}'));
    expect(fp({ "docs/glossary.json": glossary }, { kind: "glossary", id: "deploy.live" })).toEqual(found('{"code":"deploy.live"}'));
    expect(fp({ "a.json": '{"b":{"c":  [1]}}' }, { kind: "file", path: "a.json", pointer: "b.c" })).toEqual(found("[1]"));
  });

  it("sees a change of whitespace inside a value", () => {
    const fp = (v: string) => fingerprintSource({ kind: "file", path: "a.json", pointer: "v" }, "c", fakeDeps({ "a.json": JSON.stringify({ v }) }));
    expect(fp("a  b")).not.toEqual(fp("a b"));
  });

  it("doesn't find inherited properties through a pointer", () => {
    const s: Source = { kind: "file", path: "a.json", pointer: "constructor" };
    expect(fingerprintSource(s, "c", fakeDeps({ "a.json": "{}" })).result).toBe("missing");
  });
});
