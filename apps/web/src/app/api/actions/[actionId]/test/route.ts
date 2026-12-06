import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAction } from "@/lib/actions/access";
import type { CustomApiConfig } from "@/lib/actions/config";
import { callCustomApi, cleanParameters } from "@/lib/actions/custom-api";
import { sendWebhook } from "@/lib/actions/deliver";
import { db } from "@/lib/db/client";
import { webhookDeliveries } from "@/lib/db/schema";
import { AppError, errorResponse, readJson } from "@/lib/http/errors";
import { rateLimit } from "@/lib/http/rate-limit";
import { decryptSecret } from "@/lib/security/secrets";

const schema = z.object({ parameters: z.record(z.string(), z.string().max(200)).default({}) });

/**
 * "Send test event" for a webhook, "Test call" for a custom API. Runs now,
 * not through the queue, so the dashboard can show the result at once.
 */
export async function POST(request: Request, { params }: { params: Promise<{ actionId: string }> }) {
  const requestId = crypto.randomUUID();
  try {
    const { actionId } = await params;
    const { action, workspaceId } = await requireAction(actionId, { manage: true });
    rateLimit(`action-test:${actionId}`, 10, 60_000);
    // Per workspace too, so many actions cannot turn this into a request relay.
    rateLimit(`action-test-workspace:${workspaceId}`, 30, 60_000);
    const input = schema.parse(await readJson(request).catch(() => ({})));
    const config = (action.config ?? {}) as Record<string, unknown>;

    if (action.type === "webhook") {
      if (typeof config.url !== "string") throw new AppError("NO_URL", "Save a URL first.", 400);
      const payload = {
        event: "action.test",
        createdAt: new Date().toISOString(),
        data: { message: "This is a test event from ChatGrain." },
      };
      const [row] = await db
        .insert(webhookDeliveries)
        .values({ actionId: action.id, workspaceId, event: "action.test", payload, status: "sending" })
        .returning({ id: webhookDeliveries.id });
      const result = await sendWebhook({
        url: config.url,
        secret: decryptSecret(config.secretEncrypted as string | undefined),
        deliveryId: row.id,
        event: "action.test",
        payload,
      });
      await db
        .update(webhookDeliveries)
        .set({
          attempts: 1,
          status: result.ok ? "delivered" : "failed",
          lastStatusCode: result.status,
          lastError: result.error,
          deliveredAt: result.ok ? new Date() : null,
        })
        .where(eq(webhookDeliveries.id, row.id));
      return NextResponse.json({ data: result, requestId });
    }

    if (action.type === "custom_api") {
      const apiConfig = config as unknown as CustomApiConfig;
      const result = await callCustomApi(apiConfig, cleanParameters(apiConfig, input.parameters));
      return NextResponse.json({
        data: { ok: result.ok, status: result.status, error: result.error, preview: result.text.slice(0, 2_000) },
        requestId,
      });
    }
    throw new AppError("NOT_TESTABLE", "Only webhooks and custom APIs can be tested.", 400);
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
