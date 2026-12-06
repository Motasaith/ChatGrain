import { workspaceUsage } from "@/lib/billing/usage";
import { desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { defaultAgentSystemPrompt } from "@/lib/agents/default-prompt";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { db } from "@/lib/db/client";
import { agents, crawlJobs, sources } from "@/lib/db/schema";
import { AppError, errorResponse, readJson } from "@/lib/http/errors";
import { recordAudit } from "@/lib/observability/audit";
import { validatePublicUrl } from "@/lib/security/public-url";
import { defaultAllowedDomains } from "@/lib/security/widget-token";
import { enforceCrawlPageLimit } from "@/lib/usage/limits";

const createAgentSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(500).default(""),
  // "example.com" is accepted; validatePublicUrl adds the scheme and checks it.
  websiteUrl: z.string().trim().max(2048).optional(),
  pageLimit: z.number().int().min(1).max(2_147_483_647).default(100),
});

export async function GET() {
  const requestId = crypto.randomUUID();
  try {
    const context = await getWorkspaceContext();
    const list = await db
      .select()
      .from(agents)
      .where(eq(agents.workspaceId, context.workspaceId))
      .orderBy(desc(agents.updatedAt));
    return NextResponse.json({ data: list, requestId });
  } catch (error) {
    return errorResponse(error, requestId);
  }
}

export async function POST(request: Request) {
  const requestId = crypto.randomUUID();
  try {
    const input = createAgentSchema.parse(await readJson(request));
    const context = await getWorkspaceContext();
    // Over the plan's chatbot count, existing chatbots keep working and only
    // a new one is refused. Administrators are not limited.
    if (!context.isAdmin) {
      const usage = await workspaceUsage(context.workspaceId);
      if (usage.chatbots.reached) {
        throw new AppError(
          "PLAN_LIMIT_CHATBOTS",
          `Your ${usage.plan.name} plan includes ${usage.chatbots.limit} chatbot${usage.chatbots.limit === 1 ? "" : "s"}. Upgrade your plan or delete one to add another.`,
          403,
        );
      }
    }
    const pageLimit = enforceCrawlPageLimit(
      input.pageLimit,
      context.isAdmin,
      context.workspacePageLimit,
    );
    const websiteUrl = input.websiteUrl
      ? await validatePublicUrl(input.websiteUrl)
      : null;
    const result = await db.transaction(async (tx) => {
      const [agent] = await tx
        .insert(agents)
        .values({
          workspaceId: context.workspaceId,
          name: input.name,
          description: input.description,
          status: websiteUrl ? "training" : "draft",
          // Locked to its own site from the start; the owner can add more
          // domains in the widget settings.
          allowedDomains: websiteUrl ? defaultAllowedDomains(websiteUrl) : [],
          systemPrompt: defaultAgentSystemPrompt({
            agentName: input.name,
            websiteUrl: websiteUrl?.origin,
          }),
          modelProvider: "ollama",
          // Empty is "platform default": it follows the main model set by an admin.
          modelName: null,
        })
        .returning();
      if (!websiteUrl) return { agent, source: null, job: null };

      const root = websiteUrl;
      root.hash = "";
      const [source] = await tx
        .insert(sources)
        .values({
          agentId: agent.id,
          type: "website",
          name: root.hostname.replace(/^www\./, ""),
          rootUrl: root.href,
          pageLimit,
          status: "pending",
        })
        .returning();
      const [job] = await tx
        .insert(crawlJobs)
        .values({ sourceId: source.id })
        .returning();
      return { agent, source, job };
    });
    await recordAudit({
      workspaceId: context.workspaceId,
      actorUserId: context.userId,
      actorEmail: context.email,
      action: "agent.created",
      targetType: "agent",
      targetId: result.agent.id,
      message: `Created agent "${result.agent.name}".`,
      metadata: { websiteUrl: websiteUrl?.href ?? null },
      requestId,
    });
    return NextResponse.json(
      { data: result, requestId },
      { status: 201 },
    );
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
