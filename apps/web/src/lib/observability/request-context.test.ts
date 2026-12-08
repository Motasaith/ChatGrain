import { afterEach, describe, expect, it, vi } from "vitest";
import { generateGroundedAnswer } from "@/lib/llm/client";
import type { LlmProvider } from "@/lib/llm/providers";
import {
  currentRequestId,
  newAnswerTrace,
  runWithRequestContext,
  traceAnswer,
  traceLlmCall,
  traceRetrieval,
  traceSummary,
} from "./request-context";

afterEach(() => {
  vi.unstubAllGlobals();
});

const chain: LlmProvider[] = [
  { baseUrl: "http://main.test/v1", apiKey: "k1", model: "main-model", label: "primary" },
  { baseUrl: "http://backup.test/v1", apiKey: "k2", model: "backup-model", label: "fallback" },
];

function completion(text: string) {
  return new Response(JSON.stringify({ choices: [{ message: { content: text } }] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

describe("request context", () => {
  it("does nothing outside a request", () => {
    expect(currentRequestId()).toBeUndefined();
    // No context, no trace: these must not throw in the worker or a script.
    traceAnswer({ path: "generated" });
    traceLlmCall({ step: "answer", provider: "primary", model: "m", attempt: 0, outcome: "ok", ms: 1 });
  });

  it("keeps the request id across awaits", async () => {
    const seen = await runWithRequestContext({ requestId: "req-1" }, async () => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      return currentRequestId();
    });
    expect(seen).toBe("req-1");
  });

  it("caps hits and shortens passages so a trace stays small", () => {
    const trace = newAnswerTrace();
    runWithRequestContext({ requestId: "r", trace }, () => {
      traceRetrieval({
        query: "q",
        terms: ["fleet"],
        ms: 12.4,
        hits: Array.from({ length: 30 }, (_, index) => ({
          chunkId: `c${index}`,
          documentId: `d${index}`,
          title: "Areas we cover",
          rankScore: 0.123456,
          vectorScore: 0.5,
          keywordScore: 0.1,
          lexicalScore: 0.2,
          titleScore: 0,
          content: "x".repeat(1_000),
        })),
      });
    });
    expect(trace.retrievals[0].hits).toHaveLength(10);
    expect(trace.retrievals[0].hits[0].excerpt.length).toBeLessThanOrEqual(160);
    expect(trace.retrievals[0].hits[0].rank).toBe(0.123);
  });
});

describe("traceSummary", () => {
  it("flags a reply the backup wrote after the main model failed", () => {
    const trace = newAnswerTrace();
    trace.llmCalls.push(
      { step: "answer", provider: "primary", model: "main-model", attempt: 0, outcome: "http_error", status: 503, ms: 900 },
      { step: "answer", provider: "fallback", model: "backup-model", attempt: 1, outcome: "ok", status: 200, ms: 2_000 },
    );
    trace.answeredBy = { provider: "fallback", model: "backup-model", attempt: 1 };
    trace.path = "generated";
    expect(traceSummary(trace)).toEqual({
      path: "generated",
      provider: "fallback",
      model: "backup-model",
      usedFallback: true,
      llmFailures: 1,
    });
  });

  it("does not flag a reply the main model wrote first time", () => {
    const trace = newAnswerTrace();
    trace.llmCalls.push({ step: "answer", provider: "primary", model: "main-model", attempt: 0, outcome: "ok", ms: 800 });
    trace.answeredBy = { provider: "primary", model: "main-model", attempt: 0 };
    expect(traceSummary(trace).usedFallback).toBe(false);
  });
});

describe("generateGroundedAnswer records which model answered", () => {
  it("records the failed main call and the backup that answered", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).startsWith("http://main.test")
          ? new Response("overloaded", { status: 503 })
          : completion("The 10-hour course costs £470 [1]."),
      ),
    );
    const trace = newAnswerTrace();
    const result = await runWithRequestContext({ requestId: "r", trace }, () =>
      generateGroundedAnswer({
        systemPrompt: "Be helpful.",
        context: "[1] Prices\n10 HOURS COURSE £470",
        question: "How much is the 10 hour course?",
        temperature: 0.1,
        providers: chain,
      }),
    );
    expect(result.status).toBe("answered");
    expect(trace.llmCalls.map((call) => [call.provider, call.outcome, call.status])).toEqual([
      ["primary", "http_error", 503],
      ["fallback", "ok", 200],
    ]);
    expect(trace.answeredBy).toEqual({ provider: "fallback", model: "backup-model", attempt: 1 });
    expect(traceSummary(trace).usedFallback).toBe(true);
  });

  it("marks an empty completion as empty rather than ok", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).startsWith("http://main.test") ? completion("") : completion("Yes [1]."),
      ),
    );
    const trace = newAnswerTrace();
    await runWithRequestContext({ requestId: "r", trace }, () =>
      generateGroundedAnswer({
        systemPrompt: "",
        context: "[1] x",
        question: "q",
        temperature: 0,
        providers: chain,
      }),
    );
    expect(trace.llmCalls[0].outcome).toBe("empty");
    expect(trace.answeredBy?.provider).toBe("fallback");
  });
});
