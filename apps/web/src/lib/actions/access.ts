import { and, eq } from "drizzle-orm";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { db } from "@/lib/db/client";
import { actions, agents } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";

/** Roles that may create, change, test or delete actions. */
const MANAGER_ROLES = new Set(["owner", "admin"]);

/**
 * The caller's workspace, if they may manage actions there. Actions hold API
 * keys and make this server call outside addresses, so a plain member (once
 * team invitations exist) may look at them but not change them.
 */
export async function requireActionManager() {
  const workspace = await getWorkspaceContext();
  if (!MANAGER_ROLES.has(workspace.role)) {
    throw new AppError("FORBIDDEN", "Only workspace owners and admins can change actions.", 403);
  }
  return workspace;
}

/** The action, if it belongs to the caller's workspace; 404 otherwise. */
export async function requireAction(actionId: string, { manage = false }: { manage?: boolean } = {}) {
  const workspace = manage ? await requireActionManager() : await getWorkspaceContext();
  const [entry] = await db
    .select({ action: actions })
    .from(actions)
    .innerJoin(agents, eq(agents.id, actions.agentId))
    .where(and(eq(actions.id, actionId), eq(agents.workspaceId, workspace.workspaceId)))
    .limit(1);
  if (!entry) throw new AppError("ACTION_NOT_FOUND", "Action not found.", 404);
  return { action: entry.action, workspaceId: workspace.workspaceId };
}
