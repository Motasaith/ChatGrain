import { and, asc, eq } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { actions, agents, messages, webhookDeliveries } from "@/lib/db/schema";
import { logger } from "@/lib/observability/logger";
import type { WebhookEvent } from "./config";

/**
 * Queues an event for every enabled webhook action of a chatbot that listens
 * for it. Only writes rows, so it is cheap inside a request; the worker sends
 * them (lib/actions/deliver.ts). Never throws: a webhook problem must not
 * fail the visitor's request that caused the event.
 */
export async function emitEvent(agentId: string, event: WebhookEvent, data: Record<string, unknown>) {
  try {
    const hooks = await db
      .select({ id: actions.id, config: actions.config, workspaceId: agents.workspaceId, agentName: agents.name })
      .from(actions)
      .innerJoin(agents, eq(agents.id, actions.agentId))
      .where(and(eq(actions.agentId, agentId), eq(actions.type, "webhook"), eq(actions.enabled, true)));
    const listening = hooks.filter((hook) => {
      const events = (hook.config as { events?: unknown })?.events;
      return Array.isArray(events) && events.includes(event);
    });
    if (!listening.length) return 0;
    await db.insert(webhookDeliveries).values(
      listening.map((hook) => ({
        actionId: hook.id,
        workspaceId: hook.workspaceId,
        event,
        payload: {
          event,
          createdAt: new Date().toISOString(),
          agent: { id: agentId, name: hook.agentName },
          data,
        },
      })),
    );
    return listening.length;
  } catch (error) {
    logger.warn({ error, agentId, event }, "Could not queue webhook event");
    return 0;
  }
}

/** The conversation as plain turns, for an event payload. Last 40 messages. */
export async function conversationTranscript(conversationId: string) {
  const rows = await db
    .select({ role: messages.role, content: messages.content, createdAt: messages.createdAt })
    .from(messages)
    .where(eq(messages.conversationId, conversationId))
    .orderBy(asc(messages.createdAt));
  return rows
    .filter((row) => row.role === "user" || row.role === "assistant" || row.role === "operator")
    .slice(-40)
    .map((row) => ({
      role: row.role === "user" ? "visitor" : row.role,
      text: row.content.slice(0, 4_000),
      at: row.createdAt.toISOString(),
    }));
}
