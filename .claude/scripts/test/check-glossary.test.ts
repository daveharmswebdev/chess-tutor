import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { checkGlossary, requirementIds, requirementTexts, stampGlossary, textSha } from "../check-glossary.ts";

const md = `
| ID | Requirement | Source |
|---|---|---|
| FR-1 | Play a game. | BR-1 |
| FR-2 | Opening book. | BR-1 |
| NFR-1 **Responsiveness** | Fast. | BR-1 |
| IR-1 | Node. | NFR-13 |
| BR-6 Client transparency | FR-26–31 | NFR-15, 16 | IR-10 |
`;

// Fingerprints of the fixture rows' requirement text (column 2), as stamped after a review.
const sha = (id: string) => textSha(requirementTexts(md).get(id)!);

const ok = () => ({
  requirements: [
    { id: "FR-1", group: "Playing games", label: "Start a game", text_sha: sha("FR-1") },
    { id: "FR-2", group: "Playing games", label: "Human-like openings", text_sha: sha("FR-2") },
    { id: "NFR-1", excluded: "Internal.", text_sha: sha("NFR-1") },
  ] as Record<string, string>[],
  events: [{ code: "tutor.reply", label: "The tutor answered" }],
});

const run = (glossary: unknown, eventCodes: unknown = ["tutor.reply"]) =>
  checkGlossary({ requirementsMd: md, glossary, eventCodes });

