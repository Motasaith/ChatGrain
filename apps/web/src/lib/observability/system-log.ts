import { db } from "@/lib/db/client";
import { systemLogs } from "@/lib/db/schema";
import { logger } from "./logger";
import { currentRequestId } from "./request-context";

type SystemLogLevel = "debug" | "info" | "warn" | "error" | "fatal";

export async function recordSystemLog(
  level: SystemLogLevel,
  message: string,
  context: Record<string, unknown> = {},
  service = "docent-worker",
) {
  try {
    await db.insert(systemLogs).values({
      level,
      message: message.slice(0, 2_000),
      // Ties a stored event to the request or crawl job that wrote it, and so
      // to the matching lines in the process log and the answer trace.
      context: currentRequestId() ? { requestId: currentRequestId(), ...context } : context,
      service,
    });
  } catch (error) {
    logger.warn({ error, message }, "Could not persist system log");
  }
}
