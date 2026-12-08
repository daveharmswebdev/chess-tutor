---
kind: guide
title: "How to play"
topic: start
order: 20
sections:
  start:
    sources:
      - { kind: file, path: apps/web/src/NewGameControls.tsx }
      - { kind: requirement, id: FR-1 }
  move:
    sources:
      - { kind: file, path: apps/web/src/chess-rules.ts }
  page:
    sources:
      - { kind: file, path: apps/web/src/headline.ts }
      - { kind: file, path: apps/web/src/BoardSide.tsx }
  take-back:
    sources:
      - { kind: requirement, id: FR-4 }
      - { kind: file, path: apps/web/src/GameActions.tsx }
  finish:
    sources:
      - { kind: file, path: apps/server/src/outcome.ts }
      - { kind: file, path: apps/web/src/GameActions.tsx }
  come-back:
    sources:
      - { kind: file, path: apps/web/src/routing.ts }
      - { kind: requirement, id: NFR-14 }
      - { kind: requirement, id: FR-28 }
---
# How to play

Choose White or Black, press **Start game** and move your pieces. The bot answers each move. There's no clock, so take your time.

## Start a game
<!-- section: start -->

1. Open the app and find **Play as**. It's beside the board, or below it on a phone.
2. Choose **White** or **Black**.
3. Choose the **Bot strength**. It's set to 1400 until you change it; [The sparring bot](sparring-bot.md) helps you choose.
4. Press **Start game**.

If you chose Black, the bot moves first.

## Make a move
<!-- section: move -->

1. Wait until the page says **Your move.**
2. Tap or click your piece. Marks show where it can go.
3. Tap or click the square you want. You can also drag the piece there.

To castle, move your king two squares. A pawn that reaches the far side always becomes a queen.

## Read the page
<!-- section: page -->

- **Above the board**, a headline says whose turn it is and what was just played.
- **The Bot and You rows** show the pieces each side has captured. A number such as **+3** means that side is ahead by that many points.
- **Moves** lists the game so far. [Chess words](chess-words.md) explains how to read it.
- **Tutor** is where [your tutor](your-tutor.md) speaks.

## Take a move back
<!-- section: take-back -->

On your turn, press **Take back**, under the list of moves. It undoes your last move and the bot's reply. Press it again to go back further. You can't take moves back once the game is over.

## Finish the game
<!-- section: finish -->

The game ends by itself at checkmate or a draw, and the headline gives the result. To give up, press **Resign**. It takes effect at once: the app doesn't ask if you're sure.

## Come back later
<!-- section: come-back -->

Each game has its own web address. Once you've pressed **Start game**, bookmark the page. Open that bookmark to carry on or, after the game, to see the final position, the moves and the tutor's notes.

Your game is [saved as you play](game-survival.md), but you can have only one on the go. Starting a new game ends the old one for good.
