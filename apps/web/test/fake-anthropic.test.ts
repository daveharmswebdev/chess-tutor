// The e2e fake of the Claude Messages API (#75: FR-7, FR-8, FR-24). It answers the tutor's tool
// loop with scripted replies picked from the request itself, streams them the way the SDK reads
// them, and refuses anything it does not recognise with a 4xx, so a change to the tutor's
// request shows up as a failing test, not a hang. No real API call is made here or in e2e.
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FAKE_API_KEY, FAKE_MESSAGES, createFakeAnthropic, handleMessages } from "../e2e/fake-tutor/fake-anthropic.ts";

const AFTER_E4_E5 = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2";
const AFTER_QH5 = "rnbqkbnr/pppp1ppp/8/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR b KQkq - 1 2";

/** The output_config the tutor sends at base (packages/tutor/src/session.ts and schema.ts). */
const OUTPUT_CONFIG = {
  effort: "medium",
  format: { type: "json_schema", schema: { type: "object", properties: { message: {}, reveal: {}, revealMove: {}, evals: {} } } },
};
const TOOLS = [{ name: "analyze_position" }, { name: "evaluate_move" }, { name: "opening_explorer" }, { name: "get_repertoire_context" }];

function body(messages: unknown[], extra: Record<string, unknown> = {}) {
  return { model: "claude-test", max_tokens: 16000, stream: true, tools: TOOLS, output_config: OUTPUT_CONFIG, messages, ...extra };
}
const userText = (text: string) => ({ role: "user", content: [{ type: "text", text }] });
const keyMoment = (data: Record<string, unknown>) => userText(`<key_moment>\n${JSON.stringify(data)}\n</key_moment>`);
const hintRequest = (fen: string) => userText(`<hint_request>\n${JSON.stringify({ fen, side_to_move: "white", player_color: "white", history: [] })}\n</hint_request>`);

const BLUNDER = keyMoment({
  kind: "player_blunder",
  fen: AFTER_QH5,
  side_to_move: "black",
  player_color: "white",
  attempt_fen: AFTER_E4_E5,
  moment: { played: { san: "Qh5", uci: "d1h5" }, cp_loss: 180, best: { san: "Nf3", uci: "g1f3" } },
  history: [],
});

/** The final JSON text of a scripted reply, or the tool_use blocks. */
function blocks(result: ReturnType<typeof handleMessages>) {
  if (!("events" in result)) throw new Error(`expected a stream, got ${result.status}: ${JSON.stringify(result.json)}`);
  const starts = result.events.filter((e) => e.event === "content_block_start").map((e) => (e.data as { content_block: { type: string } }).content_block);
  const text = result.events
    .filter((e) => e.event === "content_block_delta")
    .map((e) => (e.data as { delta: { type: string; text?: string; partial_json?: string } }).delta)
    .map((d) => d.text ?? d.partial_json ?? "")
    .join("");
  const stop = result.events.find((e) => e.event === "message_delta")?.data as { delta: { stop_reason: string } };
  return { starts, text, stop: stop.delta.stop_reason, names: result.events.map((e) => e.event) };
}

describe("fake Messages API: scripted replies (#75)", () => {
  it("answers a key moment with a valid reply of that kind whose revealMove is the moment's best move", () => {
    const out = blocks(handleMessages(body([BLUNDER])));
    expect(out.names).toEqual([
      "message_start",
      "content_block_start",
      "content_block_delta",
      "content_block_stop",
      "message_delta",
      "message_stop",
    ]);
    expect(out.stop).toBe("end_turn");
    const reply = JSON.parse(out.text);
    expect(reply).toEqual({
      schemaVersion: 1,
      kind: "player_blunder",
      message: FAKE_MESSAGES.player_blunder,
      reveal: expect.any(String),
      revealMove: "g1f3",
      arrows: [],
      evals: [],
    });
  });

  it("uses the refutation for punish_opponent and no move for opponent_left_book", () => {
    const punish = keyMoment({ kind: "punish_opponent", fen: AFTER_E4_E5, attempt_fen: AFTER_E4_E5, moment: { opponent_move: { san: "e5", uci: "e7e5" }, refutation: { san: "Nf3", uci: "g1f3" }, gain_cp: 200 } });
    expect(JSON.parse(blocks(handleMessages(body([punish]))).text)).toMatchObject({ kind: "punish_opponent", revealMove: "g1f3" });
    const book = keyMoment({ kind: "opponent_left_book", fen: AFTER_E4_E5, attempt_fen: AFTER_E4_E5, moment: { line: "x", expected: [], played: { san: "e5", uci: "e7e5" } } });
    expect(JSON.parse(blocks(handleMessages(body([book]))).text)).toMatchObject({ kind: "opponent_left_book", revealMove: null });
  });

  it("answers a hint with an analyze_position call, then reveals the engine's best move from the tool result", () => {
    const first = blocks(handleMessages(body([hintRequest(AFTER_E4_E5)])));
    expect(first.stop).toBe("tool_use");
    expect(first.starts).toEqual([{ type: "tool_use", id: expect.any(String), name: "analyze_position", input: {} }]);
    expect(JSON.parse(first.text)).toEqual({ fen: AFTER_E4_E5 });

    const id = (first.starts[0] as unknown as { id: string }).id;
    const result = { fen: AFTER_E4_E5, lines: [{ rank: 1, eval_cp: 40, mate_in: null, moves: [{ san: "Nf3", uci: "g1f3" }, { san: "Nc6", uci: "b8c6" }] }] };
    const second = blocks(
      handleMessages(
        body([
          hintRequest(AFTER_E4_E5),
          { role: "assistant", content: [{ type: "tool_use", id, name: "analyze_position", input: { fen: AFTER_E4_E5 } }] },
          { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: JSON.stringify(result) }] },
        ]),
      ),
    );
    expect(second.stop).toBe("end_turn");
    expect(JSON.parse(second.text)).toMatchObject({ kind: "hint", message: FAKE_MESSAGES.hint, revealMove: "g1f3", evals: [] });
  });

  it("picks the reply from the latest request in a conversation that already has earlier turns", () => {
    const earlier = [BLUNDER, { role: "assistant", content: [{ type: "text", text: "{}" }] }];
    const out = blocks(handleMessages(body([...earlier, hintRequest(AFTER_E4_E5)])));
    expect(out.stop).toBe("tool_use");
  });
});

