import { eq } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { systemState } from "@/lib/db/schema";
import { logger } from "@/lib/observability/logger";
import { decryptSecret, encryptSecret } from "@/lib/security/secrets";
import {
  configuredLlmProviders,
  llmProviders,
  setLlmOverrides,
  type LlmOverrides,
} from "./providers";

/**
 * The main and backup model, and their API keys, chosen on the admin page.
 *
 * They used to live only in the .env file, so switching a model or replacing
 * a key meant editing the server. Stored in `system_state` instead, with the
 * keys encrypted like a customer's own key. Each process (web, worker, voice)
 * reads them at start and every 30 seconds, and copies them into the provider
 * chain, which stays synchronous. Anything not set here keeps the .env value.
 *
 * No `server-only` marker: the worker and the voice gateway import this, and
 * that package throws outside Next.
 */

const KEY = "llm_settings";
const SYNC_MS = 30_000;

type Stored = {
  primaryModel?: string | null;
  backupModel?: string | null;
  primaryApiKey?: string | null;
  backupApiKey?: string | null;
  updatedBy?: string | null;
};

async function readStored(): Promise<{ value: Stored; updatedAt: Date | null }> {
  const [row] = await db
    .select({ value: systemState.value, updatedAt: systemState.updatedAt })
    .from(systemState)
    .where(eq(systemState.key, KEY))
    .limit(1);
  return { value: (row?.value ?? {}) as Stored, updatedAt: row?.updatedAt ?? null };
}

function toOverrides(value: Stored): LlmOverrides {
  return {
    primaryModel: value.primaryModel?.trim() || null,
    backupModel: value.backupModel?.trim() || null,
    primaryApiKey: decryptSecret(value.primaryApiKey),
    backupApiKey: decryptSecret(value.backupApiKey),
  };
}

/** Reads the stored settings into this process's provider chain. */
export async function syncLlmSettings() {
  const { value } = await readStored();
  setLlmOverrides(toOverrides(value));
}

const syncState = globalThis as typeof globalThis & { __chatgrainLlmSync?: boolean };

/** Called once per process at start. A failed read keeps the .env chain. */
export function startLlmSettingsSync() {
  if (syncState.__chatgrainLlmSync) return;
  syncState.__chatgrainLlmSync = true;
  const run = () =>
    syncLlmSettings().catch((error) =>
      logger.warn({ error }, "Could not read the AI model settings; using .env"),
    );
  void run();
  setInterval(run, SYNC_MS).unref?.();
}

export type LlmSettingsView = {
  baseUrl: string | null;
  primary: { model: string; envModel: string | null; keySet: boolean; keyFromAdmin: boolean };
  backup: { model: string | null; envModel: string | null; keySet: boolean; keyFromAdmin: boolean };
  updatedAt: string | null;
  updatedBy: string | null;
};

/** What the admin page shows. Keys are never returned, only whether one is set. */
export async function llmSettingsView(): Promise<LlmSettingsView> {
  const { value, updatedAt } = await readStored();
  const configured = configuredLlmProviders();
  const effective = llmProviders();
  return {
    baseUrl: effective[0]?.baseUrl ?? null,
    primary: {
      model: value.primaryModel?.trim() || configured[0]?.model || "",
      envModel: configured[0]?.model ?? null,
      keySet: Boolean(decryptSecret(value.primaryApiKey) || configured[0]?.apiKey),
      keyFromAdmin: Boolean(value.primaryApiKey),
    },
    backup: {
      model: value.backupModel?.trim() || configured[1]?.model || null,
      envModel: configured[1]?.model ?? null,
      keySet: Boolean(decryptSecret(value.backupApiKey) || configured[1]?.apiKey || (!configured[1] && configured[0]?.apiKey)),
      keyFromAdmin: Boolean(value.backupApiKey),
    },
    updatedAt: updatedAt?.toISOString() ?? null,
    updatedBy: value.updatedBy ?? null,
  };
}

export type LlmSettingsInput = {
  primaryModel?: string | null;
  backupModel?: string | null;
  /** A new key; an empty or missing value keeps the current one. */
  primaryApiKey?: string | null;
  backupApiKey?: string | null;
  /** Go back to the .env key. */
  clearPrimaryKey?: boolean;
  clearBackupKey?: boolean;
};

export async function saveLlmSettings(input: LlmSettingsInput, by: string) {
  const { value: current } = await readStored();
  const next: Stored = { ...current, updatedBy: by };
  if (input.primaryModel !== undefined) next.primaryModel = input.primaryModel?.trim() || null;
  if (input.backupModel !== undefined) next.backupModel = input.backupModel?.trim() || null;
  if (input.clearPrimaryKey) next.primaryApiKey = null;
  else if (input.primaryApiKey?.trim()) next.primaryApiKey = encryptSecret(input.primaryApiKey.trim());
  if (input.clearBackupKey) next.backupApiKey = null;
  else if (input.backupApiKey?.trim()) next.backupApiKey = encryptSecret(input.backupApiKey.trim());
  const row = { value: next as Record<string, unknown>, updatedAt: new Date() };
  await db
    .insert(systemState)
    .values({ key: KEY, ...row })
    .onConflictDoUpdate({ target: systemState.key, set: row });
  // This process sees the change at once; the others within SYNC_MS.
  setLlmOverrides(toOverrides(next));
}

let modelCache: { at: number; baseUrl: string; models: string[] } | null = null;

/**
 * The models the main endpoint offers, for the dropdowns. Read from its
 * OpenAI-style /models list with the main key, cached for five minutes. An
 * empty list (endpoint down, no list support) lets the page fall back to
 * typing a name.
 */
export async function availableModels(): Promise<string[]> {
  const main = llmProviders()[0];
  if (!main) return [];
  if (modelCache && modelCache.baseUrl === main.baseUrl && Date.now() - modelCache.at < 5 * 60_000) {
    return modelCache.models;
  }
  try {
    const response = await fetch(`${main.baseUrl}/models`, {
      headers: main.apiKey ? { authorization: `Bearer ${main.apiKey}` } : undefined,
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) return [];
    const payload = (await response.json()) as { data?: Array<{ id?: string }> };
    const models = [...new Set((payload.data ?? []).map((entry) => entry.id?.trim()).filter(Boolean) as string[])].sort();
    modelCache = { at: Date.now(), baseUrl: main.baseUrl, models };
    return models;
  } catch (error) {
    logger.warn({ error }, "Could not list the available models");
    return [];
  }
}
