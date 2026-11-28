// NFR-18 (#83): docs/glossary.json holds client wording for every FR and NFR in
// docs/requirements.md, and for every dashboard event code in config/ops-events.json.
// Each requirement entry has a group and a label, or an `excluded` reason. IRs are exempt.
// Fails on a missing entry, a stale one (an ID or code that no longer exists), a duplicate,
// or a malformed entry. No network: the dashboard mirrors this file on merge (IR-10).
//
// #110 (A12): every requirement entry, labelled or excluded, carries `text_sha`: a fingerprint of the
// requirement text (column 2 of its row) its wording was reviewed against. When an amendment rewords a
// requirement, the fingerprint no longer matches and the check fails until a person has re-read the
// wording and re-stamped it. The stamp only records the fingerprint; it never writes wording.
//
//   node --no-warnings .claude/scripts/check-glossary.ts                 (pnpm check:glossary)
//   node --no-warnings .claude/scripts/check-glossary.ts --stamp FR-1 …  (pnpm glossary:stamp FR-1 …)
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

/** FR and NFR IDs from the requirement tables: rows that start with `| FR-n` or `| NFR-n`. */
export function requirementIds(requirementsMd: string): string[] {
  const ids: string[] = [];
  for (const line of requirementsMd.split("\n")) {
    const m = /^\|\s*((?:FR|NFR)-\d+)\b/.exec(line);
    if (m?.[1]) ids.push(m[1]);
  }
  return ids;
}

/** Requirement text by ID: the cells between the ID cell and the source cell, whitespace collapsed. */
export function requirementTexts(requirementsMd: string): Map<string, string> {
  const texts = new Map<string, string>();
  for (const line of requirementsMd.split("\n")) {
    const m = /^\|\s*((?:FR|NFR)-\d+)\b/.exec(line);
    if (!m?.[1]) continue;
    const cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|");
    const text = cells.slice(1, -1).join("|").replace(/\s+/g, " ").trim();
    if (!texts.has(m[1])) texts.set(m[1], text);
  }
  return texts;
}

/** First 8 hex characters of the SHA-256 of a requirement's text. */
export function textSha(text: string): string {
  return createHash("sha256").update(text.replace(/\s+/g, " ").trim()).digest("hex").slice(0, 8);
}

const SHA_FORMAT = /^[0-9a-f]{8}$/;

const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

function describe(v: unknown): string {
  return JSON.stringify(v)?.slice(0, 80) ?? String(v);
}

export function checkGlossary(input: {
  requirementsMd: string;
  glossary: unknown;
  eventCodes: unknown;
}): string[] {
  const problems: string[] = [];
  const g = input.glossary as { requirements?: unknown; events?: unknown } | null;
  if (!g || typeof g !== "object") return ["docs/glossary.json is not a JSON object"];
  if (!Array.isArray(g.requirements)) problems.push("docs/glossary.json has no `requirements` array");
  if (!Array.isArray(g.events)) problems.push("docs/glossary.json has no `events` array");
  if (!Array.isArray(input.eventCodes) || !input.eventCodes.every(nonEmpty)) {
    problems.push("config/ops-events.json `codes` must be an array of non-empty strings");
  }
  if (problems.length) return problems;

  // Requirements.
  const required = requirementIds(input.requirementsMd);
  const texts = requirementTexts(input.requirementsMd);
  const requiredSet = new Set(required);
  for (const id of new Set(required.filter((id, i) => required.indexOf(id) !== i))) {
    problems.push(`${id} appears more than once in docs/requirements.md`);
  }
  const seen = new Set<string>();
  for (const e of g.requirements as unknown[]) {
    const entry = e as { id?: unknown; group?: unknown; label?: unknown; excluded?: unknown; text_sha?: unknown };
    if (!entry || typeof entry !== "object" || !nonEmpty(entry.id)) {
      problems.push(`requirements entry without an id: ${describe(e)}`);
      continue;
    }
    const id = entry.id;
    if (seen.has(id)) problems.push(`${id}: duplicate entry`);
    seen.add(id);
    if (!requiredSet.has(id)) {
      problems.push(`${id}: stale entry, no such FR or NFR in docs/requirements.md`);
    }
    const worded = entry.label !== undefined || entry.group !== undefined;
    if (entry.excluded !== undefined) {
      if (!nonEmpty(entry.excluded)) problems.push(`${id}: \`excluded\` needs a reason`);
      if (worded) problems.push(`${id}: has both wording and \`excluded\`; pick one`);
    } else if (!nonEmpty(entry.label) || !nonEmpty(entry.group)) {
      problems.push(`${id}: needs a \`label\` and a \`group\`, or an \`excluded\` reason`);
    }
    // #110: the wording must have been reviewed against the requirement's current text.
    const text = texts.get(id);
    if (text === undefined) continue; // stale entry, reported above
    if (entry.text_sha === undefined) {
      problems.push(
        `${id}: no \`text_sha\`. Review its wording against docs/requirements.md, then run \`pnpm glossary:stamp ${id}\``,
      );
    } else if (typeof entry.text_sha !== "string" || !SHA_FORMAT.test(entry.text_sha)) {
      problems.push(`${id}: \`text_sha\` must be 8 lowercase hex characters`);
    } else if (entry.text_sha !== textSha(text)) {
      problems.push(
        `${id}: its requirement text changed since its wording was reviewed. Re-read ${id} in docs/requirements.md, update the label if needed, then run \`pnpm glossary:stamp ${id}\``,
      );
    }
  }
  for (const id of requiredSet) {
    if (!seen.has(id)) problems.push(`${id}: missing, add a label and group or an \`excluded\` reason`);
  }

  // Event codes.
  const codes = new Set(input.eventCodes as string[]);
  const seenCodes = new Set<string>();
  for (const e of g.events as unknown[]) {
    const entry = e as { code?: unknown; label?: unknown };
    if (!entry || typeof entry !== "object" || !nonEmpty(entry.code)) {
      problems.push(`events entry without a code: ${describe(e)}`);
      continue;
    }
    const code = entry.code;
    if (seenCodes.has(code)) problems.push(`event ${code}: duplicate entry`);
    seenCodes.add(code);
    if (!codes.has(code)) problems.push(`event ${code}: stale entry, not in config/ops-events.json`);
    if (!nonEmpty(entry.label)) problems.push(`event ${code}: needs a \`label\``);
  }
  for (const code of codes) {
    if (!seenCodes.has(code)) problems.push(`event ${code}: missing, add a \`label\``);
  }
  return problems;
}

