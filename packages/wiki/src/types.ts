import type { Page } from "./page.ts";

/** Reading this repository at a commit. Tests use a fake or a temporary repository. */
export interface Repo {
  /** A file's text at a commit; null when there is no such file. */
  readFile(commit: string, path: string): string | null;
  /** A file's git blob sha at a commit; null when there is no such file. */
  blobSha(commit: string, path: string): string | null;
  /**
   * Commits after `from`, up to `to`, that touched `path`, oldest first. Null when `from` isn't in
   * `to`'s local history (a shallow clone, or a branch commit lost to a squash merge).
   */
  commitsTouching(from: string, to: string, path: string): { sha: string; date: string }[] | null;
}

/** What GitHub says about an issue or PR. `changedOn` is YYYY-MM-DD. */
export type IssueLookup =
  | { result: "found"; state: string; changedOn: string | null }
  | { result: "missing" }
  | { result: "unavailable"; reason: string };

export type IssueResolver = (kind: "issue" | "pr", number: number) => IssueLookup;

export interface Deps {
  repo: Repo;
  issues: IssueResolver;
}

export interface Changed {
  key: string;
  /** YYYY-MM-DD, or null when the local history can't tell. */
  changed_on: string | null;
}

export interface Status {
  status: "current" | "out-of-date" | "not-agreed";
  changed: Changed[];
  /** Keys of sources that couldn't be checked (gh unavailable). A page with any is never "current". */
  unverified: string[];
  /** The line readers see under the headline. Computed, never stored in the page. */
  freshness: string;
}

export interface BundlePage {
  slug: string;
  path: string;
  title: string;
  promises: string[];
  state: Page["meta"]["state"];
  status: Status["status"];
  changed: Changed[];
  freshness: string;
  affirmed: NonNullable<Page["meta"]["affirmed"]> | null;
  /**
   * The sources behind each section: section id (as in the body's `<!-- section: id -->` markers) to
   * source keys (as in `affirmed.fingerprints`), in the page's order, each key once per section.
   */
  sections: Record<string, string[]>;
  /** The page body, without front matter. */
  markdown: string;
}

export interface Bundle {
  schema_version: 1;
  commit: string;
  pages: BundlePage[];
}
