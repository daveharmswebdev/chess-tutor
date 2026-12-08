# ADR-008: The living wiki

| | |
|---|---|
| Status | Accepted 2026-12-06, with the proposed defaults under "Open questions"; amended 2026-12-08 (guides) |
| Date | 2026-12-06 |
| Owner | Dave Harms |
| Related | NFR-16 (client notes), NFR-18 (glossary), dashboard D-3; dashboard D-9 (to be added) |

## Decision in brief

Chess Tutor gets a wiki: one page per promise, written for the business, kept current by a wiki agent at the end of every `/cycle`, and approved by the owner before it counts. Pages live in this repo under `docs/wiki/`. Readers see them as a separate website at the dashboard's `/wiki` address, behind the dashboard's password. Every section names the sources it rests on, and code, not the model, decides whether a page is current.

## Context

The dashboard shows the business what the developers are doing. Nothing yet shows what the business and the developers agreed to, and why. Requirements and the glossary hold the promises, but in engineering form, and the reasons are scattered across issue comments, PR bodies and conversations. `docs/adr/` was empty until this record.

Most wikis go stale because upkeep costs more than anyone will pay. Models make upkeep cheap, which changes the question from "can we keep it current?" to "how do we keep it honest?". A stale page that looks current is worse than no page.

A prototype page for FR-3 (bot strength), built 6 Dec 2026, tested the shape. Writing it exposed an invented figure in its own evidence table, which the structure below is designed to catch.

## Decision

### 1. A page is a promise, written as an inverted pyramid

- **Headline:** the promise and its state ("kept", "at risk", "not yet").
- **Freshness line**, computed by code: "Current as of …, matches main at …, affirmed …", or "Out of date: … changed on …".
- **First paragraph:** enough for a business owner who reads nothing else. What we promised, whether it's kept, the one caveat, what's open.
- **Evidence:** one section per claim in the first paragraph, headed by that claim. Every claim at the top has a section below; every section below backs a claim at the top. Nothing else.
- Engineering detail and history are folded away.

One page per promise (FR, or a group of closely tied FRs), not per file or component.

### 2. Every section is tied to its sources

Each page records the sources behind each section:

- **Internal:** requirement IDs, glossary entries, repo files, config, issues, PRs, measurement runs. Pinned to a commit; a page is stale when a pinned source changed.
- **External:** published documentation (Stockfish, Lichess API, Render, Grafana) or live data. Recorded with a URL, retrieval date and content fingerprint, and re-checked on a schedule because they change without a commit here. Live figures (for example a p95 latency from Grafana) are always stated "as of" a date.
- External content is third-party data: the agent reads it only inside tool results or tagged data blocks, as for all third-party content in this project.

A claim with no source is not published.

### 3. The wiki agent drafts; the owner decides

- A new spoke, `wiki-agent`, owns `docs/wiki/` and `packages/wiki`. It drafts and updates pages from their sources, using skills for the repeatable parts (new page, update page, check sources).
- Work that is the same every time is code in `packages/wiki`: finding pages affected by a merge, fetching and fingerprinting sources, checking that every first-paragraph claim has an evidence section and a source, computing freshness.
- Judgment (the wording) is the model's.

### 4. `/wiki` is the last step of `/cycle`

After `/land` merges a round:

1. Find the pages whose sources changed in the merged PRs. Only those.
2. The wiki agent drafts the updates.
3. The coordinator shows each proposed page as the reader will see it, with changed sentences marked and the source of each change beside it.
4. The owner chooses **agree**, **amend** or **deny**.
   - **Agree:** the page is affirmed and recorded.
   - **Amend:** the page is corrected, then affirmed.
   - **Deny:** the owner says whether the draft is wrong or the product is. A wrong draft is discarded with a reason, so it is not proposed again. A product that broke its promise becomes an issue through `/triage`.

An affirmation records who agreed, when, and the source fingerprints it was checked against. That record is what makes a page "current"; any later change to those sources makes it "out of date" until the next affirmation.

### 5. Where it lives

| What | Where |
|---|---|
| Pages and the affirmation record (source of truth) | `docs/wiki/` in this repo |
| Freshness, fingerprints, claim checks | `packages/wiki` in this repo |
| Wiki agent, `/wiki` step and skills | `.claude/` in this repo |
| The website | the dashboard repo: copies affirmed pages on each merge, renders them at `/wiki` with their own look, behind the dashboard's password (new requirement D-9) |

