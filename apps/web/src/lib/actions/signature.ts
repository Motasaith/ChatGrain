import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Webhook signatures, so a receiver can check a request came from ChatGrain
 * and was not replayed: HMAC-SHA256 over "<timestamp>.<body>" with the
 * action's secret, sent as `X-ChatGrain-Signature: sha256=<hex>` next to
 * `X-ChatGrain-Timestamp` (Unix seconds).
 */
export function signWebhook(secret: string, timestamp: number, body: string) {
  return `sha256=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;
}

/** The receiver's side, kept here so the docs and tests use the same code. */
export function verifyWebhook(
  secret: string,
  timestamp: number,
  body: string,
  signature: string,
  { toleranceSeconds = 300, now = Date.now() } = {},
) {
  if (Math.abs(now / 1000 - timestamp) > toleranceSeconds) return false;
  const expected = Buffer.from(signWebhook(secret, timestamp, body));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
