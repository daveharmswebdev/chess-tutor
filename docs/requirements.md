# Chess Tutor: Requirements

| | |
|---|---|
| Status | Accepted v0.2 (amendments A1 and A2 applied 2026-11-07, A3, A4, A5 and A6 2026-11-15, A7 2026-11-16, A9 and A11 2026-11-17, A10 2026-11-19, A8 and A12 2026-11-28) |
| Date | 2026-11-04 |
| Owner | Dave Harms |

Requirements flow in one direction: **business** (why the system exists) → **functional** (what it does) → **non-functional** (the qualities and limits that behavior must meet) → **infrastructure** (what the platform has to provide, given the proposed architecture). Every requirement has an ID. The traceability matrix in §9 links each one back to its source.

---

## 1. Purpose and scope

A web app for one intermediate player (about 1000 on Chess.com) who plays the **London System** as White and the **King's Indian Defense** as Black. The player gets lost when opponents leave the expected opening lines. The tutor coaches them during practice games against a sparring bot that plays like real club players. The explanations come from an LLM (Claude), and every concrete chess claim comes from a chess engine (Stockfish) that the LLM calls as a tool.

The project has three goals: get better at chess, build a portfolio-quality piece of software, and practice the skills on the CCDV-F exam.

Since A7 (2026-11-16) the app also supports a separate client-transparency dashboard (`chess-tutor-dashboard`, Epic #57), built as if for a paying client: the app exposes hard facts about itself, and the dashboard turns them into a daily report without AI-written status.

## 2. Business requirements

| ID | Requirement |
|---|---|
| BR-1 | The player must be able to handle positions where the opponent has left the London or KID lines they expected, instead of losing their way after move 5. |
| BR-2 | The player must improve their own thinking, not lean on the tool. Coaching builds understanding rather than handing out moves. |
| BR-3 | The project must use Claude's tool use against a real chess engine (no custom-trained model) to serve as CCDV-F exam practice and as a portfolio piece. |
| BR-4 | Running costs must stay a small fraction of the owner's monthly AI budget. |
| BR-5 | The tool must never be usable for help in live rated games on other sites (Chess.com fair play). |
| BR-6 | A client must be able to see, every day, what changed, whether the app is up, the app working, and what it costs, from hard data only (APIs, committed files, scripts), never from AI-written status. Communication is cheap; losing a client to uncertainty is expensive. *Added by A7, 2026-11-16.* |

## 3. Functional requirements

### 3.1 Sparring games

| ID | Requirement | Source |
|---|---|---|
| FR-1 | The player can start a game against the sparring bot as White or Black, at a strength from 500 to 2500 (Lichess-style ratings, steps of 100, default 1400), saved with the game. *Amended by A11, 2026-11-17 (#84).* | BR-1 |
| FR-2 | During the opening, the bot picks its moves from real human games at the explorer rating bucket that contains the chosen strength (FR-1) plus the bucket below it (Lichess buckets 0, 1000, 1200, …, 2200, 2500; e.g. 1400 uses 1200 and 1400), sampled in proportion to how often each move is played (Lichess opening explorer). That way the bot leaves the book the way real opponents do, not the way an engine would. *Amended by A11, 2026-11-17.* | BR-1 |
| FR-3 | Once the position is out of the explorer data (too few games below a threshold), the bot switches to Stockfish at the chosen strength: its own `UCI_Elo` from 1320 up, and below 1320 a code-controlled weakening of engine moves (moves still come from the engine and the legal-move list, never from Claude; FR-10), shown as approximate. *Amended by A11, 2026-11-17.* | BR-1 |
| FR-4 | The board enforces legal moves, shows the move list, and supports takebacks during sparring games. | BR-2 |
| FR-5 | Finished and abandoned games are saved as PGN with the tutor's comments, so the player can look at them later. | BR-1 |
| FR-20 | During a game, the board shows the pieces each side has captured, next to that side, and the material balance as a number of pawns for the side that is ahead (for example "+2"), counted with standard values (pawn 1, knight and bishop 3, rook 5, queen 9). It updates on every move, including takebacks. This is a plain piece count, not an engine evaluation. *Added by A3, 2026-11-15.* | BR-1 |

### 3.2 Coaching during the game

| ID | Requirement | Source |
|---|---|---|
| FR-6 | The app detects **key moments** with deterministic code, without calling the LLM. Key moments are: (a) the opponent leaves the player's repertoire line; (b) the player's move loses at least a configurable number of centipawns (default 150) compared with the engine's best move; (c) the player misses a winning opportunity (the best move gains at least the threshold and the player's move doesn't); (d) the opponent blunders and the player can punish it. | BR-1, BR-4 |
| FR-7 | The tutor stays silent at every other moment. The tutor model is never called on a move that isn't a key moment. | BR-2, BR-4 |
| FR-8 | At a key moment the tutor asks a **Socratic** question first (for example, "Their knight on e4 looks strong. What could challenge it?"). It gives the full answer only if the player asks or plays a wrong attempt, or, in the move list, once the player has moved on from that position (FR-25). *Amended by A6, 2026-11-15.* | BR-2 |
| FR-9 | When the opponent leaves the book (FR-6a), the tutor names the deviation and explains the plan that usually works against it in terms of pawn structure and piece placement, not just a move. | BR-1 |
| FR-10 | Every move, evaluation, or line the tutor states must come from a Stockfish tool call made in that same turn, **or from the key-moment data the server built from engine output**. The tutor never states an engine evaluation that came from neither source. *Amended by A2, 2026-11-07.* | BR-3 |
| FR-11 | The tutor's suggestions can be shown on the board as arrows or highlighted squares. | BR-1 |
| FR-12 | The player can press "Hint" at any time for one Socratic hint, even when it isn't a key moment. | BR-2 |
| FR-24 | The tutor panel only shows text about the position on the board. When the player makes a move, whatever the panel showed leaves it. When the engine grades the player's attempt (FR-8), the result ("correct", or "not quite, best was …") appears as a short notice near the board that closes after about 5 seconds or at the player's next move, whichever comes first. *Added by A6, 2026-11-15.* | BR-1, BR-2 |
| FR-25 | Tutor text that leaves the panel is kept as a **note on the move it was about**: the question, the answer if shown, the attempt result, and, once the player has moved on, the engine's best move ("best was …", from Stockfish, checked legal; FR-10), even if the player never asked for it. Notes appear only on moves the tutor stopped on (key moments and hints), not on every move. They are saved with the game (NFR-14) and written into the saved PGN as comments (FR-5). On a wide screen the move list shows them in a third column, shortened with a "more" control; on a narrow screen a move with a note gets a quote button that opens the note under that move. *Added by A6, 2026-11-15.* | BR-1, BR-2 |

### 3.3 Ask-anything chat

| ID | Requirement | Source |
|---|---|---|
| FR-13 | The player can ask free-form questions about the current position ("Why not Bxh7?", "What's the plan here?"). | BR-1 |
| FR-14 | The player can paste a FEN or PGN and talk it through with the tutor outside of a game. | BR-1 |
| FR-15 | FR-10 applies to chat answers too. | BR-3 |

### 3.4 Tutor tools (called by the model)

| ID | Requirement | Source |
|---|---|---|
| FR-16 | `analyze_position(fen, depth?, multi_pv?)` returns the evaluation and the top N lines. | BR-3 |
| FR-17 | `evaluate_move(fen, move)` returns the centipawn loss compared with the best move, and the engine's reply. | BR-3 |
| FR-18 | `opening_explorer(fen)` returns the moves human players chose, their frequencies, and their results at the configured rating band. | BR-1, BR-3 |
| FR-19 | `get_repertoire_context(fen)` reports whether the position is in the player's London or KID repertoire and names the line. | BR-1 |
| FR-21 | `exchange_on_square(fen, square)` returns, from deterministic code (no engine search): the attackers and defenders of the square in capture order, cheapest first, including pieces lined up behind them (x-rays); the capture sequence if both sides keep recapturing; and its material result in pawns, taking into account that either side may stop capturing early. Any attacker or defender count, or exchange outcome, the tutor states must come from this tool in the same turn (FR-10 applies). *Added by A4, 2026-11-15.* | BR-2, BR-3 |

### 3.5 Calculation training

| ID | Requirement | Source |
|---|---|---|
| FR-22 | At a key moment where a capture is involved (the best move, the player's move or the opponent's threat is a capture), the tutor's Socratic question can ask the player to **count**: how many pieces attack and defend the square, and whether taking wins material. The player answers in the UI (two numbers and yes or no). Code grades the answer against FR-21, and the tutor explains any difference. No extra model call is made outside key moments (FR-7). *Added by A4, 2026-11-15.* | BR-2 |
| FR-23 | When the player has two or more captures available at a key moment, the tutor can ask the player to rank them before moving. Code grades the ranking with FR-21's exchange result for each capture and a Stockfish check (FR-17). When the two disagree (a pin, an in-between check, a hanging piece elsewhere), the tutor explains why the count alone was misleading. *Added by A4, 2026-11-15.* | BR-2, BR-3 |

### 3.6 Transparency support

*Added by A7, 2026-11-16.* These serve the client dashboard (BR-6), which lives in its own repo. The response shapes below are contracts between the two repos.

| ID | Requirement | Source |
|---|---|---|
| FR-26 | `GET /api/health` reports the commit the server is running, so an outside consumer can confirm which deploy is live. When no commit is known (local runs), it says so instead of failing. (#58) | BR-6 |
| FR-27 | A guided demo plays a short game on a given app URL in a browser and records it as video: opening moves that stay legal whatever the bot replies, then a mistake **chosen by Stockfish from the actual position** (loses about 2 pawns or more; FR-10 applies: never hard-coded, never chosen by Claude), then the tutor's question, Hint and Show me. Captions are fixed text. It is not part of the test suite. (#59) | BR-6 |
| FR-28 | Games started by the demo are marked as demo games on the server. The marker needs a secret (IR-10), so a player cannot set it by accident. Usage reporting shows demo games and their Claude spend apart from real usage. (#64) Starting a demo game never ends a player's game in progress, and starting a player game never ends a demo game; each only ends games of its own kind. (#71) | BR-6, BR-4, NFR-14 |
| FR-29 | `GET /ops/daily-stats` returns counts for a day: games started, tutor replies, tutor latency p50 and p95, errors by category, and Claude spend from the usage ledger (NFR-5), with demo usage reported separately (FR-28). It requires a shared secret (IR-10). (#60) | BR-6, BR-4 |
| FR-30 | The demo has several scenarios (at least London as White and KID as Black, with different kinds of mistake) chosen by date or explicitly. (#62) | BR-6 |
| FR-31 | `GET /ops/events?date=` returns that day's events from a fixed list of codes, each with a timestamp and numeric or ID fields only, demo events marked (FR-28). It requires the shared secret (IR-10). (#82) *Added by A9, 2026-11-17.* | BR-6 |

## 4. Non-functional requirements

| ID | Requirement | Source |
|---|---|---|
| NFR-1 **Responsiveness** | A visible "tutor is thinking" signal appears within 200 ms of a key moment being detected. A tutor progress event (for example "Checking Nf3…") arrives within 1 s. The validated tutor reply arrives in ≤ 6 s at p50 and ≤ 12 s at p95. *These targets are provisional and get adjusted after the first measurements. Amended by A1, 2026-11-07.* | BR-1 |
| NFR-2 **Engine latency** | A single `analyze_position` call returns in ≤ 1 s at the default depth on the development machine (an M-series Mac). | BR-1 |
| NFR-3 **Bot latency** | The bot replies within 2 s, excluding any artificial "thinking" delay. | BR-1 |
| NFR-4 **Monthly cost** | Total Claude API spend stays under **$25/month** (target), with a **$30/month hard spend limit** set in the Console. | BR-4 |
| NFR-5 **Cost visibility** | Every API response's token usage (input, output, cache creation, cache read) is recorded and summed per game and per month. | BR-4 |
| NFR-6 **Factual accuracy** | 100% of the moves the tutor mentions are legal in the position it is talking about. 100% of the evaluations it quotes match a tool result from that turn. Checked by the eval suite (NFR-10). | BR-3 |
| NFR-7 **Pedagogy** | In ≥ 90% of graded eval cases, the tutor's first message at a key moment doesn't reveal the best move. | BR-2 |
| NFR-8 **Output contract** | Every tutor reply matches a versioned schema (for example `{ speak, kind, message, hint, reveal, arrows[] }`) and is validated when it arrives. A reply that fails validation follows a defined failure path (retry once, then show a generic "couldn't analyze this one" message) and never shows unvalidated output. | BR-3 |
| NFR-9 **Degradation** | If the Claude API is unavailable, rate-limited, or out of budget, sparring games keep working without coaching and the UI tells the player why. | BR-1, BR-4 |
| NFR-10 **Regression gate** | Prompts, tool schemas, and eval sets are stored in the repository and versioned. Every change to them goes through the eval suite before it is merged. | BR-3 |
| NFR-11 **Fair play** | The app does not read positions from other sites, offers no browser extension or overlay, and makes no attempt to import a game in progress. | BR-5 |
| NFR-12 **Secrets** | The API key is never committed. It comes only from a runtime environment variable or a credential helper. | BR-3 |
| NFR-13 **Portability** | Runs locally with a single command. All configuration (model ID, thresholds, rating band) comes from versioned config plus environment variables, so the app can be deployed later without code changes. | BR-3 |
| NFR-14 **Game survival** | A game in progress, with the tutor's messages and chat, survives a page refresh, a server restart and a redeploy. Every move and tutor message is saved before it is acknowledged; on startup the server resumes games still in progress instead of abandoning them. The game's address (`/games/<id>`) reopens it. While the server can't be reached, the UI says it is reconnecting and keeps retrying, and it offers a new game only when the server says the game doesn't exist. *Added by A5, 2026-11-15.* | BR-1 |
| NFR-15 **Operational privacy** | Anything the app exposes for the dashboard (FR-26, FR-29, FR-31) holds versions, counts and events from a fixed list of codes: no log lines, no free text, no PGN or FEN, no chat text, nothing a player typed. *Added by A7, 2026-11-16; amended by A9, 2026-11-17.* | BR-6, BR-5 |
| NFR-16 **Change and incident visibility** | Every merged PR carries a one-sentence client note in plain language, checked by CI (#61). Every production incident gets an issue with the `incident` label and four plain sections: what happened, who was affected, what was done, what prevents a repeat (#65). *Added by A7, 2026-11-16.* | BR-6 |
| NFR-17 **Log content** | Logs never contain secrets, chat text or anything a player typed. Game IDs and UCI moves are allowed. NFR-15 still governs what the dashboard gets; the logs (IR-11) are private to the developer. (#81) *Added by A8, 2026-11-28.* | BR-3, BR-5 |
| NFR-18 **Requirement catalog** | `docs/glossary.json` holds the client wording for every FR, NFR and dashboard event code (`config/ops-events.json`), or a reason it is excluded. It is written by a person, never generated. CI checks it against `docs/requirements.md` and the event-code list, and fails on a missing, stale or duplicate entry (#83). Each requirement's entry records a fingerprint of the requirement text its wording was reviewed against, and CI also fails when that text has changed since, until a person re-reads the wording and re-stamps it (#110). *Added by A10, 2026-11-19; amended by A12, 2026-11-28.* | BR-6 |

## 5. Infrastructure requirements

These follow from the functional requirements plus the proposed architecture: a TypeScript monorepo with a React front end, a Node back end, Stockfish, and the Anthropic SDK.

| ID | Requirement | Source |
|---|---|---|
| IR-1 | Node.js LTS and pnpm. The exact versions are pinned in the repo. | NFR-13 |
| IR-2 | Stockfish runs as an npm (WebAssembly) dependency pinned in the lockfile. A native binary can be used instead through `STOCKFISH_PATH`. Both sit behind one `Engine` interface. | FR-16, FR-17, NFR-2 |
| IR-3 | One Stockfish process per active game, with analysis requests queued one at a time (UCI handles one search at a time per process). | FR-6, NFR-2 |
| IR-4 | A Claude API key with enough rate limit headroom (requests per minute, input and output tokens per minute) for a single user. Expected peak: about 3 requests in a burst per key moment. | FR-8, NFR-1 |
| IR-5 | Responses stream from the back end to the browser (SSE or WebSocket). | NFR-1 |
| IR-6 | Prompt caching on the stable prefix: tool definitions, then the system prompt, then the repertoire context. Changing content (game state, move history) goes last. | NFR-4 |
| IR-7 | Local persistent storage (a single SQLite file) for games, the usage ledger, and a cache of Lichess explorer responses. | FR-5, NFR-5, FR-18 |
| IR-8 | Outbound HTTPS access to the Lichess explorer API, authenticated with a personal token (`LICHESS_TOKEN`, a runtime secret), with responses cached and respecting Lichess's rate limits. | FR-2, FR-18, NFR-12 |
| IR-9 | The model ID is set per environment in versioned config and pinned to an exact model ID. | NFR-10, NFR-13 |
| IR-10 | Dashboard secrets: `OPS_STATS_TOKEN` (FR-29) and `DEMO_TOKEN` (FR-28) are runtime environment variables on the server; a feature whose secret is unset is off. A push to `main` sends a `repository_dispatch` with the merged commit to the dashboard repo, using a token stored only in Actions secrets (#63). The merge ping also carries the glossary: the dashboard repo mirrors `docs/glossary.json` at the merged commit (NFR-18). *Added by A7, 2026-11-16; amended by A10, 2026-11-19.* | FR-28, FR-29, NFR-12, NFR-16, NFR-18 |
| IR-11 | App logs ship to Grafana Cloud Logs (Loki) from inside the server, through a pino transport. The endpoint, user and token (`GRAFANA_LOKI_URL`, `GRAFANA_LOKI_USER`, `GRAFANA_LOKI_TOKEN`) are runtime environment variables on Render (NFR-12); if any is unset, nothing is sent. A failure to ship never stops the server. (#81) *Added by A8, 2026-11-28.* | NFR-12, NFR-13, NFR-17 |

## 6. Constraints and assumptions

- **Model behavior.** On Opus 5.5 and Sonnet 5.5, forcing a tool call (`tool_choice` set to `any` or `tool`) returns a 400 error. The tutor uses `tool_choice: auto` plus prompt instructions and `strict: true` tool schemas. The structured reply in NFR-8 uses structured outputs.
- **Model lifecycle.** The pinned model will eventually be deprecated. The operations phase includes watching deprecation notices and migrating: run the eval on the new model first, change the pin through review, then deploy.
- **Untrusted content.** Lichess data and pasted PGN/FEN are third-party data. They reach the model only inside `tool_result` blocks or clearly tagged data blocks, never as instructions.
- **Session hygiene.** One game is one tutor session. Anything that must last beyond the game (repertoire, player profile) lives in app state and is added to the prompt on purpose.
- **Retries.** The Anthropic SDK retries transient failures twice by default. The app adds no retry loop of its own on top of that.
- **Constraint (confirmed 2026-11-07).** The Lichess explorer API rejects anonymous requests (HTTP 401). The app authenticates with a personal Lichess API token with no permissions, read from the `LICHESS_TOKEN` environment variable. Verified in spike 002.
- **Assumption.** A Chess.com rating of about 1000 corresponds to roughly the 1200–1400 band on Lichess. The band is configurable (Q-2).

## 7. Out of scope (v1)

- Multiple users and player accounts (the architecture shouldn't rule them out). *Amended by A7, 2026-11-16:* the app is deployed on Render, and its only access control is the shared secrets of IR-10.
- Importing and reviewing Chess.com games after they're played. This is a strong candidate for v2.
- Opening drills and spaced repetition, including calculation drills built from the player's past games (v2, decided 2026-11-15).
- Voice, mobile-native apps, and running a Maia (human-like engine) model locally.

## 8. Open questions

| ID | Question |
|---|---|
| Q-1 | **Resolved 2026-11-07** ([spike 002](spikes/002-lichess-explorer-auth.md)): a personal token with no permissions works. Rate limits aren't published, so the client sends one request at a time and backs off on a 429. |
| Q-2 | **Resolved 2026-11-07:** Lichess bands 1200 and 1400, blitz and rapid (`config/tutor.json` `bot.explorerRatings`). Lichess ratings run roughly 300–400 above Chess.com, so this matches the player's ~1000 Chess.com opponents. |
| Q-3 | ~~Which tutor model, Opus 5.5 or Sonnet 5.5?~~ **Resolved 2026-11-08: Sonnet 5.5 at effort medium** (evals: `docs/evals/2026-11-08-q3-model-choice.md`). |
| Q-4 | **Resolved 2026-11-07** (#13, PR #18): London against …d5, …Nf6 and …c5; KID Classical, against the London, and against the Fianchetto; 8–9 moves deep. Stored as one PGN game per line in `repertoire/london.pgn` and `repertoire/kid.pgn`. |
| Q-5 | **Resolved 2026-11-07** (#5, PR #19): Stockfish at UCI_Elo 1400 once the position has fewer than 20 explorer games (`config/tutor.json` `bot.outOfBookElo`, `bot.minGames`). |

## 9. Traceability matrix

| Business | Functional | Non-functional | Infrastructure |
|---|---|---|---|
| BR-1 Handle deviations | FR-1–6, 9, 11, 13, 14, 18, 19, 20, 24, 25 | NFR-1, 2, 3, 9, 14 | IR-2, 3, 5, 7, 8 |
| BR-2 Build understanding | FR-4, 7, 8, 12, 21–25 | NFR-7 | — |
| BR-3 Claude + engine, exam prep | FR-10, 15–19, 21, 23 | NFR-6, 8, 10, 12, 13, 17 | IR-1, 2, 6, 9, 11 |
| BR-4 Cost | FR-6, 7, 28, 29 | NFR-4, 5, 9 | IR-4, 6 |
| BR-5 Fair play | — | NFR-11, 15, 17 | — |
| BR-6 Client transparency | FR-26–31 | NFR-15, 16, 18 | IR-10 |
