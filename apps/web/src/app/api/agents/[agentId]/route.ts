import { and, eq } from "drizzle-orm";
import { encryptSecret } from "@/lib/security/secrets";
import { NextResponse } from "next/server";
import { planAllowsBrandingRemoval } from "@/lib/billing/plan";
import { z } from "zod";
import { requireAgent } from "@/lib/agents/access";
import { db } from "@/lib/db/client";
import { agents, sources, workspaces } from "@/lib/db/schema";
import { AppError, errorResponse, readJson } from "@/lib/http/errors";
import { recordAudit } from "@/lib/observability/audit";

const updateAgentSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    description: z.string().trim().max(500),
    systemPrompt: z.string().trim().max(8_000),
    welcomeMessage: z.string().trim().min(1).max(1_000),
    fallbackMessage: z.string().trim().min(1).max(1_000),
    primaryColor: z.string().regex(/^#[0-9a-f]{6}$/i),
    logoUrl: z.url().nullable(),
    iconUrl: z.url().nullable(),
    widgetPosition: z.enum(["left", "right"]),
    teaserMessages: z.array(z.string().trim().min(1).max(160)).max(3),
    attentionMessage: z.string().trim().max(80),
    suggestedQuestions: z
      .array(z.string().trim().min(1).max(120))
      .max(4),
    helpCenterEnabled: z.boolean(),
    helpCenterGreeting: z.string().trim().min(1).max(160),
    showBranding: z.boolean(),
    collectFeedback: z.boolean(),
    followUpSuggestions: z.boolean(),
    businessHours: z
      .object({
        timezone: z.string().trim().min(1).max(60),
        days: z
          .array(
            z.array(
              z.object({
                start: z.number().int().min(0).max(1_440),
                end: z.number().int().min(0).max(1_440),
              }),
            ),
          )
          .length(7),
      })
      .nullable(),
    showCitations: z.boolean(),
    strictMode: z.boolean(),
    allowedDomains: z.array(z.string().trim().min(1).max(255)).max(100),
    llmBaseUrl: z.string().trim().max(300).nullable(),
    /** Write-only: sent to set or clear a key, never returned. */
    llmApiKey: z.string().trim().max(300).nullable(),
    modelProvider: z.enum(["extractive", "ollama"]),
    modelName: z.string().trim().max(120).nullable(),
    temperature: z.number().min(0).max(1),
  })
  .partial();

type RouteContext = { params: Promise<{ agentId: string }> };

export async function GET(_: Request, context: RouteContext) {
  const requestId = crypto.randomUUID();
  try {
    const { agentId } = await context.params;
    const { agent } = await requireAgent(agentId);
    const sourceList = await db
      .select()
      .from(sources)
      .where(eq(sources.agentId, agentId));
    return NextResponse.json({
      data: { ...agent, sources: sourceList },
      requestId,
    });
  } catch (error) {
    return errorResponse(error, requestId);
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  const requestId = crypto.randomUUID();
  try {
    const { agentId } = await context.params;
    const { context: workspace } = await requireAgent(agentId);
    const input = updateAgentSchema.parse(await readJson(request));
    // The raw key is handled separately below; it must not reach the column
    // spread, which would store it in plaintext.
    const values = { ...input };
    delete values.llmApiKey;
    // Which model answers, and through whose endpoint, is part of running the
    // service. Dropped rather than refused, so an older dashboard tab that
    // still sends them can save everything else.
    const engineLocked = !workspace.isAdmin;
    if (engineLocked) {
      delete values.llmBaseUrl;
      delete values.modelProvider;
      delete values.modelName;
    }
    if (
      input.showBranding === false &&
      !workspace.isAdmin &&
      !(await brandingRemovalAllowed(workspace.workspaceId))
    ) {
      throw new AppError(
        "PLAN_LIMIT_BRANDING",
        "Removing \"Powered by ChatGrain\" is included in the Scale plan. Upgrade to turn it off.",
        403,
      );
    }
    const [agent] = await db
      .update(agents)
      .set({
        ...values,
        // Encrypted on the way in and dropped from the response, so a
        // customer's key is never readable once saved - not by the dashboard,
        // not by a database dump.
        ...(input.llmApiKey === undefined || engineLocked
          ? {}
          : {
              llmApiKeyEncrypted: input.llmApiKey
                ? encryptSecret(input.llmApiKey)
                : null,
            }),
        updatedAt: new Date(),
      })
      .where(eq(agents.id, agentId))
      .returning();
    await recordAudit({
      workspaceId: workspace.workspaceId,
      actorUserId: workspace.userId,
      actorEmail: workspace.email,
      action: "agent.updated",
      targetType: "agent",
      targetId: agentId,
      message: `Updated agent "${agent.name}".`,
      metadata: { fields: Object.keys(input) },
      requestId,
    });
    return NextResponse.json({ data: agent, requestId });
  } catch (error) {
    return errorResponse(error, requestId);
  }
}

export async function DELETE(_: Request, context: RouteContext) {
  const requestId = crypto.randomUUID();
  try {
    const { agentId } = await context.params;
    const { context: workspace } = await requireAgent(agentId);
    const [deleted] = await db
      .delete(agents)
      .where(
        and(
          eq(agents.id, agentId),
          eq(agents.workspaceId, workspace.workspaceId),
        ),
      )
      .returning({ name: agents.name });
    await recordAudit({
      workspaceId: workspace.workspaceId,
      actorUserId: workspace.userId,
      actorEmail: workspace.email,
      action: "agent.deleted",
      targetType: "agent",
      targetId: agentId,
      message: `Deleted agent "${deleted?.name ?? agentId}".`,
      requestId,
    });
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return errorResponse(error, requestId);
  }
}

async function brandingRemovalAllowed(workspaceId: string) {
  const [row] = await db
    .select({ plan: workspaces.plan, trialEndsAt: workspaces.trialEndsAt })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1);
  return row ? planAllowsBrandingRemoval(row) : false;
}
