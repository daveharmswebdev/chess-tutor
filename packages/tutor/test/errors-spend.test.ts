import Anthropic, { APIConnectionError, APIConnectionTimeoutError, APIError, APIUserAbortError, RateLimitError } from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import type { TutorRequest } from "../src/contract.ts";
import { classifyError } from "../src/errors.ts";
import { createTutorSession } from "../src/index.ts";
import { deps, endTurnMsg, fakeClient, fenAfter } from "./helpers.ts";

/** #9 (NFR-9): a call Anthropic refused over money is "spend_limit", not an outage or a rate limit. */

const ORG_LIMIT = "You have reached your specified API usage limits. You will regain access on 2026-12-01 at 00:00 UTC.";
const WORKSPACE_LIMIT = "You have reached your specified workspace API usage limits. You will regain access on 2026-12-01 at 00:00 UTC.";
const SPEND_CODE = "enforced_spend_limit_reached";

function body(type: string, message: string, code?: string) {
  return { type: "error", error: { type, message, ...(code ? { details: { error_code: code } } : {}) }, request_id: "req_1" };
}

/** The error as APIError.generate builds it from an HTTP status and response body. */
function apiError(status: number, type: string, message: string, code?: string): APIError {
  return APIError.generate(status, body(type, message, code), undefined, new Headers());
}

/** The error as the SDK's SSE reader builds it from an `error` event: no status. */
function midStream(type: string, message: string, code?: string): APIError {
  return new APIError(undefined, body(type, message, code), undefined, new Headers(), type as APIError["type"]);
}

