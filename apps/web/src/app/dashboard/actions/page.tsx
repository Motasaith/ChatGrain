import { desc, eq } from "drizzle-orm";
import { ActionManager } from "@/components/app/action-manager";
import { publicActionConfig } from "@/lib/actions/config";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { db } from "@/lib/db/client";
import { actions, agents } from "@/lib/db/schema";

export default async function ActionsPage() {
  const workspace = await getWorkspaceContext();
  const agentList = await db.select({ id: agents.id, name: agents.name }).from(agents).where(eq(agents.workspaceId, workspace.workspaceId));
  const rows = await db
    .select({
      id: actions.id,
      name: actions.name,
      description: actions.description,
      type: actions.type,
      enabled: actions.enabled,
      config: actions.config,
      agentId: actions.agentId,
      agentName: agents.name,
    })
    .from(actions)
    .innerJoin(agents, eq(agents.id, actions.agentId))
    .where(eq(agents.workspaceId, workspace.workspaceId))
    .orderBy(desc(actions.updatedAt));
  // Secrets (webhook signing secret, API header values) never reach the browser.
  const list = rows.map((row) => ({ ...row, config: publicActionConfig(row.type, row.config) }));
  return <ActionManager agents={agentList} initialActions={list} />;
}
