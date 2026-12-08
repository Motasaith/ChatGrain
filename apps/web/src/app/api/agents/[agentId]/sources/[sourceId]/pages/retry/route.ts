import { and, eq, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { requireAgent } from "@/lib/agents/access";
import { isRetryableInventoryRow } from "@/lib/crawl/sweep";
import { db } from "@/lib/db/client";
import { agents, crawlJobs, crawlPages, sources } from "@/lib/db/schema";
import { AppError, errorResponse } from "@/lib/http/errors";

type Context = {
  params: Promise<{ agentId: string; sourceId: string }>;
};

/**
 * Tries again only the pages whose last attempt failed.
 *
 * A full re-sync to pick up three pages that timed out re-reads the whole
 * site, which on a slow host is how they timed out in the first place. This
 * queues a job over just those pages, and it deletes nothing.
 */
export async function POST(_: Request, context: Context) {
  const requestId = crypto.randomUUID();
  try {
    const { agentId, sourceId } = await context.params;
    await requireAgent(agentId);
    const [source] = await db
      .select({ id: sources.id, type: sources.type })
      .from(sources)
      .where(and(eq(sources.id, sourceId), eq(sources.agentId, agentId)))
      .limit(1);
    if (!source) throw new AppError("SOURCE_NOT_FOUND", "Source not found.", 404);

    const [active] = await db
      .select()
      .from(crawlJobs)
      .where(
        and(
          eq(crawlJobs.sourceId, sourceId),
          sql`${crawlJobs.status} in ('queued', 'awaiting_review', 'running')`,
        ),
      )
      .limit(1);
    if (active) {
      return NextResponse.json(
        { data: { job: active, alreadyRunning: true, retrying: 0 }, requestId },
        { status: 202 },
      );
    }

    const rows = await db
      .select({ outcome: crawlPages.outcome, reason: crawlPages.reason, selected: crawlPages.selected })
      .from(crawlPages)
      .where(
        and(
          eq(crawlPages.sourceId, sourceId),
          sql`${crawlPages.outcome} in ('failed', 'blocked')`,
        ),
      );
    const retrying = rows.filter(isRetryableInventoryRow).length;
    if (!retrying) {
      throw new AppError("NOTHING_TO_RETRY", "No pages failed on the last sync.", 409);
    }

    const [job] = await db.transaction(async (tx) => {
      await tx
        .update(sources)
        .set({ status: "pending", errorCode: null, errorMessage: null, updatedAt: new Date() })
        .where(eq(sources.id, sourceId));
      await tx.update(agents).set({ status: "training", updatedAt: new Date() }).where(eq(agents.id, agentId));
      return tx
        .insert(crawlJobs)
        .values({
          sourceId,
          scope: "failed",
          // The page list is already known; there is nothing to discover or
          // review.
          discoveredAt: new Date(),
          autoApprove: true,
        })
        .returning();
    });
    return NextResponse.json({ data: { job, retrying }, requestId }, { status: 202 });
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
