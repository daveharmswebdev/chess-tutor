# How the wiki works

The wiki explains Chess Tutor in plain words. It has two kinds of page:

- **Guides** help people use it, such as "How to play". They come first, grouped by topic.
- **Promise pages** say what we promise and whether it's kept, with the evidence below. There is one page per promise, under "Our promises".

The owner agrees to both kinds, and both are marked when they go out of date. The reasons behind the design are in [ADR-008](../adr/008-living-wiki.md).

## Who writes and who agrees

- **The wiki agent drafts.** It writes and updates pages from their sources.
- **The owner agrees.** A draft stays on a branch until the owner agrees to it, so every page on `main` is one the owner agreed to. The agent never writes that agreement itself.
- **Code checks.** `pnpm wiki:check` fails if a claim has no evidence, a section has no source, a source doesn't exist or the owner hasn't agreed to the page as it's now worded.

## How we know a page is still true

Every section names its sources: a requirement, a file, an issue and so on. When the owner agrees, the page records a fingerprint of each one, a short code that changes when the source does, and one of the page's own wording. Code then compares those with the page and its sources today and shows one of these under the headline:

| The reader sees | It means |
|---|---|
| Current as of e4baa08, affirmed 6 Dec 2026 by the owner | The page's wording and its sources are as they were when the owner agreed. |
| Out of date: FR-3 changed on 9 Dec 2026 | A source changed, or was added to or dropped from the page, or the page's own wording changed. The page stays up, marked, until the owner agrees again. The date is left out when the history doesn't show it. |
| Not agreed yet | A draft. These don't reach `main`. |

Web pages outside this project aren't re-visited yet. A change to one is noticed only when someone records its new fingerprint; the date shown is the day it was retrieved.

The line is worked out each time and never stored in the page. A changed source doesn't block a merge. Changed wording, or an added or dropped source, does: the owner has to agree first.

## The review

At the end of a cycle, code lists the pages the work touched and the wiki agent drafts them. The owner sees each draft as a reader would, with changed sentences highlighted and each source marked unchanged, changed or new. Then they choose:

- **Agree.** The page records who agreed, when, and to which wording and sources.
- **Amend.** The draft is corrected and shown again.
- **Deny.** The refusal and its reason are kept in `denied.json`, so the draft isn't proposed again until something it rests on changes, or, if the product was wrong, until work on the promise is merged. For a promise page, the owner says whether the draft was wrong or the product broke its promise.

## What a promise page looks like

Every page, of either kind, is a file in this folder, such as `bot-strength.md`. (`README.md` and `index.md` are not pages.) This example is made up:

```md
---
title: The shop opens at nine
promises: [FR-99]
state: kept
claims:
  - { text: The shop opens at nine every day, evidence: opening }
  - { text: Holiday hours are still undecided, evidence: holidays }
sections:
  opening:
    sources:
      - { kind: requirement, id: FR-99 }
      - { kind: file, path: config/shop.json, pointer: hours.opens }
  holidays:
    sources:
      - { kind: issue, number: 999 }
affirmed:
  by: The owner
  at: 2026-12-06
  commit: e4baa08
  wording: 106cba49
  fingerprints:
    "requirement:FR-99": 0a1b2c3d
    "file:config/shop.json#hours.opens": 4e5f6a7b
    "issue:999": OPEN
---
# The shop opens at nine: kept

The shop opens at nine every day. Holiday hours are still undecided.

## The shop opens at nine every day
<!-- section: opening -->

The opening time is set to 09:00.

## Holiday hours are still undecided
<!-- section: holidays -->

The question is open in issue 999.
```

**The words.** The headline gives the promise and whether it's kept. The first paragraph is for someone who reads nothing else: what we promised, whether it's kept, the one caveat, what's open. Below it, one section per claim, headed by that claim, word for word. Every section says something; a heading alone isn't evidence.

## What a guide looks like

A guide tells the reader how to do something. This example is made up, and not agreed yet:

```md
---
kind: guide
title: How to order
topic: start
order: 10
sections:
  by-phone:
    sources:
      - { kind: file, path: config/shop.json, pointer: orders.phone }
---
# How to order

You can order by phone and collect the same day.

## Order by phone
<!-- section: by-phone -->

Call 555 and say what you'd like.
```

**The words.** The headline is the title. The first paragraph is the short answer, for someone who reads nothing else. Below it, short sections under any headings you like, each with something to read.

## For whoever drafts a page

The block between the `---` lines of a promise page:

| Field | What goes there |
|---|---|
| `title` | The promise in plain words |
| `promises` | The requirement IDs it's about; `[]` if none. Each must also be a `requirement` source in some section, so that rewording the promise marks the page out of date. |
| `state` | `kept`, `at-risk` or `not-yet` |
| `claims` | Each claim in the first paragraph, and the id of the section that backs it. No two claims share a section. |
| `sections` | Each section's id (lowercase letters, digits, hyphens) and at least one source |
| `affirmed` | The owner's agreement: who, when, the commit it was checked against, `wording` (the fingerprint of the title, promises, state, claims and body, or of a guide's title, topic and body; `wordingSha` in `packages/wiki` computes it), and `fingerprints`, one for each source on the page and no others. Leave `affirmed` out of a new draft. When you update an agreed page, leave the old record as it is. |

