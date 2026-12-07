// Issue and PR states from GitHub, through the gh command. Tests inject `run`.
import { execFileSync } from "node:child_process";
import type { IssueLookup, IssueResolver } from "./types.ts";

type RunGh = (args: string[]) => string;

interface GhItem {
  state: string;
  closedAt?: string | null;
  mergedAt?: string | null;
  updatedAt?: string | null;
  url: string;
}

const gh =
  (cwd: string): RunGh =>
  (args) =>
    execFileSync("gh", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 30_000 });

/** Asks gh about each issue or PR at most once. */
export function ghResolver(run: RunGh): IssueResolver {
  const seen = new Map<string, IssueLookup>();
  return (kind, number) => {
    const key = `${kind}:${number}`;
    const known = seen.get(key);
    if (known) return known;
    const answer = look(run, kind, number);
    seen.set(key, answer);
    return answer;
  };
}

export function defaultResolver(root: string): IssueResolver {
  return ghResolver(gh(root));
}

function look(run: RunGh, kind: "issue" | "pr", number: number): IssueLookup {
  try {
    const fields = kind === "pr" ? "state,closedAt,mergedAt,updatedAt,url" : "state,closedAt,updatedAt,url";
    const item = JSON.parse(run([kind, "view", String(number), "--json", fields])) as GhItem;
    // `gh issue view` also answers for a PR's number.
    if (kind === "issue" && item.url.includes("/pull/")) return { result: "missing" };
    const at = item.state === "MERGED" ? item.mergedAt : item.state === "CLOSED" ? item.closedAt : null;
    return { result: "found", state: item.state, changedOn: (at ?? item.updatedAt)?.slice(0, 10) ?? null };
  } catch (e) {
    const { stderr, message } = e as { stderr?: unknown; message?: unknown };
    const reason = String(stderr || message || e).trim().split("\n")[0]!;
    return /could not resolve to an? (?:issue|pull ?request)\b/i.test(reason)
      ? { result: "missing" }
      : { result: "unavailable", reason };
  }
}
