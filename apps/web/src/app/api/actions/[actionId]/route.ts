import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { publicActionConfig, rotatedWebhookSecret, storedActionConfig } from "@/lib/actions/config";
import { db } from "@/lib/db/client";
import { actions } from "@/lib/db/schema";
import { requireAction } from "@/lib/actions/access";
import { errorResponse, readJson } from "@/lib/http/errors";

const schema = z
  .object({
    name: z.string().trim().min(2).max(80),
    description: z.string().trim().max(500),
    enabled: z.boolean(),
    config: z.unknown(),
    rotateSecret: z.boolean(),
  })
  .partial();

export async function PATCH(request: Request, { params }: { params: Promise<{ actionId: string }> }) {
  const requestId = crypto.randomUUID();
  try {
    const { actionId } = await params;
    const { action: current } = await requireAction(actionId, { manage: true });
    const input = schema.parse(await readJson(request));
    const previous = (current.config ?? {}) as Record<string, unknown>;
    let config: Record<string, unknown> | undefined;
    let newSecret: string | undefined;
    if (input.config !== undefined) {
      ({ config, newSecret } = storedActionConfig(current.type, input.config, previous));
    }
    if (input.rotateSecret && current.type === "webhook") {
      ({ config, newSecret } = rotatedWebhookSecret(config ?? previous));
    }
    const [entry] = await db
      .update(actions)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        ...(config ? { config } : {}),
        updatedAt: new Date(),
      })
      .where(eq(actions.id, actionId))
      .returning();
    return NextResponse.json({
      data: { ...entry, config: publicActionConfig(entry.type, entry.config) },
      ...(newSecret ? { secret: newSecret } : {}),
      requestId,
    });
  } catch (error) { return errorResponse(error, requestId); }
}

export async function DELETE(_: Request, { params }: { params: Promise<{ actionId: string }> }) {
  const requestId = crypto.randomUUID();
  try {
    const { actionId } = await params;
    await requireAction(actionId, { manage: true });
    await db.delete(actions).where(eq(actions.id, actionId));
    return new NextResponse(null, { status: 204 });
  } catch (error) { return errorResponse(error, requestId); }
}
