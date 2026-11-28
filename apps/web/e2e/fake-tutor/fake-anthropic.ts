// A fake Claude Messages API for e2e only (#75: FR-7, FR-8, FR-24). playwright.config.ts starts it
// (fake-tutor/main.ts) and points the API server's Anthropic SDK at it with ANTHROPIC_BASE_URL and
// a dummy ANTHROPIC_API_KEY, so the tutor's real tool loop runs with no Claude call and no cost.
// Nothing else starts it, and it listens on 127.0.0.1 only.
//
// It reads the tutor's request as packages/tutor builds it (session.ts, request.ts, schema.ts) and
// picks a scripted reply from the request alone, never from hidden test state:
// - a <key_moment> turn: a reply of the moment's kind at once. revealMove is the key-moment data's
//   own move (best for player_blunder / missed_win, refutation for punish_opponent), none for
//   opponent_left_book;
// - a <hint_request> turn: an analyze_position tool call for the request's FEN; then, with that
//   tool result, a hint whose revealMove is the result's best move (real Stockfish, FR-10).
// The scripted text names no move and quotes no evaluation, and `evals` is empty, so every reply
// passes the tutor's schema and claims check (FR-10). Anything it does not recognise (another
// path, a non-streamed or differently shaped request, a correction turn, a failed tool, a new
// kind) gets a 4xx with the reason, so a change to the tutor's request fails a test instead of
// hanging. Assumes the reply format of TutorDraft at schemaVersion 1 (schema.ts).
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

export const FAKE_API_KEY = "e2e-fake";
export const FAKE_TUTOR_PORT = 3102;

type Kind = "opponent_left_book" | "player_blunder" | "missed_win" | "punish_opponent" | "hint";
const MOMENT_KINDS = new Set<string>(["opponent_left_book", "player_blunder", "missed_win", "punish_opponent"]);

/** The question text per kind, as the panel shows it. No moves, squares or numbers (FR-10). */
export const FAKE_MESSAGES: Record<Kind, string> = {
  opponent_left_book: "Your opponent has left your opening book. Which of your pieces wants to come out first?",
  player_blunder: "That move gives something away. Take it back and look again: what can your opponent do now?",
  missed_win: "There was something stronger here. Take it back and look for the most forcing move.",
  punish_opponent: "Your opponent's last move was a mistake. What does it leave undefended?",
  hint: "Look at your least active piece. Where would it do more?",
};

/** The held answer per kind (shown by "Show me" or a wrong try). */
export const FAKE_REVEALS: Record<Kind, string> = {
  opponent_left_book: "Bring out the pieces of your usual setup before you think about attacking.",
  player_blunder: "The engine's move keeps everything protected; the board shows it.",
  missed_win: "The engine's move was the forcing one; the board shows it.",
  punish_opponent: "The engine's move takes advantage of it; the board shows it.",
  hint: "The engine's move improves your position the most; the board shows it.",
};

export interface SseEvent {
  event: string;
  data: unknown;
}
export type FakeResult = { status: number; json: unknown } | { status: 200; events: SseEvent[] };

class Refused extends Error {}

function refuse(message: string): never {
  throw new Refused(message);
}

function errorBody(type: string, message: string) {
  return { type: "error", error: { type, message: `e2e fake Messages API: ${message}` } };
}

type Block = { type?: unknown; text?: unknown; id?: unknown; name?: unknown; input?: unknown; tool_use_id?: unknown; content?: unknown; is_error?: unknown };
type Msg = { role?: unknown; content?: unknown };

function blocksOf(m: Msg | undefined): Block[] {
  if (!m) return [];
  if (typeof m.content === "string") return [{ type: "text", text: m.content }];
  return Array.isArray(m.content) ? (m.content as Block[]) : [];
}

const TAGGED = /^<(key_moment|hint_request)>\n([\s\S]*)\n<\/\1>$/;

