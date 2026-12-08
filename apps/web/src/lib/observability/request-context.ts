import { AsyncLocalStorage } from "node:async_hooks";

/**
 * What one request is doing, readable from anywhere below it without passing
 * it through every function.
 *
 * Two things live here. The request id, which the logger stamps on every line
 * so the lines of one chat message can be pulled out of a busy log. And, for a
 * chat answer, the trace: which passages search returned and with what scores,
 * which ones the model picked, and which provider and model actually wrote the
 * reply. Without the trace a wrong answer could not be attributed to crawling,
 * search or the model, because none of what happened in between was kept.
 *
 * Everything here is best effort. Outside a request (the worker, a script, a
 * test) there is no context, and every recorder below quietly does nothing.
 */

/** The model calls one answer can make, in the order they usually happen. */
export type LlmStep =
  | "intent"
  | "action"
  | "small_talk"
  | "vision"
  | "rewrite"
  | "selection"
  | "answer"
  | "decline";

export type TraceLlmCall = {
  step: LlmStep;
  /** The chain entry: "primary", "fallback", "agent" and so on. */
  provider: string;
  model: string;
  /** Position in the provider chain; anything above 0 is a fallback. */
  attempt: number;
  /** `empty` is a 200 with no text, which the chain treats as a failure. */
  outcome: "ok" | "empty" | "http_error" | "error";
  status?: number;
  ms: number;
};

export type TraceHit = {
  chunkId: string;
  documentId: string;
  title: string;
  url?: string;
  rank: number;
  vector: number;
  keyword: number;
  lexical: number;
  titleScore: number;
  /**
   * The start of the passage. Kept because a re-crawl replaces chunks, and a
   * trace that only held ids could not show what the model read a week ago.
   */
  excerpt: string;
};

export type TraceRetrieval = {
  query: string;
  terms: string[];
  ms: number;
  hits: TraceHit[];
};

/**
 * How the reply was produced. Most answers are `generated`; the rest are the
 * shortcuts and fallbacks in `answerQuestion`, which used to be
 * indistinguishable from it once stored.
 */
export type AnswerPath =
  | "small_talk"
  | "character_decline"
  | "handoff"
  | "action"
  | "pinned"
  | "latest_link"
  | "contextual_link"
  | "image_page_match"
  | "image_no_match"
  | "generated"
  | "extractive"
  | "list_fallback"
  | "unsupported"
  | "no_answer"
  | "reply_limit";

export type AnswerTrace = {
  path?: AnswerPath;
  retrievals: TraceRetrieval[];
  /** The search wording the model suggested when the first search was weak. */
  rewrite?: string;
  /** Chunk ids offered to the evidence selector, and the ones it kept. */
  selection?: { candidates: string[]; picked: string[] | null };
  /** Catalogue and policy passages added ahead of the search results. */
  extraEvidence?: string[];
  /** Chunk ids the answering model was shown, in the order it saw them. */
  evidence?: string[];
  /** The provider and model whose text became the reply. */
  answeredBy?: { provider: string; model: string; attempt: number };
  generation?: "answered" | "declined" | "unavailable";
  confidence?: number;
  llmCalls: TraceLlmCall[];
};

type RequestContext = { requestId: string; trace?: AnswerTrace };

const storage = new AsyncLocalStorage<RequestContext>();

/** Caps that keep one trace to a few kilobytes. */
const MAX_RETRIEVALS = 6;
const MAX_HITS = 10;
const MAX_LLM_CALLS = 24;
const EXCERPT_CHARS = 160;

export function newAnswerTrace(): AnswerTrace {
  return { retrievals: [], llmCalls: [] };
}

export function runWithRequestContext<T>(context: RequestContext, fn: () => T): T {
  return storage.run(context, fn);
}

export function currentRequestId() {
  return storage.getStore()?.requestId;
}

export function currentTrace() {
  return storage.getStore()?.trace;
}

export function traceLlmCall(call: TraceLlmCall) {
  const trace = currentTrace();
  if (!trace || trace.llmCalls.length >= MAX_LLM_CALLS) return;
  trace.llmCalls.push({ ...call, ms: Math.round(call.ms) });
}

/**
 * Downgrades the latest call for a step to `empty`. The HTTP layer saw a 200;
 * only the caller can tell that it carried no text.
 */
export function markLastLlmCallEmpty(step: LlmStep) {
  const trace = currentTrace();
  if (!trace) return;
  for (let index = trace.llmCalls.length - 1; index >= 0; index -= 1) {
    if (trace.llmCalls[index].step === step) {
      trace.llmCalls[index].outcome = "empty";
      return;
    }
  }
}

export function traceRetrieval(retrieval: {
  query: string;
  terms: string[];
  ms: number;
  hits: Array<{
    chunkId: string;
    documentId: string;
    title: string;
    url?: string;
    rankScore: number;
    vectorScore: number;
    keywordScore: number;
    lexicalScore: number;
    titleScore: number;
    content: string;
  }>;
}) {
  const trace = currentTrace();
  if (!trace || trace.retrievals.length >= MAX_RETRIEVALS) return;
  const round = (value: number) => Math.round(value * 1000) / 1000;
  trace.retrievals.push({
    query: retrieval.query.slice(0, 500),
    terms: retrieval.terms.slice(0, 24),
    ms: Math.round(retrieval.ms),
    hits: retrieval.hits.slice(0, MAX_HITS).map((hit) => ({
      chunkId: hit.chunkId,
      documentId: hit.documentId,
      title: hit.title.slice(0, 200),
      url: hit.url,
      rank: round(hit.rankScore),
      vector: round(hit.vectorScore),
      keyword: round(hit.keywordScore),
      lexical: round(hit.lexicalScore),
      titleScore: round(hit.titleScore),
      excerpt: hit.content.replace(/\s+/g, " ").trim().slice(0, EXCERPT_CHARS),
    })),
  });
}

/** Records facts about the answer as a whole: its path, evidence, model. */
export function traceAnswer(patch: Partial<Omit<AnswerTrace, "retrievals" | "llmCalls">>) {
  const trace = currentTrace();
  if (!trace) return;
  Object.assign(trace, patch);
}

/**
 * The summary columns stored beside the trace, so the admin list can filter on
 * them without reading every trace.
 */
export function traceSummary(trace: AnswerTrace) {
  const answerCalls = trace.llmCalls.filter((call) => call.step === "answer");
  const failedAnswerCalls = answerCalls.filter((call) => call.outcome !== "ok");
  return {
    path: trace.path ?? null,
    provider: trace.answeredBy?.provider ?? null,
    model: trace.answeredBy?.model ?? null,
    // The backup answered, or the main model failed before something else
    // did. This is the case worth finding when answers differ between runs.
    usedFallback: failedAnswerCalls.length > 0 || (trace.answeredBy?.attempt ?? 0) > 0,
    llmFailures: trace.llmCalls.filter((call) => call.outcome !== "ok").length,
  };
}
