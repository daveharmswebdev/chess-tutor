---
kind: guide
title: "Chess words"
topic: help
order: 20
sections:
  here:
    sources:
      - { kind: requirement, id: FR-6 }
      - { kind: requirement, id: FR-10 }
  openings:
    sources:
      - { kind: file, path: repertoire/london.pgn }
      - { kind: file, path: repertoire/kid.pgn }
  score:
    sources:
      - { kind: file, path: apps/web/src/material.ts }
      - { kind: file, path: apps/web/src/move-notes.ts }
  moves:
    sources:
      - { kind: file, path: apps/web/src/headline.ts }
  endings:
    sources:
      - { kind: file, path: apps/server/src/outcome.ts }
      - { kind: file, path: apps/web/src/headline.ts }
affirmed:
  by: "The owner"
  at: "2026-12-08"
  commit: "e35d5a8acc9c23365a02d69a5aa0b41e120b6ebb"
  wording: "48ef6793"
  fingerprints:
    "requirement:FR-6": "e5665cbf"
    "requirement:FR-10": "280e37be"
    "file:repertoire/london.pgn": "aab0f99bec649043453641c511c7d6b468b9d424"
    "file:repertoire/kid.pgn": "92e2be115d545e09deb9a1a5947135a70c04c5de"
    "file:apps/web/src/material.ts": "867fa6a9fdcb852b874775ff36260a9686a4a577"
    "file:apps/web/src/move-notes.ts": "14a1446a87a67eee86ce2c461e5e415394ece627"
    "file:apps/web/src/headline.ts": "6147dec1590aafb15bcea1fadcdce87ae1b68da5"
    "file:apps/server/src/outcome.ts": "9e828f0ac407503d22d830234242343ee2f2927e"
---
# Chess words

Here's what the words and symbols in the app and these guides mean.

## In the app
<!-- section: here -->

- **Bot:** the computer opponent you play against.
- **Engine:** a program that works out how good each move is. It's separate from the AI that writes the tutor's words.
- **Key moment:** a point in the game when [the tutor](your-tutor.md) speaks up.
- **Rating:** a number for how strong a player is. Higher is stronger.

## Openings
<!-- section: openings -->

- **Opening:** the first moves of a game. Many have names.
- **London:** an opening for White. You move the pawn in front of your queen two squares, then bring out the bishop from beside the queen.
- **King's Indian:** an opening for Black. You tuck a bishop in next to your king's side pawns and castle behind it.

## Who's ahead
<!-- section: score -->

- **Material:** the pieces each side has left, counted in points. A pawn is 1, a knight or bishop 3, a rook 5 and a queen 9.
- **Pawn, as a measure:** how much a move gains or loses. "It lost about 2.0 pawns" means the move was as bad as giving away two pawns, even if nothing was captured.

## Reading moves
<!-- section: moves -->

- **Nf3:** a knight moves to the square f3. K is king, Q queen, R rook, B bishop and N knight. No letter means a pawn.
- **x** is a capture, **+** a check and **#** checkmate.
- **O-O** is castling on the king's side; **O-O-O** on the queen's side.
- **9.** is White's ninth move; **9…** is Black's.

## How games end
<!-- section: endings -->

- **1-0:** White won. **0-1:** Black won. **½-½:** a draw.
- **Stalemate:** a draw, because the player to move has no legal move but isn't in check.
- **Threefold repetition:** a draw, because the same position came up three times.
- **Fifty-move rule:** a draw, because for fifty moves each, nobody captured anything or moved a pawn.
- **Insufficient material:** a draw, because too few pieces are left for checkmate.