/** The tagged request data in a user turn, or null when the turn has none. */
function taggedRequest(m: Msg): { tag: string; data: Record<string, unknown> } | null {
  if (m.role !== "user") return null;
  for (const b of blocksOf(m)) {
    if (b.type !== "text" || typeof b.text !== "string") continue;
    const t = TAGGED.exec(b.text);
    if (!t) continue;
    try {
      const data: unknown = JSON.parse(t[2]!);
      if (data && typeof data === "object") return { tag: t[1]!, data: data as Record<string, unknown> };
    } catch {
      refuse(`the <${t[1]}> data is not JSON`);
    }
    refuse(`the <${t[1]}> data is not an object`);
  }
  return null;
}

function uciOf(pair: unknown): string | null {
  const uci = (pair as { uci?: unknown } | null)?.uci;
  return typeof uci === "string" ? uci : null;
}

function finalReply(kind: Kind, revealMove: string | null) {
  return { schemaVersion: 1, kind, message: FAKE_MESSAGES[kind], reveal: FAKE_REVEALS[kind], revealMove, arrows: [], evals: [] };
}

function keyMomentReply(data: Record<string, unknown>) {
  const kind = data["kind"];
  if (typeof kind !== "string" || !MOMENT_KINDS.has(kind)) refuse(`unknown key-moment kind ${JSON.stringify(kind)}`);
  const moment = (data["moment"] ?? {}) as Record<string, unknown>;
  switch (kind as Exclude<Kind, "hint">) {
    case "player_blunder":
      return finalReply("player_blunder", uciOf(moment["best"]));
    case "missed_win":
      return finalReply("missed_win", uciOf(moment["best"]));
    case "punish_opponent":
      return finalReply("punish_opponent", uciOf(moment["refutation"]));
    case "opponent_left_book":
      return finalReply("opponent_left_book", null);
  }
}

let toolIds = 0;

/**
 * The reply for one POST /v1/messages body: a stream of events, or a 4xx. Pure apart from the
 * tool_use ids.
 */
export function handleMessages(body: unknown): FakeResult {
  try {
    return { status: 200, events: replyEvents(body) };
  } catch (e) {
    if (e instanceof Refused) return { status: 400, json: errorBody("invalid_request_error", e.message) };
    throw e;
  }
}

function replyEvents(raw: unknown): SseEvent[] {
  if (!raw || typeof raw !== "object") refuse("the body is not a JSON object");
  const body = raw as Record<string, unknown>;
  if (typeof body["model"] !== "string") refuse("no model");
  if (body["stream"] !== true) refuse("only streamed requests are scripted (the tutor uses messages.stream)");
  const format = (body["output_config"] as { format?: { type?: unknown; schema?: { properties?: Record<string, unknown> } } } | undefined)?.format;
  const props = format?.schema?.properties;
  if (format?.type !== "json_schema" || !props || !["message", "reveal", "revealMove", "evals"].every((p) => p in props)) {
    refuse("output_config.format is not the tutor reply schema this fake scripts (TutorDraft, schemaVersion 1)");
  }
  const messages = body["messages"];
  if (!Array.isArray(messages) || messages.length === 0) refuse("no messages");
  const model = body["model"] as string;
  const toolNames = new Set(
    (Array.isArray(body["tools"]) ? (body["tools"] as { name?: unknown }[]) : []).map((t) => t.name).filter((n) => typeof n === "string"),
  );

  const last = messages.at(-1) as Msg;
  if (last.role !== "user") refuse("the last turn is not the user's");
  const request = taggedRequest(last);
  if (request?.tag === "key_moment") return textMessage(model, keyMomentReply(request.data));
  if (request?.tag === "hint_request") {
    if (!toolNames.has("analyze_position")) refuse("the request offers no analyze_position tool");
    const fen = request.data["fen"];
    if (typeof fen !== "string") refuse("the <hint_request> has no fen");
    return toolUseMessage(model, "analyze_position", { fen });
  }

  // A tool result: the answer to this fake's analyze_position call for the latest hint request.
  const results = blocksOf(last).filter((b) => b.type === "tool_result");
  if (results.length === 0) {
    const text = blocksOf(last).find((b) => b.type === "text")?.text;
    refuse(`unrecognised user turn ${JSON.stringify(String(text ?? "").slice(0, 160))}`);
  }
  if (results.length !== 1) refuse(`expected one tool_result, got ${results.length}`);
  const result = results[0]!;
  const call = blocksOf(messages.at(-2) as Msg | undefined).find((b) => b.type === "tool_use" && b.id === result.tool_use_id);
  if (!call || call.name !== "analyze_position") refuse("the tool_result answers no analyze_position call of this fake");
  const origin = [...messages].reverse().map((m) => taggedRequest(m as Msg)).find((r) => r !== null);
  if (origin?.tag !== "hint_request") refuse("a tool result outside a hint request");
  if (result.is_error === true) refuse(`analyze_position failed: ${String(result.content).slice(0, 160)}`);
  const content = typeof result.content === "string" ? result.content : blocksOf({ content: result.content }).map((b) => String(b.text ?? "")).join("");
  let analysis: { lines?: { moves?: unknown[] }[] };
  try {
    analysis = JSON.parse(content) as typeof analysis;
  } catch {
    refuse("the analyze_position result is not JSON");
  }
  const best = uciOf(analysis.lines?.[0]?.moves?.[0]);
  if (best === null) refuse("the analyze_position result has no best move");
  return textMessage(model, finalReply("hint", best));
}

