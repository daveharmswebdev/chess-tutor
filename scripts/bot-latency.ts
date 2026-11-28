/**
 * Times the bot's replies on a running server (NFR-3: the bot replies within 2 s; #87).
 *
 *   pnpm bot:latency [-- --base URL] [-- --strength S] [-- --moves N] [-- --color w|b]
 *
 * Plays one demo game (DEMO_TOKEN from the environment, sent as x-demo-token, so it counts as a
 * demo game, FR-28) with random legal player moves. For each one it times how long it takes from
 * sending the move to receiving the bot's `bot_move` event on the game's SSE stream. Then it resigns.
 * The times include the network round trip; the script measures and prints that separately.
 * Defaults: base https://chess-tutor-hyb9.onrender.com, strength 1400, 30 moves, White.
 * Loads .env via `node --env-file-if-exists=.env` (see package.json). Never prints the token.
 */
import { createRequire } from "node:module";

const require = createRequire(new URL("../packages/chess-core/package.json", import.meta.url));
const { Chess } = require("chess.js") as typeof import("chess.js");

interface Args { base: string; strength: number; moves: number; color: "w" | "b" }

function parseArgs(argv: string[]): Args {
  const a = argv.filter((x) => x !== "--");
  const out: Args = { base: "https://chess-tutor-hyb9.onrender.com", strength: 1400, moves: 30, color: "w" };
  for (let i = 0; i < a.length; i += 2) {
    const [flag, value] = [a[i], a[i + 1] ?? ""];
    if (flag === "--base") out.base = value.replace(/\/$/, "");
    else if (flag === "--strength") out.strength = Number(value);
    else if (flag === "--moves") out.moves = Number(value);
    else if (flag === "--color" && (value === "w" || value === "b")) out.color = value;
    else throw new Error(`unknown or bad argument ${flag} ${value}`);
  }
  return out;
}

interface MoveView { uci: string }
interface GameView { id: string; fen: string; moves: MoveView[]; status: string; botThinking: boolean }

/** Reads the SSE stream and hands each parsed event to `onEvent`. */
async function listen(url: string, onEvent: (type: string, data: unknown) => void, signal: AbortSignal) {
  const res = await fetch(url, { headers: { accept: "text/event-stream" }, signal });
  if (!res.ok || !res.body) throw new Error(`events stream: HTTP ${res.status}`);
  const decoder = new TextDecoder();
  let buf = "";
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    buf += decoder.decode(chunk, { stream: true });
    let end: number;
    while ((end = buf.indexOf("\n\n")) !== -1) {
      const block = buf.slice(0, end);
      buf = buf.slice(end + 2);
      const type = /^event: (.*)$/m.exec(block)?.[1];
      const data = /^data: (.*)$/m.exec(block)?.[1];
      if (type && data) onEvent(type, JSON.parse(data));
    }
  }
}

function pct(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))]!;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const token = process.env["DEMO_TOKEN"]?.trim();
  if (!token) throw new Error("DEMO_TOKEN is not set (put it in .env)");

  const rtts: number[] = [];
  for (let i = 0; i < 5; i++) {
    const t = performance.now();
    const r = await fetch(`${args.base}/api/health`);
    await r.text();
    rtts.push(performance.now() - t);
  }
  const health = await (await fetch(`${args.base}/api/health`)).json() as { commit?: string | null };

  const created = await fetch(`${args.base}/api/games`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-demo-token": token },
    body: JSON.stringify({ playerColor: args.color, strength: args.strength }),
  });
  if (created.status !== 201 && created.status !== 200) throw new Error(`new game: HTTP ${created.status} ${await created.text()}`);
  const game = await created.json() as GameView;

  const ac = new AbortController();
  let waiter: ((g: GameView) => void) | null = null;
  let ended = false;
  const stream = listen(`${args.base}/api/games/${game.id}/events`, (type, data) => {
    if (type === "bot_move") waiter?.((data as { game: GameView }).game);
    if (type === "game_over") ended = true;
  }, ac.signal).catch((err: unknown) => { if (!ac.signal.aborted) console.error("stream:", err); });

  const nextBotMove = () => new Promise<GameView>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("no bot_move within 30 s")), 30_000);
    waiter = (g) => { clearTimeout(timer); waiter = null; resolve(g); };
  });

  let fen = game.fen;
  if (args.color === "b") fen = (await (game.botThinking ? nextBotMove() : Promise.resolve(game))).fen;

  const times: number[] = [];
  for (let n = 0; n < args.moves && !ended; n++) {
    const chess = new Chess(fen);
    if (chess.isGameOver()) break;
    const legal = chess.moves({ verbose: true });
    const m = legal[Math.floor(Math.random() * legal.length)]!;
    const uci = m.from + m.to + (m.promotion ?? "");
    const reply = nextBotMove();
    const t = performance.now();
    const posted = await fetch(`${args.base}/api/games/${game.id}/moves`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ uci }),
    });
    if (!posted.ok) throw new Error(`move ${uci}: HTTP ${posted.status} ${await posted.text()}`);
    const after = await posted.json() as GameView;
    if (after.status !== "playing") break;
    const g = await reply;
    const ms = performance.now() - t;
    times.push(ms);
    console.log(`move ${String(n + 1).padStart(2)}: ${uci.padEnd(5)} -> ${g.moves.at(-1)!.uci.padEnd(5)} ${Math.round(ms)} ms`);
    fen = g.fen;
    if (g.status !== "playing") break;
  }

  await fetch(`${args.base}/api/games/${game.id}/resign`, { method: "POST" }).catch(() => {});
  ac.abort();
  await stream;

  const s = [...times].sort((a, b) => a - b);
  const rtt = [...rtts].sort((a, b) => a - b)[2]!;
  const over = times.filter((t) => t - rtt > 2000).length;
  console.log(`\nserver commit ${health.commit ?? "unknown"}, strength ${args.strength}, ${times.length} bot replies`);
  console.log(`round trip (median of 5 health calls): ${Math.round(rtt)} ms`);
  if (s.length > 0) {
    console.log(`bot reply incl. round trip: p50 ${Math.round(pct(s, 50))} ms, p95 ${Math.round(pct(s, 95))} ms, max ${Math.round(s.at(-1)!)} ms`);
    console.log(`over 2 s after subtracting the round trip (NFR-3): ${over} of ${times.length}`);
  }
}

main().catch((err: unknown) => { console.error(err instanceof Error ? err.message : err); process.exit(1); });
