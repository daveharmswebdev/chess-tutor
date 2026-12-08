// The living wiki (ADR-008, #127): page checks, source fingerprints, freshness, bundle.
export { checkPage } from "./check.ts";
export { gitRepo, type GitRepo } from "./git.ts";
export { defaultResolver, ghResolver } from "./issues.ts";
export { parsePage, type Guide, type Page, type ParseResult, type PromisePage, type Source } from "./page.ts";
export { fingerprintSource, pageSources, sourceKey, sourceLabel, type Fingerprint } from "./sources.ts";
export { statusOf } from "./status.ts";
export { TOPICS, type TopicId } from "./topics.ts";
export { wordingSha } from "./wording.ts";
export type { Bundle, BundleGuide, BundlePage, Changed, Deps, IssueLookup, IssueResolver, Repo, Status } from "./types.ts";