function messageStart(model: string): SseEvent {
  return {
    event: "message_start",
    data: {
      type: "message_start",
      message: {
        id: `msg_e2e_${++toolIds}`,
        type: "message",
        role: "assistant",
        model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 100, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
      },
    },
  };
}

function ending(stopReason: "end_turn" | "tool_use", outputTokens: number): SseEvent[] {
  return [
    { event: "content_block_stop", data: { type: "content_block_stop", index: 0 } },
    {
      event: "message_delta",
      data: { type: "message_delta", delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: outputTokens } },
    },
    { event: "message_stop", data: { type: "message_stop" } },
  ];
}

function textMessage(model: string, reply: object): SseEvent[] {
  const text = JSON.stringify(reply);
  return [
    messageStart(model),
    { event: "content_block_start", data: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } } },
    { event: "content_block_delta", data: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } } },
    ...ending("end_turn", 50),
  ];
}

function toolUseMessage(model: string, name: string, input: object): SseEvent[] {
  const id = `toolu_e2e_${++toolIds}`;
  return [
    messageStart(model),
    { event: "content_block_start", data: { type: "content_block_start", index: 0, content_block: { type: "tool_use", id, name, input: {} } } },
    { event: "content_block_delta", data: { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) } } },
    ...ending("tool_use", 20),
  ];
}

function sendJson(res: ServerResponse, status: number, json: unknown): void {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(json));
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

/** The HTTP server: POST /v1/messages with the fake key, and GET /health for Playwright. */
export function createFakeAnthropic(): Server {
  return createServer((req, res) => {
    void (async () => {
      const path = new URL(req.url ?? "/", "http://fake").pathname;
      if (req.method === "GET" && path === "/health") return sendJson(res, 200, { ok: true });
      if (req.method !== "POST" || path !== "/v1/messages") {
        return sendJson(res, 404, errorBody("not_found_error", `no route ${req.method} ${path}`));
      }
      // The installed SDK (1.6) sends the key as "Authorization: Bearer"; older ones used x-api-key.
      if (req.headers["x-api-key"] !== FAKE_API_KEY && req.headers["authorization"] !== `Bearer ${FAKE_API_KEY}`) {
        return sendJson(res, 401, errorBody("authentication_error", "only the e2e fake key is accepted"));
      }
      let body: unknown;
      try {
        body = JSON.parse(await readBody(req));
      } catch {
        return sendJson(res, 400, errorBody("invalid_request_error", "the body is not JSON"));
      }
      const result = handleMessages(body);
      if (!("events" in result)) {
        console.error(`[fake-anthropic] ${result.status} ${JSON.stringify(result.json)}`);
        return sendJson(res, result.status, result.json);
      }
      res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache", "request-id": "req_e2e_fake" });
      for (const e of result.events) res.write(`event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`);
      res.end();
    })().catch((err: unknown) => {
      console.error("[fake-anthropic] internal error", err);
      if (!res.headersSent) sendJson(res, 500, errorBody("api_error", String(err)));
      else res.end();
    });
  });
}
