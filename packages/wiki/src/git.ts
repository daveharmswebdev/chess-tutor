// Reads a git repository at a commit. Always argument lists, never a shell string: pages supply the paths.
import { execFileSync } from "node:child_process";
import type { Repo } from "./types.ts";

export interface GitRepo extends Repo {
  /** The full sha of HEAD. */
  head(): string;
  /** Paths of every file under `dir` at a commit, subfolders included. */
  list(commit: string, dir: string): string[];
}

export function gitRepo(root: string): GitRepo {
  const git = (...args: string[]): string =>
    execFileSync("git", ["--literal-pathspecs", ...args], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });

  const files = (commit: string, path: string, ...flags: string[]): { path: string; sha: string }[] =>
    git("ls-tree", ...flags, "-z", "--full-tree", commit, "--", path)
      .split("\0")
      .flatMap((entry) => {
        const m = /^\d+ blob ([0-9a-f]+)\t([\s\S]+)$/.exec(entry);
        return m ? [{ sha: m[1]!, path: m[2]! }] : [];
      });

  const blobSha = (commit: string, path: string): string | null =>
    files(commit, path).find((f) => f.path === path)?.sha ?? null;

  return {
    head: () => git("rev-parse", "HEAD").trim(),
    list: (commit, dir) => files(commit, `${dir}/`, "-r").map((f) => f.path),
    blobSha,
    readFile(commit, path) {
      const sha = blobSha(commit, path);
      return sha === null ? null : git("cat-file", "blob", sha);
    },
    commitsTouching(from, to, path) {
      try {
        git("merge-base", "--is-ancestor", from, to);
      } catch {
        return null; // not an ancestor, or not in this clone at all
      }
      return git("log", "--reverse", "--topo-order", "--format=%H %cs", `${from}..${to}`, "--", path)
        .split("\n")
        .filter(Boolean)
        .map((line) => {
          const [sha, date] = line.split(" ");
          return { sha: sha!, date: date! };
        });
    },
  };
}
