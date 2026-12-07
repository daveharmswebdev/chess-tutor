---
title: A game survives a refresh, a restart or an update
promises: [NFR-14]
state: kept
claims:
  - { text: "If you refresh the page, or the app restarts or is updated, your game carries on where you left it", evidence: carries-on }
  - { text: "We know this from tests that restart the app at chosen moments, not at every possible one", evidence: tested }
  - { text: "The promise also covers chatting with the tutor, which isn't built yet", evidence: chat }
sections:
  carries-on:
    sources:
      - { kind: requirement, id: NFR-14 }
      - { kind: issue, number: 47 }
      - { kind: pr, number: 48 }
      - { kind: file, path: apps/web/test/survival.test.ts }
  tested:
    sources:
      - { kind: file, path: apps/web/e2e/refresh.spec.ts }
      - { kind: file, path: apps/server/test/rare-moments.test.ts }
      - { kind: pr, number: 134 }
  chat:
    sources:
      - { kind: requirement, id: NFR-14 }
      - { kind: issue, number: 8 }
affirmed:
  by: "The owner"
  at: "2026-12-06"
  commit: "babf003b2b8ffcb2384d48f0da69099af7c067ec"
  wording: "1a4e8b54"
  fingerprints:
    "requirement:NFR-14": "cd174ff2"
    "issue:47": "CLOSED"
    "pr:48": "MERGED"
    "file:apps/web/test/survival.test.ts": "b4f1b7975c23931c06bfe711a09bb98ab41c9b39"
    "file:apps/web/e2e/refresh.spec.ts": "0f3b4545bb9cd525ce5a73b6f5ec6a811d3fe40e"
    "file:apps/server/test/rare-moments.test.ts": "853d7d748adcb91681654146ac1befe3ea563b44"
    "pr:134": "MERGED"
    "issue:8": "OPEN"
---
# A game survives a refresh, a restart or an update: kept

If you refresh the page, or the app restarts or is updated, your game carries on where you left it. We know this from tests that restart the app at chosen moments, not at every possible one. The promise also covers chatting with the tutor, which isn't built yet.

## If you refresh the page, or the app restarts or is updated, your game carries on where you left it
<!-- section: carries-on -->

We made this promise on 15 November 2026. That day the owner found that an update had restarted the app mid-game, and the game couldn't be continued.

Now every move and every tutor message is saved before the app confirms it. When the app starts again, it picks up the game in progress. If the bot or the tutor was about to answer, it's asked again. Each game also has its own web address, and opening it brings back the board, the moves and the tutor's question.

While the app can't be reached, the page says "Reconnecting…", locks the board and keeps trying. If the connection drops just as you move, the page warns you that the move may not have arrived and that you may need to play it again.

## We know this from tests that restart the app at chosen moments, not at every possible one
<!-- section: tested -->

One test plays in a real browser, refreshes the page, checks that the moves are the same and plays on. Others shut the app down partway through a game and start it again. They cover rare moments that used to be lost:

- The app was still deciding whether your last move deserved a comment from the tutor. It now finishes deciding.
- Your second try at a move was still being graded when the game ended. It now gets its grade.

A crash at every possible moment hasn't been tested. We also know of one weak spot: a damaged saved game could cause a healthy one to be ended. The app never writes a damaged one itself.

## The promise also covers chatting with the tutor, which isn't built yet
<!-- section: chat -->

You'll be able to ask the tutor anything about your game, and those conversations are meant to survive too. Until the chat exists, there's nothing to save. It's open as issue 8.