describe("check-glossary (NFR-18)", () => {
  it("reads FR and NFR rows only, not IRs or the traceability matrix", () => {
    expect(requirementIds(md)).toEqual(["FR-1", "FR-2", "NFR-1"]);
  });

  it("passes when every requirement and event code is covered", () => {
    expect(run(ok())).toEqual([]);
  });

  it("names a missing requirement", () => {
    const g = ok();
    g.requirements = g.requirements.filter((e) => e.id !== "FR-2");
    expect(run(g)).toEqual(["FR-2: missing, add a label and group or an `excluded` reason"]);
  });

  it("names a stale requirement", () => {
    const g = ok();
    g.requirements.push({ id: "FR-99", group: "X", label: "Gone", text_sha: "00000000" });
    expect(run(g)).toEqual(["FR-99: stale entry, no such FR or NFR in docs/requirements.md"]);
  });

  it("names a duplicate requirement", () => {
    const g = ok();
    g.requirements.push({ id: "FR-1", group: "X", label: "Again", text_sha: sha("FR-1") });
    expect(run(g)).toEqual(["FR-1: duplicate entry"]);
  });

  it("rejects an entry with neither wording nor a reason, or with both", () => {
    const g = ok();
    g.requirements[0] = { id: "FR-1", group: "Playing games", text_sha: sha("FR-1") };
    g.requirements[2] = { id: "NFR-1", excluded: "Internal.", label: "Fast", text_sha: sha("NFR-1") };
    expect(run(g)).toEqual([
      "FR-1: needs a `label` and a `group`, or an `excluded` reason",
      "NFR-1: has both wording and `excluded`; pick one",
    ]);
  });

  it("rejects an empty exclusion reason", () => {
    const g = ok();
    g.requirements[2] = { id: "NFR-1", excluded: " ", text_sha: sha("NFR-1") };
    expect(run(g)).toEqual(["NFR-1: `excluded` needs a reason"]);
  });

  it("names missing, stale and duplicate event codes", () => {
    expect(run(ok(), ["tutor.reply", "explorer.down"])).toEqual(["event explorer.down: missing, add a `label`"]);
    expect(run(ok(), [])).toEqual(["event tutor.reply: stale entry, not in config/ops-events.json"]);
    const g = ok();
    g.events.push({ code: "tutor.reply", label: "Again" });
    expect(run(g)).toEqual(["event tutor.reply: duplicate entry"]);
  });

  it("fails on a missing events section or a malformed code list", () => {
    const { events: _, ...noEvents } = ok();
    expect(run(noEvents)).toEqual(["docs/glossary.json has no `events` array"]);
    expect(run(ok(), "tutor.reply")).toEqual(["config/ops-events.json `codes` must be an array of non-empty strings"]);
  });

  describe("text fingerprints (#110)", () => {
    it("takes the requirement text from column 2, whitespace collapsed, without the ID or source cells", () => {
      expect(requirementTexts(md).get("FR-1")).toBe("Play a game.");
      expect(requirementTexts(md).get("NFR-1")).toBe("Fast.");
      const spaced = md.replace("| Play a game. |", "|  Play   a game.  |");
      expect(textSha(requirementTexts(spaced).get("FR-1")!)).toBe(sha("FR-1"));
    });

    it("is 8 lowercase hex characters", () => {
      expect(sha("FR-1")).toMatch(/^[0-9a-f]{8}$/);
      expect(sha("FR-1")).not.toBe(sha("FR-2"));
    });

    it("ignores a change to the source column only", () => {
      const traced = md.replace("| FR-1 | Play a game. | BR-1 |", "| FR-1 | Play a game. | BR-1, BR-2 |");
      expect(checkGlossary({ requirementsMd: traced, glossary: ok(), eventCodes: ["tutor.reply"] })).toEqual([]);
    });

    it("fails when a requirement was reworded since its wording was reviewed, labelled or excluded", () => {
      const amended = md
        .replace("Play a game.", "Play a game at a chosen strength. *Amended by A99.*")
        .replace("| Fast. |", "| Fast, within 1 s. |");
      expect(checkGlossary({ requirementsMd: amended, glossary: ok(), eventCodes: ["tutor.reply"] })).toEqual([
        "FR-1: its requirement text changed since its wording was reviewed. Re-read FR-1 in docs/requirements.md, update the label if needed, then run `pnpm glossary:stamp FR-1`",
        "NFR-1: its requirement text changed since its wording was reviewed. Re-read NFR-1 in docs/requirements.md, update the label if needed, then run `pnpm glossary:stamp NFR-1`",
      ]);
    });

    it("fails on a missing or malformed fingerprint", () => {
      const g = ok();
      delete g.requirements[0]!["text_sha"];
      g.requirements[1]!["text_sha"] = "XYZ";
      expect(run(g)).toEqual([
        "FR-1: no `text_sha`. Review its wording against docs/requirements.md, then run `pnpm glossary:stamp FR-1`",
        "FR-2: `text_sha` must be 8 lowercase hex characters",
      ]);
    });
  });

  describe("stampGlossary (#110)", () => {
    const file = [
      "{",
      '  "requirements": [',
      '    { "id": "FR-1", "group": "Playing games", "label": "Start a game" },',
      "",
      '    { "id": "FR-2", "group": "Playing games", "label": "Human-like openings", "text_sha": "00000000" },',
      '    { "id": "NFR-1", "excluded": "Internal." }',
      "  ],",
      '  "events": []',
      "}",
      "",
    ].join("\n");

    it("adds or replaces text_sha on the named lines only, keeping layout, labels and reasons", () => {
      const { text, stamped } = stampGlossary(file, md, ["FR-1", "FR-2"]);
      expect(stamped).toEqual(["FR-1", "FR-2"]);
      expect(text).toBe(
        file
          .replace('"label": "Start a game" }', `"label": "Start a game", "text_sha": "${sha("FR-1")}" }`)
          .replace('"text_sha": "00000000"', `"text_sha": "${sha("FR-2")}"`),
      );
      const parsed = JSON.parse(text);
      expect(parsed.requirements[2]).toEqual({ id: "NFR-1", excluded: "Internal." });
    });

    it("refuses an ID that has no requirement row or no glossary line", () => {
      expect(() => stampGlossary(file, md, ["FR-99"])).toThrow("FR-99: no such FR or NFR in docs/requirements.md");
      expect(() => stampGlossary(file.replace(/.*"NFR-1".*\n/, ""), md, ["NFR-1"])).toThrow(
        "NFR-1: no single-line entry in docs/glossary.json",
      );
    });
  });

  it("the repo's own glossary is in step with requirements.md", () => {
    const root = resolve(import.meta.dirname, "../../..");
    const read = (p: string) => readFileSync(resolve(root, p), "utf8");
    expect(
      checkGlossary({
        requirementsMd: read("docs/requirements.md"),
        glossary: JSON.parse(read("docs/glossary.json")),
        eventCodes: JSON.parse(read("config/ops-events.json")).codes,
      }),
    ).toEqual([]);
  });
});
