import { describe, expect, it } from "vitest";
import type { AnswerTrace } from "@/lib/observability/request-context";
import {
  diagnoseExpected,
  diagnoseTrace,
  diagnosisReport,
  expectedNeedles,
  passageStates,
  type ExpectedCheck,
  type TraceRow,
} from "./diagnose";

function row(path: string, trace: Partial<AnswerTrace> = {}, extra: Partial<TraceRow> = {}): TraceRow {
  return {
    path,
    confidence: 0.3,
    usedFallback: false,
    llmFailures: 0,
    provider: "primary",
    model: "beam",
    trace: { retrievals: [], llmCalls: [], ...trace },
    ...extra,
  };
}

const hit = (chunkId: string, title: string, rank = 0.4) => ({
  chunkId,
  documentId: `d-${chunkId}`,
  title,
  rank,
  vector: 0.5,
  keyword: 0.1,
  lexical: 0.2,
  titleScore: 0,
  excerpt: "...",
});

const searched = {
  retrievals: [{ query: "How long does delivery take?", terms: ["delivery"], ms: 40, hits: [hit("earbuds", "Stereo Earbuds 895B")] }],
  selection: { candidates: ["earbuds", "contact"], picked: [] as string[] },
};

function check(partial: Partial<ExpectedCheck>): ExpectedCheck {
  return {
    expected: "2 to 4 working days",
    answer: "I don't have exact delivery times listed here.",
    matches: [],
    unindexedPages: [],
    liveRank: null,
    liveWindow: 60,
    ...partial,
  };
}

describe("diagnoseTrace", () => {
  it("names a factual question sent to the contact form as a misroute", () => {
    const diagnosis = diagnoseTrace(row("handoff"));
    expect(diagnosis.verdict).toMatch(/never reached search/);
    expect(diagnosis.steps[0].status).toBe("warn");
  });

  it("blames evidence selection when it kept nothing", () => {
    const diagnosis = diagnoseTrace(row("no_answer", searched));
    expect(diagnosis.verdict).toMatch(/Evidence selection found nothing/);
    expect(diagnosis.steps.find((step) => step.key === "select")?.status).toBe("failed");
  });

  it("blames the provider when every model failed", () => {
    const diagnosis = diagnoseTrace(
      row("extractive", {
        ...searched,
        selection: { candidates: ["earbuds"], picked: ["earbuds"] },
        generation: "unavailable",
        llmCalls: [
          { step: "answer", provider: "primary", model: "beam", attempt: 0, outcome: "http_error", status: 503, ms: 900 },
        ],
      }),
    );
    expect(diagnosis.verdict).toMatch(/AI provider failed/);
    expect(diagnosis.steps.find((step) => step.key === "write")?.detail).toContain("beam: http_error 503");
  });
});

describe("diagnoseExpected", () => {
  const match = { chunkId: "watch-faq", title: "Series 11 Smart Watch", url: "https://shop.pk/watch/", excerpt: "within 2 to 4 working days" };

  it("says the text was never stored, and lists pages the crawl could not index", () => {
    const diagnosis = diagnoseExpected(
      row("no_answer", searched),
      check({ unindexedPages: [{ url: "https://shop.pk/shipping/", outcome: "failed", reason: "HTTP 500" }] }),
    );
    expect(diagnosis.verdict).toMatch(/^Lost before search/);
    expect(diagnosis.steps[0].detail).toContain("https://shop.pk/shipping/ (failed: HTTP 500)");
  });

  it("says search lost it when the passage exists but was not returned", () => {
    const diagnosis = diagnoseExpected(row("no_answer", searched), check({ matches: [match], liveRank: 24 }));
    expect(diagnosis.verdict).toMatch(/^Lost at search/);
    expect(diagnosis.verdict).toContain("ranked 24 today");
  });

  it("says selection lost it when search returned it and the selector dropped it", () => {
    const diagnosis = diagnoseExpected(
      row("no_answer", { ...searched, selection: { candidates: ["earbuds", "watch-faq"], picked: ["earbuds"] } }),
      check({ matches: [match], liveRank: 3 }),
    );
    expect(diagnosis.verdict).toMatch(/^Lost at evidence selection/);
  });

  it("says the model lost it when it had the passage", () => {
    const diagnosis = diagnoseExpected(
      row("generated", { ...searched, selection: { candidates: ["watch-faq"], picked: ["watch-faq"] } }),
      check({ matches: [match], liveRank: 1 }),
    );
    expect(diagnosis.verdict).toMatch(/^Lost at writing/);
  });

  it("says routing lost it when the question never reached search", () => {
    const diagnosis = diagnoseExpected(
      row("handoff"),
      check({ expected: "support@shop.pk", answer: "Email: admin@shop.pk", matches: [{ ...match, chunkId: "contact" }] }),
    );
    expect(diagnosis.verdict).toMatch(/^Lost at routing/);
  });

  it("notices when the answer already had it", () => {
    const diagnosis = diagnoseExpected(row("generated"), check({ answer: "Delivery takes 2 to 4 working days." }));
    expect(diagnosis.verdict).toMatch(/already contains/);
  });
});

describe("expected text matching", () => {
  it("matches numbers with or without thousands separators, and word stems", () => {
    const needles = expectedNeedles("The price is Rs 2500 for delivery");
    expect(passageStates("Price: PKR 2,500. We deliver across Pakistan.", needles)).toBe(true);
    expect(passageStates("Price: PKR 25,000. We deliver across Pakistan.", needles)).toBe(false);
  });

  it("requires an email address exactly", () => {
    const needles = expectedNeedles("support@shop.pk");
    expect(passageStates("Email: support@shop.pk", needles)).toBe(true);
    expect(passageStates("Email: admin@shop.pk", needles)).toBe(false);
  });
});

describe("diagnosisReport", () => {
  it("is one paste with the verdict, steps, files and request id", () => {
    const report = diagnosisReport({
      agentName: "Gionee Agent",
      question: "How long does delivery take?",
      answer: "I don't have exact delivery times listed here.",
      askedAt: new Date("2026-12-08T10:00:00Z"),
      requestId: "req-123",
      appVersion: "ec1e2d1",
      row: row("no_answer", searched),
      diagnosis: diagnoseTrace(row("no_answer", searched)),
    });
    expect(report).toContain("Request id (grep the logs for it): req-123");
    expect(report).toContain("[FAILED] Evidence selection");
    expect(report).toContain("lib/chat/answer.ts (modelSelectedEvidence)");
    expect(report).toContain("1. Stereo Earbuds 895B");
    expect(report).not.toMatch(/\n\n\n/);
  });
});