A guide has `title`, `sections` (at least one) and `affirmed` as above, and these instead of `promises`, `state` and `claims`, which it can't have:

| Field | What goes there |
|---|---|
| `kind` | `guide`. A page without `kind` is a promise page. |
| `topic` | Where it's listed: `start` (Getting started), `playing` (Playing) or `help` (Help) |
| `order` | Its place within the topic: a whole number, lowest first. Count in tens, to leave room. Changing it doesn't need a new agreement. |

Don't list a guide in `index.md`, which is for promises.

The text below the block follows a few strict rules, so that nothing on the page escapes the checks:

- **Headings.** One `#` headline, then a first paragraph, then `##` headings. A promise page has one `##` heading per claim, matching the claim's text; a guide's `#` headline matches its title. (Spacing and a final full stop don't matter.) Start them at the very beginning of the line; don't underline text with `---` or `===` instead. `###` headings are free to use.
- **Section ids.** Every `##` heading needs its section id on the very next line, as `<!-- section: id -->`. Each id in `sections` has one heading, and the reverse. Readers don't see it. No other comments.
- **Code blocks.** Start the fence at the beginning of the line, and close it.
- **Folded detail.** Use `<details>` and `<summary>` inside a section, with a blank line after the tags and no `##` heading inside. Don't start a line with any other HTML.
- **Freshness.** Don't start a line with "Current as of", "Out of date:" or "Not agreed yet". Code writes that line.
- **Place.** Pages sit directly in this folder, not in a subfolder.

Sources:

| Kind | Fields | Key under `fingerprints` | Fingerprint |
|---|---|---|---|
| `requirement` | `id` (FR, NFR, BR or IR) | `requirement:FR-3` | Of the requirement's text; for FRs and NFRs, the same as the glossary's `text_sha` |
| `glossary` | `id` (a requirement ID or an event code) | `glossary:FR-3` | Of the glossary entry |
| `file` | `path` | `file:docs/architecture.md` | The file's git blob sha |
| `file`, one JSON value | `path`, `pointer` (dotted) | `file:config/shop.json#hours.opens` | Of that value only |
| `issue` | `number` | `issue:44` | `OPEN` or `CLOSED` |
| `pr` | `number` | `pr:89` | `OPEN`, `CLOSED` or `MERGED` |
| `external` | `url`, `retrieved` (YYYY-MM-DD), `fingerprint` | `external:https://…` | The recorded one |

Commands:

- `pnpm wiki:check` checks the pages in this folder, saved but not necessarily committed, against sources at the latest commit. On a draft, expect "not agreed" or, for an updated page, "wording changed" and problems about what the `affirmed` record covers; fix everything else. It also checks `denied.json`.
- `pnpm wiki:bundle --out <file>` writes every page at the latest commit, with its status and each section's sources, for the website: promise pages under `pages`, guides under `guides`, and the `topics` that group them. It writes nothing if a page can't be read or GitHub can't be reached for an issue or PR.

Commands for the review. A wrong or missing option prints how to use the command (exit code 2); any other failure says why and writes nothing (exit code 1). The JSON is all there is on standard output.

- `pnpm wiki:affected --from <sha> [--promises FR-3,NFR-2] [--items 84,88]` lists, as JSON, what the merges since `<sha>` touch: pages to `update`, promises to `create` a page for (a guide doesn't count as one), and what was `skipped`, each with why. `--promises` takes the IDs on the merged issues' Implements lines; `--items`, the merged PRs and closed issues. It reads the latest commit and never asks GitHub.
- `pnpm wiki:preview <page> --base <sha> --out <file.html> [--repo <https url>]` writes the draft as one HTML file, marked against the page at `<sha>` (usually the head of `main`). `--repo` is the GitHub address, for links to sources. Every fold is open, and a note says where the layout changed in a way the highlighting can't show. It prints `shown` (a fingerprint of the wording, the sources and what the sources say at the latest commit, which `wiki:agree` needs), the `wording` fingerprint alone, whether the page is `new`, and any `problems` to fix before the owner can agree. `shown` is null when a source is missing or couldn't be checked.
- `pnpm wiki:agree <page> --by <name> --at <YYYY-MM-DD> --commit <sha> --shown <16 hex>` writes the `affirmed` record, once the owner has agreed. `--shown` is the one the preview printed: if the page or one of its sources has changed since, it refuses, and the draft must be previewed again. Other changes on `main` don't matter. `--commit` is the head of `main` when they decided; sources are fingerprinted there.
- `pnpm wiki:deny <page> --by <name> --at <YYYY-MM-DD> --reason <text> [--product]` adds the refusal to `denied.json` and leaves the draft alone. `--product` means the product broke its promise; leave it out for a guide, which makes none. Commit the file: `wiki:affected` reads the committed one.

A denial stops applying when a source of the denied draft changes, when one of its issues or PRs is in `--items`, when the page has a changed source the denied draft didn't, or when the page is agreed to on a later date. One made with `--product` also stops applying when one of the draft's promises is in `--promises`: the product may have been fixed. A web page counts as changed when the page on `main` records a different fingerprint from the denied draft.
