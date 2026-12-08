---
kind: guide
title: "The sparring bot"
topic: playing
order: 20
sections:
  choose:
    sources:
      - { kind: requirement, id: FR-1 }
      - { kind: file, path: apps/web/src/Strength.tsx }
  numbers:
    sources:
      - { kind: file, path: docs/requirements.md }
  opening:
    sources:
      - { kind: requirement, id: FR-2 }
  after:
    sources:
      - { kind: requirement, id: FR-3 }
      - { kind: file, path: config/tutor.json, pointer: bot.minGames }
  approximate:
    sources:
      - { kind: file, path: apps/web/src/Strength.tsx }
      - { kind: file, path: config/tutor.json, pointer: bot.weakening }
affirmed:
  by: "The owner"
  at: "2026-12-08"
  commit: "e35d5a8acc9c23365a02d69a5aa0b41e120b6ebb"
  wording: "9c02c6a6"
  fingerprints:
    "requirement:FR-1": "5fa7257c"
    "file:apps/web/src/Strength.tsx": "400e612da8a602473635e21af9a07118a79a59bd"
    "file:docs/requirements.md": "90b8d0bd4db74d84cce044cb46d946cff7f9c92a"
    "requirement:FR-2": "0610d8c3"
    "requirement:FR-3": "b86e4810"
    "file:config/tutor.json#bot.minGames": "f5ca38f7"
    "file:config/tutor.json#bot.weakening": "8936fee7"
---
# The sparring bot

The bot is the opponent you play against. You choose how strong it is. It opens the way real players at that level do, then a chess engine takes over.

## Choose a strength
<!-- section: choose -->

Set **Bot strength** before you press **Start game**. It goes from 500 (weakest) to 2500 (strongest), in steps of 100.

The strength is fixed once the game starts. If you change the setting, it counts from your next game.

## What the numbers mean
<!-- section: numbers -->

They're modelled on ratings from Lichess, a chess website, which run higher than Chess.com's. We assume that 1000 on Chess.com is about 1200 to 1400 here.

## How it plays the opening
<!-- section: opening -->

It picks moves from real Lichess games between players of about the strength you chose, or a little below. The more often they play a move, the more likely the bot is to play it. So it can surprise you, but in the ways people do.

## After the opening
<!-- section: after -->

Sooner or later you reach a position that's rare in those games: fewer than 20 on record. Then a chess engine, set to the strength you chose, picks the moves. It also steps in if the app can't look the games up.

## Why some strengths say "Approximate"
<!-- section: approximate -->

The engine's own strength setting starts at 1320. For 1300 and below, the app weakens it instead: it often plays moves that aren't the best and, now and then, a real mistake. The lower the strength, the more it does this. That makes the number only a rough guide, so the page says **Approximate**.
