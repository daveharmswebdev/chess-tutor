---
kind: guide
title: "Questions and problems"
topic: help
order: 10
sections:
  silent:
    sources:
      - { kind: requirement, id: FR-7 }
      - { kind: requirement, id: FR-12 }
  paused:
    sources:
      - { kind: requirement, id: NFR-9 }
      - { kind: file, path: apps/server/src/budget.ts }
  unreliable:
    sources:
      - { kind: requirement, id: NFR-8 }
      - { kind: file, path: apps/server/src/coaching.ts }
  retry:
    sources:
      - { kind: file, path: apps/web/src/GameActions.tsx }
  reconnecting:
    sources:
      - { kind: file, path: apps/web/src/ConnectionNotice.tsx }
      - { kind: requirement, id: NFR-14 }
  gone:
    sources:
      - { kind: file, path: apps/web/src/routing.ts }
      - { kind: requirement, id: NFR-14 }
  abandoned:
    sources:
      - { kind: requirement, id: FR-28 }
  not-found:
    sources:
      - { kind: file, path: apps/web/src/ConnectionNotice.tsx }
affirmed:
  by: "The owner"
  at: "2026-12-08"
  commit: "e35d5a8acc9c23365a02d69a5aa0b41e120b6ebb"
  wording: "4f4ef032"
  fingerprints:
    "requirement:FR-7": "710b67ac"
    "requirement:FR-12": "cd3bada3"
    "requirement:NFR-9": "7bc85344"
    "file:apps/server/src/budget.ts": "5fe26d74e8158296d8e805b829e92139759014b4"
    "requirement:NFR-8": "a16fca38"
    "file:apps/server/src/coaching.ts": "65976cea099d8df5294c621fb79bac0d83bb1912"
    "file:apps/web/src/GameActions.tsx": "1bb05ea7964c639409a622f23970cef2e8b08536"
    "file:apps/web/src/ConnectionNotice.tsx": "8f20d1fdd308fc5f594e442ea14145030f4d156d"
    "requirement:NFR-14": "cd174ff2"
    "file:apps/web/src/routing.ts": "6a2e241aa4fc5fd5abce98e97a7ebdfdb23dc39b"
    "requirement:FR-28": "2ba65196"
---
# Questions and problems

If something seems stuck, refresh the page first. Your game is saved as you play, so refreshing won't lose it. If that doesn't help, look for your question below.

## Why is the tutor silent?
<!-- section: silent -->

Probably because nothing big has happened. It speaks only at [key moments](your-tutor.md). On your turn, you can press **Hint** to ask for help.

## Why is coaching paused or off?
<!-- section: paused -->

- **Coaching is paused** means this month's [budget for the tutor](tutor-cost.md) is used up. The tutor comes back on the 1st.
- **Coaching is off** means something has to be put right at our end.

You can keep playing either way. [Playing without the tutor](without-the-tutor.md) explains the other messages.

## Why couldn't the tutor give a reliable answer?
<!-- section: unreliable -->

The app checks the tutor's answers before you see them, and this one failed or was incomplete. Play on, or press **Hint** on your turn to try again.

## Why isn't the bot moving?
<!-- section: retry -->

If the page says **Bot is thinking...**, give it a few seconds. If you see **Retry bot move**, the bot got stuck. Press it and the bot tries again.

## Why does it say "Reconnecting"?
<!-- section: reconnecting -->

The page has lost touch with the app, perhaps because your internet dropped or the app is restarting. Leave the page open: it keeps trying. When it's back, check that [your last move arrived](game-survival.md).

## Where did my game go?
<!-- section: gone -->

The app's main page doesn't show your game, even if one is in progress. Open the game's own address, from your bookmark or your browser's history. It's the main address with **/games/** and a code after it.

## Why does it say "Game abandoned"?
<!-- section: abandoned -->

A newer game was started. The app keeps only one game going, whoever starts it and on whatever device. You can't carry on with the old one, but its address still shows the moves and notes.

## Why does it say "Game not found"?
<!-- section: not-found -->

There's no game at that address, so check that you have all of it. Take care with the **New game** button on that page: it starts a game straight away, which ends any other you have in progress.
