import { main } from "../src/cli.ts";
import type { IssueResolver } from "../src/types.ts";
import { noIssues } from "./helpers.ts";

/** What the preview of a draft says the owner was shown; null when it can't be agreed to. */
export function shown(root: string, path: string, issues: IssueResolver = noIssues): string | null {
  const r = run(root, ["preview", path, "--base", "HEAD", "--out", ".git/shown.html"], issues);
  if (r.code) throw new Error(r.err);
  return r.json().shown;
}

/** Runs a wiki command in a repository. `json` parses what it printed. */
export function run(root: string, args: string[], issues: IssueResolver = noIssues) {
  const out: string[] = [];
  const err: string[] = [];
  const code = main(args, { root, cwd: root, issues, log: (s) => void out.push(s), error: (s) => void err.push(s) });
  return { code, out: out.join("\n"), err: err.join("\n"), json: (): any => JSON.parse(out.join("\n")) };
}
