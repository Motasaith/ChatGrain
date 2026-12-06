import { desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { CREATABLE_ACTION_TYPES, publicActionConfig, storedActionConfig } from "@/lib/actions/config";
import { requireAgent } from "@/lib/agents/access";
import { requireActionManager } from "@/lib/actions/access";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { db } from "@/lib/db/client";
import { actions, agents } from "@/lib/db/schema";
import { errorResponse, readJson } from "@/lib/http/errors";

const schema = z.object({
  agentId: z.uuid(),
  name: z.string().trim().min(2).max(80),
  // Lead forms and human handoff are built into every chatbot; only these
  // types do something an action has to configure.
  type: z.enum(CREATABLE_ACTION_TYPES),
  description: z.string().trim().max(500).default(""),
  config: z.unknown(),
});

export async function GET() {
  const requestId = crypto.randomUUID();
  try {
    const workspace = await getWorkspaceContext();
    const list = await db.select({ action: actions, agentName: agents.name }).from(actions).innerJoin(agents, eq(agents.id, actions.agentId)).where(eq(agents.workspaceId, workspace.workspaceId)).orderBy(desc(actions.updatedAt));
    return NextResponse.json({
      data: list.map(({ action, agentName }) => ({ ...action, config: publicActionConfig(action.type, action.config), agentName })),
      requestId,
    });
  } catch (error) { return errorResponse(error, requestId); }
}

export async function POST(request: Request) {
  const requestId = crypto.randomUUID();
  try {
    await requireActionManager();
    const input = schema.parse(await readJson(request));
    await requireAgent(input.agentId);
    const { config, newSecret } = storedActionConfig(input.type, input.config);
    const [entry] = await db.insert(actions).values({ ...input, config }).returning();
    return NextResponse.json(
      {
        data: { ...entry, config: publicActionConfig(entry.type, entry.config) },
        // Shown once by the dashboard; it cannot be read again.
        ...(newSecret ? { secret: newSecret } : {}),
        requestId,
      },
      { status: 201 },
    );
  } catch (error) { return errorResponse(error, requestId); }
}
