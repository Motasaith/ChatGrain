import { desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { requireAction } from "@/lib/actions/access";
import { db } from "@/lib/db/client";
import { webhookDeliveries } from "@/lib/db/schema";
import { errorResponse } from "@/lib/http/errors";

/** The webhook's last 20 deliveries, for the dashboard. Payloads are not returned. */
export async function GET(_: Request, { params }: { params: Promise<{ actionId: string }> }) {
  const requestId = crypto.randomUUID();
  try {
    const { actionId } = await params;
    await requireAction(actionId);
    const rows = await db
      .select({
        id: webhookDeliveries.id,
        event: webhookDeliveries.event,
        status: webhookDeliveries.status,
        attempts: webhookDeliveries.attempts,
        lastStatusCode: webhookDeliveries.lastStatusCode,
        lastError: webhookDeliveries.lastError,
        createdAt: webhookDeliveries.createdAt,
        deliveredAt: webhookDeliveries.deliveredAt,
      })
      .from(webhookDeliveries)
      .where(eq(webhookDeliveries.actionId, actionId))
      .orderBy(desc(webhookDeliveries.createdAt))
      .limit(20);
    return NextResponse.json({ data: rows, requestId });
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
