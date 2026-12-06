import { and, eq } from "drizzle-orm";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { db } from "@/lib/db/client";
import { actions, agents } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";

/** The action, if it belongs to the caller's workspace; 404 otherwise. */
export async function requireAction(actionId: string) {
  const workspace = await getWorkspaceContext();
  const [entry] = await db
    .select({ action: actions })
    .from(actions)
    .innerJoin(agents, eq(agents.id, actions.agentId))
    .where(and(eq(actions.id, actionId), eq(agents.workspaceId, workspace.workspaceId)))
    .limit(1);
  if (!entry) throw new AppError("ACTION_NOT_FOUND", "Action not found.", 404);
  return { action: entry.action, workspaceId: workspace.workspaceId };
}
