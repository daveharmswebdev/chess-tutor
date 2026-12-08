---
kind: guide
title: "What is Chess Tutor?"
topic: start
order: 10
sections:
  who:
    sources:
      - { kind: requirement, id: BR-1 }
      - { kind: file, path: repertoire/london.pgn }
      - { kind: file, path: repertoire/kid.pgn }
  different:
    sources:
      - { kind: requirement, id: FR-2 }
      - { kind: requirement, id: FR-7 }
      - { kind: requirement, id: FR-8 }
      - { kind: requirement, id: FR-10 }
      - { kind: requirement, id: NFR-8 }
  not-for:
    sources:
      - { kind: requirement, id: BR-5 }
      - { kind: requirement, id: NFR-11 }
affirmed:
  by: "The owner"
  at: "2026-12-08"
  commit: "e35d5a8acc9c23365a02d69a5aa0b41e120b6ebb"
  wording: "25dd9261"
  fingerprints:
    "requirement:BR-1": "2ec63e6e"
    "file:repertoire/london.pgn": "aab0f99bec649043453641c511c7d6b468b9d424"
    "file:repertoire/kid.pgn": "92e2be115d545e09deb9a1a5947135a70c04c5de"
    "requirement:FR-2": "0610d8c3"
    "requirement:FR-7": "710b67ac"
    "requirement:FR-8": "db98a78a"
    "requirement:FR-10": "280e37be"
    "requirement:NFR-8": "a16fca38"
    "requirement:BR-5": "b24b58ab"
    "requirement:NFR-11": "d623c9bb"
---
# What is Chess Tutor?

Chess Tutor is a website where you practise chess against a computer opponent, the bot, while a tutor helps you at the moments that matter. New here? Start with [How to play](how-to-play.md). If you get stuck, see [Questions and problems](questions-and-problems.md), or look a term up in [Chess words](chess-words.md).

## Who it's for
<!-- section: who -->

It was built for a player rated around 1000 on Chess.com who plays the London as White and the King's Indian as Black. In real games, opponents soon stop playing the moves you prepared for. Chess Tutor is for practising what to do next.

You can play any opening you like, but those are the two the tutor knows as yours.

## What makes it different
<!-- section: different -->

- **The bot opens like a person.** It plays what real players play, so it leaves the usual opening moves the way they would. See [The sparring bot](sparring-bot.md).
- **The tutor waits, then asks.** It speaks only at key moments, or when you ask for a hint. It starts with a question, so you get to find the move yourself. See [Your tutor](your-tutor.md).
- **The chess comes from an engine.** The tutor's words are written by an AI, but it isn't trusted to judge the chess. The app checks the moves and scores it gives before you see them.

## What it isn't for
<!-- section: not-for -->

It isn't for help during a game on another site, such as Chess.com. Fair play rules that out, so Chess Tutor doesn't read or import games in progress elsewhere.
