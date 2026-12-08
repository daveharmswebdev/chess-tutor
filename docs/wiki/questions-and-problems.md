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
