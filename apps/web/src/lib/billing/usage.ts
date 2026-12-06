import { and, count, eq, gte, sql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import {
  agents,
  conversations,
  documents,
  messages,
  sources,
  workspaces,
} from "@/lib/db/schema";
import { CONTENT_UNIT_CHARS } from "@/lib/site/pricing";
import {
  effectivePlan,
  monthStart,
  usageShare,
  WARNING_SHARE,
  type EffectivePlan,
} from "./plan";

export type UsageMeter = {
  used: number;
  limit: number;
  share: number;
  warning: boolean;
  reached: boolean;
};

export type WorkspaceUsage = EffectivePlan & {
  replies: UsageMeter;
  chatbots: UsageMeter;
  contentUnits: UsageMeter;
  members: UsageMeter;
};

function meter(used: number, limit: number): UsageMeter {
  const share = usageShare(used, limit);
  return {
    used,
    limit,
    share,
    warning: share >= WARNING_SHARE,
    reached: used >= limit,
  };
}

async function workspacePlan(workspaceId: string) {
  const [row] = await db
    .select({ plan: workspaces.plan, trialEndsAt: workspaces.trialEndsAt })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1);
  return effectivePlan(row ?? { plan: "free", trialEndsAt: null });
}

/** AI replies delivered to visitors since the first of this month (UTC). */
export async function repliesThisMonth(workspaceId: string) {
  const [row] = await db
    .select({ value: count() })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .innerJoin(agents, eq(agents.id, conversations.agentId))
    .where(
      and(
        eq(agents.workspaceId, workspaceId),
        eq(messages.billable, true),
        gte(messages.createdAt, monthStart()),
      ),
    );
  return Number(row?.value ?? 0);
}

export async function workspaceUsage(
  workspaceId: string,
): Promise<WorkspaceUsage> {
  const [plan, replies, [chatbotRow], [contentRow]] = await Promise.all([
    workspacePlan(workspaceId),
    repliesThisMonth(workspaceId),
    db
      .select({ value: count() })
      .from(agents)
      .where(eq(agents.workspaceId, workspaceId)),
    db
      .select({
        // A unit is up to CONTENT_UNIT_CHARS cleaned characters, per page, so
        // a short page is still one unit.
        value: sql<number>`coalesce(sum(greatest(1, ceil(${documents.characterCount}::numeric / ${CONTENT_UNIT_CHARS}))), 0)::int`,
      })
      .from(documents)
      .innerJoin(sources, eq(sources.id, documents.sourceId))
      .innerJoin(agents, eq(agents.id, sources.agentId))
      .where(eq(agents.workspaceId, workspaceId)),
  ]);
  return {
    ...plan,
    replies: meter(replies, plan.plan.replies),
    chatbots: meter(Number(chatbotRow?.value ?? 0), plan.plan.chatbots),
    contentUnits: meter(Number(contentRow?.value ?? 0), plan.plan.contentUnits),
    // Team invitations have not launched, so every workspace has its owner.
    members: meter(1, plan.plan.members),
  };
}

type QuotaCache = { at: number; exhausted: boolean };
const quotaCache = new Map<string, QuotaCache>();
const QUOTA_CACHE_MS = 30_000;

/**
 * Whether a workspace has used its monthly AI replies.
 *
 * Asked on every visitor message, so the answer is cached for half a minute
 * per workspace: a busy widget can overshoot the cap by a few replies, which
 * costs far less than a count query in front of every answer.
 */
export async function replyAllowanceExhausted(workspaceId: string) {
  const cached = quotaCache.get(workspaceId);
  if (cached && Date.now() - cached.at < QUOTA_CACHE_MS) {
    return cached.exhausted;
  }
  try {
    const [plan, used] = await Promise.all([
      workspacePlan(workspaceId),
      repliesThisMonth(workspaceId),
    ]);
    const exhausted = used >= plan.plan.replies;
    quotaCache.set(workspaceId, { at: Date.now(), exhausted });
    return exhausted;
  } catch {
    // Never take a customer's chat down because the counter failed.
    return false;
  }
}