/**
 * Records `text_sha` for the given IDs in the glossary text, editing only each ID's own line (one
 * entry per line, as the file is written), so layout, labels, groups and reasons stay byte for byte.
 * Run it only after a person has reviewed the wording against the requirement's current text.
 */
export function stampGlossary(
  glossaryText: string,
  requirementsMd: string,
  ids: string[],
): { text: string; stamped: string[] } {
  const texts = requirementTexts(requirementsMd);
  const lines = glossaryText.split("\n");
  for (const id of ids) {
    const text = texts.get(id);
    if (text === undefined) throw new Error(`${id}: no such FR or NFR in docs/requirements.md`);
    const idField = `"id": ${JSON.stringify(id)}`;
    const matches = lines.flatMap((l, i) => (l.includes(idField) && /^\s*\{.*\}\s*,?\s*$/.test(l) ? [i] : []));
    if (matches.length !== 1) throw new Error(`${id}: no single-line entry in docs/glossary.json`);
    const i = matches[0]!;
    const sha = textSha(text);
    const line = lines[i]!;
    lines[i] = /"text_sha":\s*"[^"]*"/.test(line)
      ? line.replace(/"text_sha":\s*"[^"]*"/, `"text_sha": "${sha}"`)
      : line.replace(/\s*\}(\s*,?\s*)$/, `, "text_sha": "${sha}" }$1`);
  }
  return { text: lines.join("\n"), stamped: ids };
}

function main(): void {
  const root = resolve(import.meta.dirname, "../..");
  const read = (p: string) => readFileSync(resolve(root, p), "utf8");
  const args = process.argv.slice(2);
  if (args[0] === "--stamp") {
    const ids = args.slice(1);
    if (!ids.length) {
      console.error("usage: pnpm glossary:stamp FR-1 [NFR-2 …]  (after reviewing each ID's wording)");
      process.exit(1);
    }
    const path = resolve(root, "docs/glossary.json");
    const { text, stamped } = stampGlossary(readFileSync(path, "utf8"), read("docs/requirements.md"), ids);
    writeFileSync(path, text);
    console.log(`Stamped ${stamped.join(", ")}: their wording is recorded as reviewed against today's text.`);
    return;
  }
  const problems = checkGlossary({
    requirementsMd: read("docs/requirements.md"),
    glossary: JSON.parse(read("docs/glossary.json")),
    eventCodes: (JSON.parse(read("config/ops-events.json")) as { codes?: unknown }).codes,
  });
  if (problems.length) {
    for (const p of problems) console.error(`::error file=docs/glossary.json::${p}`);
    console.error(`\ndocs/glossary.json is out of step (NFR-18): ${problems.length} problem(s).`);
    process.exit(1);
  }
  console.log("docs/glossary.json covers every FR, NFR and event code (NFR-18).");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