/** A real SDK client whose fetch always answers with `response`: nothing reaches the network. */
function sdkClient(response: () => Response): Anthropic {
  return new Anthropic({ apiKey: "test", baseURL: "http://sdk.invalid", maxRetries: 0, logLevel: "off", fetch: async () => response() });
}
const jsonResponse = (status: number, b: unknown) => () =>
  new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const sseErrorResponse = (b: unknown) => () =>
  new Response(`event: error\ndata: ${JSON.stringify(b)}\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } });

const reason = (err: unknown) => classifyError(err).reason;

describe("classifyError: spend_limit", () => {
  it.each([
    ["organization", ORG_LIMIT],
    ["workspace", WORKSPACE_LIMIT],
  ])("a 400 for the %s's Console spend limit", (_, message) => {
    const err = apiError(400, "invalid_request_error", message);
    expect(classifyError(err)).toEqual({ reason: "spend_limit", detail: err.message.slice(0, 200) });
  });

  it("a 429 with the tier's spend-limit code, whatever its message", () => {
    expect(reason(apiError(429, "rate_limit_error", "Any wording.", SPEND_CODE))).toBe("spend_limit");
  });

  it("the SDK's EnforcedSpendLimitReachedError, though it is a RateLimitError", () => {
    const b = body("rate_limit_error", "Any wording.", SPEND_CODE);
    const err = new Anthropic.EnforcedSpendLimitReachedError(429, b, undefined, new Headers());
    expect(err).toBeInstanceOf(RateLimitError);
    expect(reason(err)).toBe("spend_limit");
  });

  it("a 402 billing error, with or without a readable body", () => {
    expect(reason(apiError(402, "billing_error", "There is a problem with your billing."))).toBe("spend_limit");
    expect(reason(APIError.generate(402, undefined, "Payment Required", new Headers()))).toBe("spend_limit");
  });

  it("the same errors sent mid-stream, where the SDK has no status", () => {
    expect(reason(midStream("invalid_request_error", ORG_LIMIT))).toBe("spend_limit");
    expect(reason(midStream("invalid_request_error", WORKSPACE_LIMIT))).toBe("spend_limit");
    expect(reason(midStream("rate_limit_error", "Any wording.", SPEND_CODE))).toBe("spend_limit");
    expect(reason(midStream("billing_error", "There is a problem with your billing."))).toBe("spend_limit");
  });
});

describe("classifyError: not spend_limit", () => {
  it.each([
    "max_tokens: must be at least 1",
    "messages.0: text says: You have reached your specified API usage limits",
    "Your usage limits do not allow this model.",
    "You have reached your specified team API usage limits.",
    "you have reached your specified api usage limits",
  ])("another 400 stays api_unavailable: %s", (message) => {
    expect(reason(apiError(400, "invalid_request_error", message))).toBe("api_unavailable");
  });

  it("a 400 without a body or with an odd one stays api_unavailable", () => {
    expect(reason(APIError.generate(400, undefined, ORG_LIMIT, new Headers()))).toBe("api_unavailable");
    expect(reason(APIError.generate(400, { error: { message: 5 } }, undefined, new Headers()))).toBe("api_unavailable");
  });

  it("the Console message on another status or type does not count", () => {
    expect(reason(apiError(404, "not_found_error", ORG_LIMIT))).toBe("api_unavailable");
    expect(reason(apiError(429, "rate_limit_error", ORG_LIMIT))).toBe("rate_limited");
    expect(reason(apiError(500, "api_error", ORG_LIMIT))).toBe("api_unavailable");
    expect(reason(midStream("overloaded_error", ORG_LIMIT))).toBe("api_unavailable");
    expect(reason(new Error(ORG_LIMIT))).toBe("api_unavailable");
  });

  it("a plain 429 and one with another code stay rate_limited", () => {
    expect(reason(apiError(429, "rate_limit_error", "This request would exceed your rate limit."))).toBe("rate_limited");
    expect(reason(apiError(429, "rate_limit_error", "Slow down.", "ramp_limit_exceeded"))).toBe("rate_limited");
    expect(reason(apiError(429, "rate_limit_error", `mentions ${SPEND_CODE}`))).toBe("rate_limited");
    const b = body("rate_limit_error", "Slow down.", "ramp_limit_exceeded");
    expect(reason(new Anthropic.RampLimitExceededError(429, b, undefined, new Headers()))).toBe("rate_limited");
  });

  it("auth, 5xx, connection errors and aborts are unchanged", () => {
    expect(reason(apiError(401, "authentication_error", "invalid x-api-key"))).toBe("auth");
    expect(reason(apiError(403, "permission_error", "no access"))).toBe("auth");
    expect(reason(apiError(500, "api_error", "boom"))).toBe("api_unavailable");
    expect(reason(apiError(529, "overloaded_error", "Overloaded"))).toBe("api_unavailable");
    expect(reason(new APIConnectionError({ message: "offline" }))).toBe("api_unavailable");
    expect(reason(new APIConnectionTimeoutError())).toBe("api_unavailable");
    expect(classifyError(new APIUserAbortError())).toEqual({ reason: "api_unavailable", detail: "aborted" });
  });
});

describe("TutorSession.ask: spend_limit", () => {
  const history = ["d2d4", "d7d5"];
  const HINT: TutorRequest = { kind: "hint", fen: fenAfter(history), history };
  const GAME = { playerColor: "w" as const, playerProfile: "About 1000 on Chess.com." };

  it("a spend-limit error comes back ok false with reason spend_limit, and the next ask still works", async () => {
    const reply = { schemaVersion: 1, kind: "hint", message: "Which bishop comes out first?", reveal: null, revealMove: null, arrows: [] };
    const { client } = fakeClient([apiError(400, "invalid_request_error", WORKSPACE_LIMIT), endTurnMsg(reply)]);
    const s = createTutorSession(deps({ client }), GAME);
    expect(await s.ask(HINT, () => {})).toMatchObject({ ok: false, reason: "spend_limit", message: expect.stringMatching(/spend limit/) });
    expect(await s.ask(HINT, () => {})).toMatchObject({ ok: true });
  });

  it.each([
    ["400", jsonResponse(400, body("invalid_request_error", WORKSPACE_LIMIT))],
    ["429 with the code", jsonResponse(429, body("rate_limit_error", "Any wording.", SPEND_CODE))],
    ["402", jsonResponse(402, body("billing_error", "There is a problem with your billing."))],
    ["mid-stream", sseErrorResponse(body("invalid_request_error", WORKSPACE_LIMIT))],
  ])("through the SDK's own response parsing (fake fetch): %s", async (_, response) => {
    const s = createTutorSession(deps({ client: sdkClient(response) }), GAME);
    expect(await s.ask(HINT, () => {})).toMatchObject({ ok: false, reason: "spend_limit" });
  });
});
