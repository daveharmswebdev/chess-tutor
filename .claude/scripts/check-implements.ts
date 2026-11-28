// #112: every issue says, on one line, which requirements it works on, so the client dashboard counts
// an issue toward a requirement only when it builds it, not when it merely mentions the ID.
//
// The line, at the start of a line anywhere in the body:
//   Implements: FR-3, NFR-3      (FR and NFR IDs from docs/requirements.md, comma-separated)
//   Implements: none             (engineering or process work that builds no requirement)
// Exactly one such line per issue. Mentions of IDs elsewhere in the text don't count.
//
//   node --no-warnings .claude/scripts/check-implements.ts          open issues (CI)
//   node --no-warnings .claude/scripts/check-implements.ts --all    open and closed (backfill check)
// Needs `gh` with read access to issues (GH_TOKEN in CI).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { requirementIds } from "./check-glossary.ts";

export interface IssueText {
  number: number;
  body: string | null;
}

export type Implements = { ok: true; ids: string[] } | { ok: false; problem: string };

const LINE = /^Implements:(.*)$/;
const ID = /^(?:FR|NFR)-\d+$/;

/** The issue's `Implements:` line, parsed and checked against the known requirement IDs. */
export function parseImplements(body: string | null, known: ReadonlySet<string>): Implements {
  const lines = (body ?? "").split(/\r?\n/).filter((l) => LINE.test(l.trimEnd()));
  if (lines.length === 0) return { ok: false, problem: "no `Implements:` line" };
  if (lines.length > 1) return { ok: false, problem: `${lines.length} \`Implements:\` lines (exactly one allowed)` };
  const value = LINE.exec(lines[0]!.trimEnd())![1]!.trim();
  if (value === "none") return { ok: true, ids: [] };
  if (value === "") return { ok: false, problem: "empty `Implements:` line (write `Implements: none`)" };
  const ids = value.split(",").map((s) => s.trim());
  const bad = ids.filter((id) => !ID.test(id));
  if (bad.length) return { ok: false, problem: `not an FR or NFR ID: ${bad.map((b) => JSON.stringify(b)).join(", ")}` };
  const unknown = ids.filter((id) => !known.has(id));
  if (unknown.length) return { ok: false, problem: `not in docs/requirements.md: ${unknown.join(", ")}` };
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dupes.length) return { ok: false, problem: `listed twice: ${[...new Set(dupes)].join(", ")}` };
  return { ok: true, ids };
}

/** One problem string per issue whose `Implements:` line is missing or malformed. */
export function checkIssues(issues: IssueText[], known: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  for (const issue of [...issues].sort((a, b) => a.number - b.number)) {
    const r = parseImplements(issue.body, known);
    if (!r.ok) problems.push(`#${issue.number}: ${r.problem}`);
  }
  return problems;
}

function main(): void {
  const root = resolve(import.meta.dirname, "../..");
  const known = new Set(requirementIds(readFileSync(resolve(root, "docs/requirements.md"), "utf8")));
  const state = process.argv.includes("--all") ? "all" : "open";
  const out = execFileSync("gh", ["issue", "list", "--state", state, "--limit", "1000", "--json", "number,body"], {
    cwd: root,
    encoding: "utf8",
  });
  const issues = JSON.parse(out) as IssueText[];
  const problems = checkIssues(issues, known);
  if (problems.length) {
    for (const p of problems) console.error(`::error::${p}`);
    console.error(
      `\n${problems.length} issue(s) without a valid \`Implements:\` line (#112). ` +
        "Add one line to the issue body: `Implements: FR-3, NFR-3`, or `Implements: none`.",
    );
    process.exit(1);
  }
  const which = state === "all" ? "open and closed" : "open";
  console.log(`Every ${which} issue (${issues.length}) has a valid \`Implements:\` line (#112).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
