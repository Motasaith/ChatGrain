import { db } from "@/lib/db/client";
import { answerTraces } from "@/lib/db/schema";
import { APP_REVISION } from "@/lib/version";
import { logger } from "./logger";
import { traceSummary, type AnswerTrace } from "./request-context";

/**
 * Stores the trace of one reply.
 *
 * Never throws. The reply has already been written and the visitor is waiting
 * for it; a missing table (a deploy whose migration has not been applied yet)
 * or a full disk must cost the diagnostics, not the answer.
 */
export async function saveAnswerTrace({
  messageId,
  agentId,
  requestId,
  trace,
  confidence,
  latencyMs,
}: {
  messageId: string;
  agentId: string;
  requestId?: string | null;
  trace: AnswerTrace | undefined;
  confidence?: number | null;
  latencyMs?: number | null;
}) {
  if (!trace) return;
  try {
    trace.confidence = confidence ?? trace.confidence;
    const summary = traceSummary(trace);
    await db.insert(answerTraces).values({
      messageId,
      agentId,
      requestId: requestId ?? null,
      path: summary.path,
      provider: summary.provider,
      model: summary.model,
      usedFallback: summary.usedFallback,
      llmFailures: summary.llmFailures,
      confidence: confidence ?? null,
      latencyMs: latencyMs ?? null,
      appVersion: APP_REVISION,
      trace,
    });
    // One line per reply at info, so the log alone can answer "which model
    // answered that" even with the database unavailable.
    logger.info(
      {
        messageId,
        agentId,
        path: summary.path,
        provider: summary.provider,
        model: summary.model,
        usedFallback: summary.usedFallback,
        llmFailures: summary.llmFailures,
        latencyMs,
      },
      "Answer produced",
    );
  } catch (error) {
    logger.warn({ error, messageId }, "Answer trace could not be stored");
  }
}
