import {
  APIConnectionError,
  APIError,
  APIUserAbortError,
  AuthenticationError,
  InternalServerError,
  PermissionDeniedError,
  RateLimitError,
} from "@anthropic-ai/sdk";
import type { TutorFailureReason } from "./contract.ts";

/** How the API's message starts when a spend limit set in the Console (organization or workspace) is reached. */
const CONSOLE_SPEND_LIMIT = /^You have reached your specified (workspace )?API usage limits/;

/**
 * True when Anthropic refused the call over money (#9, NFR-9). An `error` event inside a stream
 * has no HTTP status, so there the body's error type stands in for it.
 *  - The tier's monthly cap: a 429 with its own error code.
 *  - Billing: a 402, which has no SDK class.
 *  - A Console spend limit: a 400 with no error code. The message is the only signal the API
 *    gives, so this is the one place that matches on it.
 */
function isSpendLimit(err: APIError): boolean {
  const is = (status: number, type: APIError["type"]) =>
    err.status === status || (err.status === undefined && err.type === type);
  if (is(429, "rate_limit_error")) return err.errorCode === "enforced_spend_limit_reached";
  if (is(402, "billing_error")) return true;
  return is(400, "invalid_request_error") && CONSOLE_SPEND_LIMIT.test(err.apiMessage ?? "");
}

/**
 * Maps an SDK error to a failure reason by type (architecture §3.5), falling back to the HTTP
 * status for a plain APIError. Anything unexpected (another 400, a bug) is "api_unavailable": the
 * tutor is off for this request, the game goes on. The detail is the SDK's message, which
 * never contains the key.
 */
export function classifyError(err: unknown): { reason: TutorFailureReason; detail: string } {
  const detail = err instanceof Error ? err.message.slice(0, 200) : String(err);
  if (err instanceof APIUserAbortError) return { reason: "api_unavailable", detail: "aborted" };
  if (err instanceof AuthenticationError || err instanceof PermissionDeniedError) return { reason: "auth", detail };
  // Before RateLimitError: the tier's cap is a RateLimitError too.
  if (err instanceof APIError && isSpendLimit(err)) return { reason: "spend_limit", detail };
  if (err instanceof RateLimitError) return { reason: "rate_limited", detail };
  if (err instanceof APIConnectionError || err instanceof InternalServerError) return { reason: "api_unavailable", detail };
  if (err instanceof APIError) {
    if (err.status === 401 || err.status === 403) return { reason: "auth", detail };
    if (err.status === 429) return { reason: "rate_limited", detail };
  }
  return { reason: "api_unavailable", detail };
}
