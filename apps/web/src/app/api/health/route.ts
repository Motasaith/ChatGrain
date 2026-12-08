import { eq, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/lib/db/client";
import { llmProviders } from "@/lib/llm/providers";
import { APP_REVISION, APP_VERSION } from "@/lib/version";
import { systemState } from "@/lib/db/schema";
import { getCurrentIdentity } from "@/lib/auth/session";
import { isAdminRole, platformRoleFor } from "@/lib/auth/roles";

/**
 * Whether the caller is a signed-in platform administrator.
 *
 * Uptime checks and the deploy script only need the status code, so everyone
 * else gets up or down and nothing about which providers sit behind it.
 */
async function callerIsAdmin() {
  try {
    const identity = await getCurrentIdentity();
    return isAdminRole(await platformRoleFor(identity.email));
  } catch {
    return false;
  }
}

export const dynamic = "force-dynamic";

export async function GET() {
  const started = performance.now();
  let database: "up" | "down" = "down";
  let worker: "up" | "stale" | "unknown" = "unknown";
  try {
    await db.execute(sql`select 1`);
    database = "up";
    const [heartbeat] = await db
      .select({ updatedAt: systemState.updatedAt })
      .from(systemState)
      .where(eq(systemState.key, "worker"))
      .limit(1);
    worker = heartbeat
      ? Date.now() - heartbeat.updatedAt.getTime() < 15_000
        ? "up"
        : "stale"
      : "unknown";
  } catch {
    database = "down";
  }
  const ok = database === "up";
  // Labels only - never the model names or keys. This endpoint is reachable
  // without a session.
  let providerLabels: string[] = [];
  try {
    providerLabels = llmProviders().map((provider) => provider.label);
  } catch {
    providerLabels = [];
  }
  if (!(await callerIsAdmin())) {
    return NextResponse.json(
      { ok, timestamp: new Date().toISOString() },
      { status: ok ? 200 : 503 },
    );
  }
  return NextResponse.json(
    {
      ok,
      // Read from the package rather than typed in, and resolved in one place
      // - the fallback here used to be the whole parsed package.json, which
      // this unauthenticated endpoint would have returned in full the first
      // time anybody started the server without npm setting the variable.
      version: APP_VERSION,
      // The deployed commit, so "is the fix live?" has a one-line answer.
      commit: APP_REVISION,
      services: {
        database,
        worker,
        // Reported, not assumed. This used to answer "local-transformer" for
        // every provider, so an installation serving embeddings from Cloudflare
        // was told it was running the model locally - the exact fact an
        // operator opens this page to check.
        embeddings: process.env.EMBEDDING_PROVIDER?.trim() || "local",
        generation: providerLabels.length
          ? providerLabels.join(", ")
          : "extractive",
      },
      latencyMs: Math.round(performance.now() - started),
      timestamp: new Date().toISOString(),
    },
    { status: ok ? 200 : 503 },
  );
}
