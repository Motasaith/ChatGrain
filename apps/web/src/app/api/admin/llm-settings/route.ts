import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminIdentity } from "@/lib/auth/session";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { errorResponse, readJson } from "@/lib/http/errors";
import {
  availableModels,
  llmSettingsView,
  saveLlmSettings,
} from "@/lib/llm/platform-settings";
import { recordAudit } from "@/lib/observability/audit";

/** A model id as providers write them: "beam", "deepseek-v4.1-flash:1017", "org/model". */
const modelName = z
  .string()
  .trim()
  .max(120)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:/@-]*$/, "That does not look like a model name.")
  .nullable()
  .optional();

const apiKey = z.string().trim().max(500).nullable().optional();

const inputSchema = z.object({
  primaryModel: modelName,
  backupModel: modelName,
  primaryApiKey: apiKey,
  backupApiKey: apiKey,
  clearPrimaryKey: z.boolean().optional(),
  clearBackupKey: z.boolean().optional(),
});

/** The current models, whether keys are set (never the keys), and the model list. */
export async function GET() {
  const requestId = crypto.randomUUID();
  try {
    await requireAdminIdentity();
    const [settings, models] = await Promise.all([llmSettingsView(), availableModels()]);
    return NextResponse.json({ data: { settings, models }, requestId });
  } catch (error) {
    return errorResponse(error, requestId);
  }
}

/** Changes the main or backup model or key. Recorded; the keys are not. */
export async function PUT(request: Request) {
  const requestId = crypto.randomUUID();
  try {
    const identity = await requireAdminIdentity();
    const [context, input] = await Promise.all([
      getWorkspaceContext(),
      readJson(request).then((value) => inputSchema.parse(value)),
    ]);
    const before = await llmSettingsView();
    await saveLlmSettings(input, identity.email);
    const after = await llmSettingsView();
    const changes = [
      before.primary.model !== after.primary.model
        ? `main model ${before.primary.model || "none"} -> ${after.primary.model || "none"}`
        : null,
      before.backup.model !== after.backup.model
        ? `backup model ${before.backup.model || "none"} -> ${after.backup.model || "none"}`
        : null,
      input.clearPrimaryKey ? "main key reset to .env" : input.primaryApiKey?.trim() ? "main key replaced" : null,
      input.clearBackupKey ? "backup key reset to .env" : input.backupApiKey?.trim() ? "backup key replaced" : null,
    ].filter(Boolean);
    await recordAudit({
      actorUserId: context.userId,
      actorEmail: identity.email,
      action: "admin.llm_settings",
      targetType: "system",
      message: changes.length ? `AI models: ${changes.join("; ")}.` : "AI models saved with no change.",
      metadata: { changes },
      requestId,
    });
    return NextResponse.json({ data: { settings: after }, requestId });
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
