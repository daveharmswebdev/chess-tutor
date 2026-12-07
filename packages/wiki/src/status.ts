// Is a page still what the owner agreed to? Decided by comparing source fingerprints, never by a model.
import type { Page, Source } from "./page.ts";
import { fingerprintSource, pageSources, sourceKey, sourceLabel, sourcePath } from "./sources.ts";
import type { Changed, Deps, Status } from "./types.ts";
import { wordingSha } from "./wording.ts";

type Affirmed = NonNullable<Page["meta"]["affirmed"]>;

export function statusOf(page: Page, commit: string, deps: Deps): Status {
  const { affirmed } = page.meta;
  const changed: Changed[] = [];
  const unverified: string[] = [];
  if (!affirmed) return { status: "not-agreed", changed, unverified, freshness: "Not agreed yet" };

  const reasons: string[] = [];
  const reported = new Set<string>();
  // Every mention of a source, not each key once: two sections can record different fingerprints for one URL.
  for (const source of Object.values(page.meta.sections).flatMap((s) => s.sources)) {
    const key = sourceKey(source);
    if (reported.has(key)) continue;
    const agreed = Object.hasOwn(affirmed.fingerprints, key) ? affirmed.fingerprints[key] : undefined;
    const now = fingerprintSource(source, commit, deps);
    if (now.result === "unavailable") {
      reported.add(key);
      unverified.push(key);
      reasons.push(`${sourceLabel(source)} couldn't be checked`);
      continue;
    }
    if (now.result === "found" && now.fingerprint === agreed) continue;
    reported.add(key);
    if (agreed === undefined) {
      changed.push({ key, changed_on: null });
      reasons.push(`${sourceLabel(source)} was added to the page`);
      continue;
    }
    const date = (now.result === "found" ? now.changedOn : null) ?? firstChange(source, agreed, affirmed, commit, deps);
    changed.push({ key, changed_on: date });
    reasons.push(`${sourceLabel(source)} changed${date ? ` on ${plainDate(date)}` : ""}`);
  }
  const keys = pageSources(page);
  for (const key of Object.keys(affirmed.fingerprints)) {
    if (keys.has(key)) continue;
    changed.push({ key, changed_on: null });
    reasons.push(`${key} was removed from the page`);
  }
  if (wordingSha(page) !== affirmed.wording) {
    changed.push({ key: "wording", changed_on: null });
    reasons.push("the page's wording changed");
  }

  if (reasons.length) return { status: "out-of-date", changed, unverified, freshness: `Out of date: ${reasons.join("; ")}` };
  const freshness = `Current as of ${commit.slice(0, 7)}, affirmed ${plainDate(affirmed.at)} by ${affirmed.by}`;
  return { status: "current", changed, unverified, freshness };
}

/** The date of the first commit since the agreement where the source differs; null when history can't tell. */
function firstChange(source: Source, agreed: string, affirmed: Affirmed, commit: string, deps: Deps): string | null {
  const path = sourcePath(source);
  if (path === null) return null;
  const differs = (sha: string) => {
    const f = fingerprintSource(source, sha, deps);
    return f.result !== "found" || f.fingerprint !== agreed;
  };
  return deps.repo.commitsTouching(affirmed.commit, commit, path)?.find((c) => differs(c.sha))?.date ?? null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** 2026-12-09 as "9 Dec 2026". */
export function plainDate(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  return `${day} ${MONTHS[month! - 1]} ${year}`;
}
