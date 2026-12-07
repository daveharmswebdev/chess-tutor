import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import type { TutorRequest } from "../src/contract.ts";
import { createTutorSession } from "../src/index.ts";
import { deps, endTurnMsg, fakeClient, fenAfter, toolUseMsg, usage } from "./helpers.ts";

// #9, NFR-5: an ask that throws unexpectedly still reports the tokens it was billed for.

const HISTORY = ["d2d4", "d7d5"];
const FEN = fenAfter(HISTORY);
const REQUEST: TutorRequest = { kind: "hint", fen: FEN, history: HISTORY };
/** buildEvidence cannot read this request: run() throws before its first API call. */
const BROKEN_REQUEST = { ...REQUEST, history: null } as unknown as TutorRequest;
const REPLY = {
  schemaVersion: 1,
  kind: "hint",
  message: "Which of your pieces would like to come out next?",
  reveal: null,
  revealMove: null,
  arrows: [],
};
const ZERO = { requests: 0, inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 };

type Usage = ReturnType<typeof usage>;

function toolMsg(u: Usage, input: Record<string, unknown> = { fen: FEN }, name = "analyze_position") {
  return { ...toolUseMsg([{ name, input }]), usage: u } as Anthropic.Message;
}

/** A billed response with a null content block: converting it for the history (toParam) throws. */
function nullBlockMsg(u: Usage) {
  return { ...endTurnMsg(REPLY), content: [null], usage: u } as unknown as Anthropic.Message;
}

/** A billed tool call whose `move` is valid JSON that String() cannot convert: toolLabel throws. */
function badLabelMsg(u: Usage) {
  return toolMsg(u, { fen: FEN, move: { toString: 1, valueOf: 1 } }, "evaluate_move");
}

function session(script: Anthropic.Message[]) {
  const { client, calls } = fakeClient(script);
  const s = createTutorSession(deps({ client }), { playerColor: "w", playerProfile: "About 1000." });
  return { s, calls };
}

const noop = () => {};
const UNEXPECTED = {
  ok: false,
  reason: "api_unavailable",
  message: expect.stringMatching(/^The tutor could not reach the Claude API\. \(TypeError: .+\)$/),
  ms: expect.any(Number),
};

describe("TutorSession.ask: usage of an ask that throws unexpectedly (#9, NFR-5)", () => {
  it.each([
    ["toParam", nullBlockMsg],
    ["toolLabel", badLabelMsg],
  ])("after one response (%s throws): reports that response's usage", async (_where, bad) => {
    const { s, calls } = session([bad(usage(101, 52, 303, 404))]);
    expect(await s.ask(REQUEST, noop)).toEqual({
      ...UNEXPECTED,
      usage: { requests: 1, inputTokens: 101, outputTokens: 52, cacheReadInputTokens: 303, cacheCreationInputTokens: 404 },
    });
    expect(calls).toHaveLength(1);
  });

  it("after two responses: reports the sum of both", async () => {
    const { s, calls } = session([toolMsg(usage(100, 20, 3000, 400)), nullBlockMsg(usage(7, 5, 11, 13))]);
    expect(await s.ask(REQUEST, noop)).toEqual({
      ...UNEXPECTED,
      usage: { requests: 2, inputTokens: 107, outputTokens: 25, cacheReadInputTokens: 3011, cacheCreationInputTokens: 413 },
    });
    expect(calls).toHaveLength(2);
  });

  it("before any response: reports zeros", async () => {
    const { s, calls } = session([]);
    expect(await s.ask(BROKEN_REQUEST, noop)).toEqual({ ...UNEXPECTED, usage: ZERO });
    expect(calls).toHaveLength(0);
  });

  it("a throw before any response does not report the previous ask's usage", async () => {
    const { s } = session([endTurnMsg(REPLY, usage(1, 2, 3, 4))]);
    expect((await s.ask(REQUEST, noop)).ok).toBe(true);
    expect(await s.ask(BROKEN_REQUEST, noop)).toEqual({ ...UNEXPECTED, usage: ZERO });
  });

  it.each(["in turn", "queued"])("the next ask (%s) succeeds with only its own usage and no turn from the failed one", async (order) => {
    const { s, calls } = session([
      toolMsg(usage(100, 20, 3000, 400)),
      nullBlockMsg(usage(7, 5, 11, 13)),
      endTurnMsg(REPLY, usage(1, 2, 3, 4)),
    ]);
    const first = s.ask(REQUEST, noop);
    if (order === "in turn") await first;
    const second = await s.ask(REQUEST, noop);
    expect(second).toMatchObject({
      ok: true,
      usage: { requests: 1, inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 3, cacheCreationInputTokens: 4 },
    });
    expect(calls).toHaveLength(3);
    expect(calls[2]!.params.messages).toEqual(calls[0]!.params.messages);
    // The later ask leaves the failed outcome's total alone.
    expect((await first).usage).toEqual({ requests: 2, inputTokens: 107, outputTokens: 25, cacheReadInputTokens: 3011, cacheCreationInputTokens: 413 });
  });
});
