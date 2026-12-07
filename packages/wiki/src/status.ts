// Is a page still what the owner agreed to? Decided by comparing source fingerprints, never by a model.
import type { Page, Source } from "./page.ts";
import { fingerprintSource, pageSources, sourceLabel, sourcePath } from "./sources.ts";
import type { Changed, Deps, Status } from "./types.ts";

type Affirmed = NonNullable<Page["meta"]["affirmed"]>;

export function statusOf(page: Page, commit: string, deps: Deps): Status {
  const { affirmed } = page.meta;
  const changed: Changed[] = [];
  const unverified: string[] = [];
  if (!affirmed) return { status: "not-agreed", changed, unverified, freshness: "Not agreed yet" };

  const reasons: string[] = [];
  for (const [key, source] of pageSources(page)) {
    const agreed = Object.hasOwn(affirmed.fingerprints, key) ? affirmed.fingerprints[key] : undefined;
    // External sources are never fetched here, so they can't be seen to change.
    if (source.kind === "external" && agreed !== undefined) continue;
    const now = fingerprintSource(source, commit, deps);
    if (now.result === "unavailable") {
      unverified.push(key);
      reasons.push(`${sourceLabel(source)} couldn't be checked`);
      continue;
    }
    if (now.result === "found" && now.fingerprint === agreed) continue;
    const date = (now.result === "found" ? now.changedOn : null) ?? firstChange(source, agreed, affirmed, commit, deps);
    changed.push({ key, changed_on: date });
    reasons.push(`${sourceLabel(source)} changed${date ? ` on ${plainDate(date)}` : ""}`);
  }

  if (reasons.length) return { status: "out-of-date", changed, unverified, freshness: `Out of date: ${reasons.join("; ")}` };
  const freshness = `Current as of ${commit.slice(0, 7)}, affirmed ${plainDate(affirmed.at)} by ${affirmed.by}`;
  return { status: "current", changed, unverified, freshness };
}

/** The date of the first commit since the agreement where the source differs; null when history can't tell. */
function firstChange(source: Source, agreed: string | undefined, affirmed: Affirmed, commit: string, deps: Deps): string | null {
  const path = sourcePath(source);
  if (path === null || agreed === undefined) return null;
  const differs = (sha: string) => {
    const f = fingerprintSource(source, sha, deps);
    return f.result !== "found" || f.fingerprint !== agreed;
  };
  return deps.repo.commitsTouching(affirmed.commit, commit, path)?.find((c) => differs(c.sha))?.date ?? null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** 2026-12-09 as "9 Dec 2026". */
function plainDate(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  return `${day} ${MONTHS[month! - 1]} ${year}`;
}