describe("fake Messages API: anything else is refused with a 4xx (#75)", () => {
  const refused = (b: unknown) => {
    const r = handleMessages(b);
    expect("events" in r, JSON.stringify(r)).toBe(false);
    if ("events" in r) return;
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(r.status).toBeLessThan(500);
    expect(r.json).toMatchObject({ type: "error", error: { type: "invalid_request_error", message: expect.any(String) } });
  };

  it("refuses a body that is not a streamed tutor request", () => {
    refused(null);
    refused({ messages: [BLUNDER] });
    refused(body([BLUNDER], { stream: false }));
    refused(body([BLUNDER], { output_config: { effort: "medium" } }));
  });

  it("refuses an unrecognised last turn: plain text, a correction turn, an unknown tool, a failed tool", () => {
    refused(body([userText("hello")]));
    refused(body([BLUNDER, { role: "assistant", content: [{ type: "text", text: "{}" }] }, userText("Your last reply was not accepted: x")]));
    refused(body([keyMoment({ kind: "brand_new_kind", fen: AFTER_E4_E5, attempt_fen: AFTER_E4_E5, moment: {} })]));
    const toolTurn = (content: string, isError: boolean) =>
      body([
        hintRequest(AFTER_E4_E5),
        { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "analyze_position", input: { fen: AFTER_E4_E5 } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content, ...(isError ? { is_error: true } : {}) }] },
      ]);
    refused(toolTurn("engine failed", true));
    refused(toolTurn(JSON.stringify({ lines: [] }), false));
    refused(body([hintRequest(AFTER_E4_E5)], { tools: [] }));
  });
});

describe("fake Messages API: over HTTP (#75)", () => {
  const server = createFakeAnthropic();
  let base = "";
  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const post = (path: string, payload: unknown, key = FAKE_API_KEY, header: "x-api-key" | "authorization" = "authorization") =>
    fetch(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", [header]: header === "authorization" ? `Bearer ${key}` : key, "anthropic-version": "2023-06-01" },
      body: typeof payload === "string" ? payload : JSON.stringify(payload),
    });

  it("streams a scripted reply as server-sent events", async () => {
    const res = await post("/v1/messages", body([BLUNDER]));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^text\/event-stream/);
    const text = await res.text();
    expect(text).toMatch(/^event: message_start\ndata: \{/);
    expect(text).toContain("event: message_stop\n");
    // The SDK sends the key as a bearer token; x-api-key is accepted too.
    expect((await post("/v1/messages", body([BLUNDER]), FAKE_API_KEY, "x-api-key")).status).toBe(200);
  });

  it("refuses other paths, bad JSON, unknown requests and any other API key", async () => {
    expect((await fetch(`${base}/v1/models`)).status).toBe(404);
    expect((await post("/v1/complete", body([BLUNDER]))).status).toBe(404);
    expect((await post("/v1/messages", "{not json")).status).toBe(400);
    const unknown = await post("/v1/messages", body([userText("hello")]));
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toMatchObject({ type: "error", error: { type: "invalid_request_error" } });
    expect((await post("/v1/messages", body([BLUNDER]), "not-the-fake-key")).status).toBe(401);
    expect((await post("/v1/messages", body([BLUNDER]), "not-the-fake-key", "x-api-key")).status).toBe(401);
  });

  it("answers GET /health for Playwright's start-up check", async () => {
    expect((await fetch(`${base}/health`)).status).toBe(200);
  });
});
