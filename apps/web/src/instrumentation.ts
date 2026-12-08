import * as Sentry from "@sentry/nextjs";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("../sentry.server.config");
    // The admin's AI model choices, kept in the database. Skipped during the
    // build, which has nothing to answer.
    if (process.env.NEXT_PHASE !== "phase-production-build") {
      const { startLlmSettingsSync } = await import("./lib/llm/platform-settings");
      startLlmSettingsSync();
      // Disk, memory, crawl queue, worker and AI provider alerts.
      const { startAlertChecks } = await import("./lib/observability/alerts");
      startAlertChecks();
    }
  }
  if (process.env.NEXT_RUNTIME === "edge") {
    await import("../sentry.edge.config");
  }
}

export const onRequestError = Sentry.captureRequestError;

