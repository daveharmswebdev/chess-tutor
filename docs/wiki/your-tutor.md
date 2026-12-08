---
kind: guide
title: "Your tutor"
topic: playing
order: 10
sections:
  speaks:
    sources:
      - { kind: requirement, id: FR-6 }
      - { kind: requirement, id: FR-7 }
      - { kind: file, path: config/tutor.json, pointer: keyMoments }
  answer:
    sources:
      - { kind: requirement, id: FR-8 }
      - { kind: requirement, id: FR-24 }
      - { kind: file, path: config/tutor.json, pointer: tutor.attemptToleranceCp }
      - { kind: file, path: apps/web/e2e/tutor-try.spec.ts }
  help:
    sources:
      - { kind: requirement, id: FR-11 }
      - { kind: requirement, id: FR-12 }
      - { kind: file, path: apps/web/e2e/tutor-show-me.spec.ts }
  notes:
    sources:
      - { kind: requirement, id: FR-25 }
      - { kind: file, path: apps/web/src/MoveList.tsx }
  cost:
    sources:
      - { kind: file, path: apps/web/src/spend.ts }
affirmed:
  by: "The owner"
  at: "2026-12-08"
  commit: "e35d5a8acc9c23365a02d69a5aa0b41e120b6ebb"
  wording: "aba34d15"
  fingerprints:
    "requirement:FR-6": "e5665cbf"
    "requirement:FR-7": "710b67ac"
    "file:config/tutor.json#keyMoments": "c5151cef"
    "requirement:FR-8": "db98a78a"
    "requirement:FR-24": "b8292df4"
    "file:config/tutor.json#tutor.attemptToleranceCp": "1a656259"
    "file:apps/web/e2e/tutor-try.spec.ts": "1b971f82d6e7bf09ecb69c70c91f2a315e13dc04"
    "requirement:FR-11": "8203889d"
    "requirement:FR-12": "cd3bada3"
    "file:apps/web/e2e/tutor-show-me.spec.ts": "c17dae33924e01fe8b18e3368ef6fbcd7599b860"
    "requirement:FR-25": "a59b0dd6"
    "file:apps/web/src/MoveList.tsx": "eb016cd83cd96be24d4080e5b169f68ffcbbb1f6"
    "file:apps/web/src/spend.ts": "1186dd56240eb9b791a850c557e2513762266d46"
---
# Your tutor

The tutor stays quiet until a key moment, then asks you a question. You can play your answer, ask to be shown it, or ignore the question and play on.

## When it speaks
<!-- section: speaks -->

There are four key moments:

- **You make a big mistake:** your move costs about a pawn and a half or more.
- **You miss a big chance** to get ahead.
- **The bot makes a big mistake**, and you can take advantage.
- **The bot leaves your opening:** it plays something other than the London or King's Indian moves the app expects.

The rest of the time it's silent, so that you do the thinking. It also lets your mistakes go when you're still winning easily, unless you miss a forced checkmate.

## Answer its question
<!-- section: answer -->

The question appears under **Tutor**, which is at the bottom of the page on a phone. Sometimes there are arrows on the board too.

1. If it's about your own last move, press **Take back** first.
2. Play the move you think is right.
3. Look just above the board. A message there says **correct** or **not quite**, usually with the best move. It goes after about five seconds.

Your move doesn't have to be the very best one. Anything within half a pawn of it counts as correct.

## Ask for help
<!-- section: help -->

- **Hint** asks the tutor for a question about the position in front of you. You can press it on any of your turns, unless the tutor is busy or away.
- **Show me** gives you the answer to the tutor's question, often with an arrow. After that, your move isn't marked.

## Look back at its notes
<!-- section: notes -->

Once you've moved on, the question and its answer become a note in the **Moves** list. Press **▸ more** to read all of it or, on a small screen, **❝**. If you take a move back, its note goes too.

## What it costs
<!-- section: cost -->

The tutor's AI costs money each time it's asked. The **Tutor cost** line shows how much for this game and this month. There's [a monthly budget](tutor-cost.md).
