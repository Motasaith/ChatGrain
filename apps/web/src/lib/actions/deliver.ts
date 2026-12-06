import { and, eq, lt, sql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { actions, webhookDeliveries } from "@/lib/db/schema";
import { logger } from "@/lib/observability/logger";
import { safeFetch } from "@/lib/security/public-url";
import { decryptSecret } from "@/lib/security/secrets";
import { signWebhook } from "./signature";

/** Wait after attempt 1, 2, ... before trying again. Six attempts in all. */
const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 3_600_000, 12 * 3_600_000];
export const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;
/** A claimed row is leased for this long, so a crashed worker's rows come back. */
const LEASE_MS = 2 * 60_000;

export function nextRetryDelay(attempts: number) {
  return attempts >= MAX_ATTEMPTS ? null : RETRY_DELAYS_MS[attempts - 1] ?? null;
}

export type SendResult = { ok: boolean; status: number | null; error: string | null };

/** Sends one signed POST. Customer URLs go through safeFetch (no private addresses). */
export async function sendWebhook({
  url,
  secret,
  deliveryId,
  event,
  payload,
}: {
  url: string;
  secret: string | null;
  deliveryId: string;
  event: string;
  payload: unknown;
}): Promise<SendResult> {
  const body = JSON.stringify(payload);
  const timestamp = Math.floor(Date.now() / 1000);
  try {
    const { response } = await safeFetch(url, {
      method: "POST",
      body,
      redirect: "manual",
      timeoutMs: 10_000,
      maxBytes: 64_000,
      headers: {
        "content-type": "application/json",
        accept: "*/*",
        "user-agent": "ChatGrain-Webhooks/1.0",
        "x-chatgrain-event": event,
        "x-chatgrain-delivery": deliveryId,
        "x-chatgrain-timestamp": String(timestamp),
        ...(secret ? { "x-chatgrain-signature": signWebhook(secret, timestamp, body) } : {}),
      },
    });
    const ok = response.status >= 200 && response.status < 300;
    return { ok, status: response.status, error: ok ? null : `Receiver answered ${response.status}` };
  } catch (error) {
    return { ok: false, status: null, error: (error instanceof Error ? error.message : "Request failed").slice(0, 300) };
  }
}

let lastCleanup = 0;

/**
 * Sends the deliveries that are due. Called by the worker on its own timer,
 * so a long crawl does not hold webhooks back. Rows are claimed with
 * FOR UPDATE SKIP LOCKED and a lease, so two workers never send the same one.
 */
export async function deliverDueWebhooks(limit = 20) {
  const claimed = await db.execute<{ id: string }>(sql`
    update webhook_deliveries
    set next_attempt_at = now() + make_interval(secs => ${LEASE_MS / 1000})
    where id in (
      select id from webhook_deliveries
      where status = 'pending' and next_attempt_at <= now()
      order by next_attempt_at
      limit ${limit}
      for update skip locked
    )
    returning id
  `);
  let sent = 0;
  for (const { id } of claimed) {
    const [row] = await db
      .select({ delivery: webhookDeliveries, config: actions.config, enabled: actions.enabled })
      .from(webhookDeliveries)
      .innerJoin(actions, eq(actions.id, webhookDeliveries.actionId))
      .where(eq(webhookDeliveries.id, id))
      .limit(1);
    if (!row) continue;
    const config = (row.config ?? {}) as { url?: string; secretEncrypted?: string };
    if (!row.enabled || !config.url) {
      await db
        .update(webhookDeliveries)
        .set({ status: "failed", lastError: "The webhook action was disabled or has no URL." })
        .where(eq(webhookDeliveries.id, id));
      continue;
    }
    const result = await sendWebhook({
      url: config.url,
      secret: decryptSecret(config.secretEncrypted),
      deliveryId: id,
      event: row.delivery.event,
      payload: row.delivery.payload,
    });
    const attempts = row.delivery.attempts + 1;
    const retryIn = result.ok ? null : nextRetryDelay(attempts);
    await db
      .update(webhookDeliveries)
      .set({
        attempts,
        lastStatusCode: result.status,
        lastError: result.error,
        status: result.ok ? "delivered" : retryIn === null ? "failed" : "pending",
        deliveredAt: result.ok ? new Date() : null,
        nextAttemptAt: retryIn === null ? new Date() : new Date(Date.now() + retryIn),
      })
      .where(eq(webhookDeliveries.id, id));
    if (result.ok) sent += 1;
    else logger.info({ deliveryId: id, attempts, status: result.status }, "Webhook delivery failed");
  }

  // History is kept 30 days, for the dashboard's delivery list.
  if (Date.now() - lastCleanup > 3_600_000) {
    lastCleanup = Date.now();
    await db
      .delete(webhookDeliveries)
      .where(and(lt(webhookDeliveries.createdAt, sql`now() - interval '30 days'`), sql`${webhookDeliveries.status} <> 'pending'`));
  }
  return { claimed: claimed.length, sent };
}