The dashboard copies pages the way it copies the glossary: word for word, refreshed on every merge, with CI failing on a hand edit. Only affirmed pages are copied, so the dashboard's rule that it never shows model-written text (P-1) still holds. The dashboard and wiki link to each other: a feature's progress row to its promise, a promise to its live status.

### 6. How pages reach the website

It reuses the glossary's path (IR-10, dashboard #21):

1. A PR merges to chess-tutor `main`. CI builds a **wiki bundle**: every page in `docs/wiki/` plus a status for each ("current", or "out of date" and which source changed), computed by `packages/wiki` at that commit.
2. `dashboard-dispatch.yml` pings the dashboard repo with the merge SHA, as today.
3. The dashboard's mirror job copies the bundle for that SHA, records the source in `wiki.source.json`, commits and pushes.
4. Render redeploys the dashboard (`autoDeploy`), which serves the pages at `/wiki`.

Drafts never reach `main`: they stay on a branch until the owner agrees. So everything in `docs/wiki/` on `main` was affirmed, and the mirror copies it without filtering.

A cycle therefore merges twice. The code merge makes affected pages show "out of date"; the affirmed-pages merge a few minutes later makes them "current". The gap is shown honestly, not hidden.

## Amendment, 2026-12-08: guides

The owner asked for a more conventional wiki with the usual documentation: what the app is, how to play and so on (#143, #144, dashboard #78). So §1's "one page per promise" now applies to promise pages only, and the wiki has a second kind of page.

- **Guides** are ordinary pages with short headings, grouped by topic (Getting started, Playing, Help). They come first in the wiki. Promise pages are unchanged, in their own section, "Our promises".
- **A guide has no claims, promises or kept/at-risk state.** Its sections still name their sources, the owner still agrees to its wording, and it's still marked out of date when a source changes (§2 to §4).
- **Guides appear only in the wiki**, not in the app.
- **In the bundle** (§6), guides are a separate list. The website refuses a bundle in which a page has no state, so this keeps it working until it can show guides.

The format is in `docs/wiki/README.md`.

## Consequences

- The business gets one place to read what was agreed and whether it's kept, in plain words, with the evidence a click away.
- The owner spends a few minutes per cycle reviewing pages. The main risk is rubber-stamping; it is kept down by reviewing only affected pages, few pages (one per promise), and a review that shows the rendered page and its sources rather than a diff.
- A denial can surface a broken promise in the product, not only a bad draft. The wiki holds the code to its promises.
- Decisions now need a written "why". Missing reasons show up as gaps when a page is drafted, which is intended.
- New moving parts: one spoke, one package, one `/cycle` step, a dashboard module. Building the machinery in this repo first, then extracting it (for example into a plugin) once a second project adopts it, keeps the first version small.

## Alternatives considered

- **A wiki in a business document tool** (Google Docs, Notion, Claude Docs). Comfortable for business editors, but code can't gate it and it drifts from the repo. Rejected for now: the owner holds the pen.
- **Business sign-off buttons on the dashboard.** Needs per-person logins and write access from the dashboard server, which breaks the dashboard's secrets rule (P-6). Rejected.
- **`apps/wiki` as its own deployed site from this repo.** Nothing would need to deploy from here; the dashboard already serves a private site and copies from this repo. Rejected; can be revisited if the wiki ever needs its own address.
- **Fully generated pages, no affirmation.** A nicer view of the repo, but not a promise. Rejected.

## Open questions

Defaults, accepted with this record:

- **Amend:** the owner says what to change, the agent re-drafts, and the owner sees the page again. Editing the text directly is also allowed.
- **Affirmation record:** in each page's front matter (who, when, source fingerprints), so a page carries its own proof and the mirror copies one folder.
- **External re-checks:** weekly. A changed external source marks the page "out of date"; it never blocks a merge.

Still open:

- **Requirements:** add a chess-tutor NFR for the wiki (with its glossary entry, per NFR-18) once the review step exists; add D-9 to the dashboard's requirements.
- **First pages:** FR-3 from the prototype, then which promises next?
