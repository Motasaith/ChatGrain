import type { AnswerTrace } from "@/lib/observability/request-context";

/**
 * Why an answer went wrong, in steps a developer can read once.
 *
 * Every reply saves a trace (search results, the passages offered to the
 * evidence selector and the ones it kept, each model call). This turns that
 * trace into the path the question took, step by step, with the first broken
 * step named and the source file that owns it, so the page can be handed to a
 * person or an AI without anyone reconstructing the pipeline from logs.
 *
 * Pure: the database lookups live in `diagnose-data.ts`.
 */

export type StepStatus = "ok" | "failed" | "warn" | "skipped";

export type DiagnosisStep = {
  key: string;
  label: string;
  status: StepStatus;
  detail: string;
  /** The code that owns this step, for whoever fixes it. */
  file?: string;
};

export type Diagnosis = {
  /** One sentence: where it went wrong. */
  verdict: string;
  steps: DiagnosisStep[];
};

export type TraceRow = {
  path: string | null;
  confidence: number | null;
  usedFallback: boolean;
  llmFailures: number;
  provider: string | null;
  model: string | null;
  trace: AnswerTrace;
};

const FILES = {
  route: "apps/web/src/lib/chat/answer.ts (answerQuestion, conversationIntent)",
  crawl: "apps/web/src/lib/crawl/crawler.ts, process-job.ts",
  extract: "apps/web/src/lib/crawl/extract.ts, structured.ts",
  chunk: "apps/web/src/lib/rag/chunk.ts",
  search: "apps/web/src/lib/rag/retrieve.ts (hybridRetrieve), lib/chat/site-facts.ts",
  select: "apps/web/src/lib/chat/answer.ts (modelSelectedEvidence), lib/llm/client.ts (selectEvidence)",
  write: "apps/web/src/lib/llm/client.ts (generateGroundedAnswer), lib/chat/answer.ts (llmAnswer)",
  provider: "apps/web/src/lib/llm/client.ts, lib/llm/providers.ts",
};

/** Paths that answer before search runs. */
const BEFORE_SEARCH: Record<string, string> = {
  small_talk: "treated as small talk",
  character_decline: "treated as an attempt to make the assistant break character",
  handoff: "treated as a request to talk to a person, so the contact reply was sent",
  action: "sent to one of the chatbot's actions (API call or link)",
  pinned: "answered by a pinned answer",
  latest_link: "treated as a request for the latest link",
  contextual_link: "treated as a request for a link from earlier in the chat",
  reply_limit: "stopped by the workspace's monthly reply limit",
};

function failedCalls(row: TraceRow) {
  return row.trace.llmCalls.filter((call) => call.outcome !== "ok");
}

function searchStep(row: TraceRow): DiagnosisStep {
  const retrievals = row.trace.retrievals;
  if (!retrievals.length) {
    return { key: "search", label: "Search", status: "skipped", detail: "No search ran.", file: FILES.search };
  }
  const best = Math.max(...retrievals.flatMap((retrieval) => retrieval.hits.map((hit) => hit.rank)), 0);
  const top = retrievals[retrievals.length - 1].hits.slice(0, 3).map((hit) => `"${hit.title}"`);
  return {
    key: "search",
    label: "Search",
    status: best < 0.18 ? "warn" : "ok",
    detail: `${retrievals.length} ${retrievals.length === 1 ? "search" : "searches"}${
      row.trace.rewrite ? ` (the second reworded as "${row.trace.rewrite}")` : ""
    }; best score ${best.toFixed(2)}${best < 0.18 ? ", below the 0.18 the answer path trusts" : ""}. Top results: ${top.join(", ") || "none"}.`,
    file: FILES.search,
  };
}

function selectionStep(row: TraceRow): DiagnosisStep {
  const selection = row.trace.selection;
  if (!selection) {
    return {
      key: "select",
      label: "Evidence selection",
      status: "skipped",
      detail: "Not run (an overview question, a voice call, or selection is switched off).",
      file: FILES.select,
    };
  }
  if (selection.picked === null) {
    return {
      key: "select",
      label: "Evidence selection",
      status: "warn",
      detail: `Offered ${selection.candidates.length} passages; the model's choice could not be read, so search order was used.`,
      file: FILES.select,
    };
  }
  return {
    key: "select",
    label: "Evidence selection",
    status: selection.picked.length ? "ok" : "failed",
    detail: selection.picked.length
      ? `Offered ${selection.candidates.length} passages, kept ${selection.picked.length}.`
      : `Offered ${selection.candidates.length} passages and judged that none answers the question.`,
    file: FILES.select,
  };
}

function writingStep(row: TraceRow): DiagnosisStep {
  const answerCalls = row.trace.llmCalls.filter((call) => call.step === "answer");
  const failures = answerCalls.filter((call) => call.outcome !== "ok");
  const generation = row.trace.generation;
  if (!generation && !answerCalls.length) {
    return { key: "write", label: "Writing the answer", status: "skipped", detail: "No answer was written by a model.", file: FILES.write };
  }
  if (generation === "unavailable") {
    return {
      key: "write",
      label: "Writing the answer",
      status: "failed",
      detail: `Every model in the chain failed (${failures.map((call) => `${call.model}: ${call.outcome}${call.status ? ` ${call.status}` : ""}`).join("; ") || "no call recorded"}).`,
      file: FILES.provider,
    };
  }
  if (generation === "declined") {
    return {
      key: "write",
      label: "Writing the answer",
      status: "failed",
      detail: "The model read the evidence and said it does not answer the question.",
      file: FILES.write,
    };
  }
  const by = row.trace.answeredBy;
  return {
    key: "write",
    label: "Writing the answer",
    status: row.usedFallback ? "warn" : "ok",
    detail: `Written by ${by ? `${by.model} (${by.provider})` : row.model ?? "a model"}${
      row.usedFallback ? " after the main model failed" : ""
    }${failures.length ? `; ${failures.length} failed ${failures.length === 1 ? "call" : "calls"} before it` : ""}.`,
    file: FILES.write,
  };
}

/** The path the question took, from its trace alone. */
export function diagnoseTrace(row: TraceRow): Diagnosis {
  const path = row.path ?? "unknown";
  const steps: DiagnosisStep[] = [];
  const early = BEFORE_SEARCH[path];
  steps.push({
    key: "route",
    label: "Understanding the question",
    status: early ? (path === "pinned" || path === "small_talk" ? "ok" : "warn") : "ok",
    detail: early ? `The question was ${early}. Nothing was searched.` : "Sent to search, as a question about the site.",
    file: FILES.route,
  });
  if (early) {
    const providerTrouble = failedCalls(row);
    return {
      verdict:
        path === "handoff"
          ? "The question never reached search: it was read as a request for a person and got the contact reply. If it was a factual question (\"what is your WhatsApp number\"), the intent check misrouted it."
          : `The question never reached search: it was ${early}.${providerTrouble.length ? ` ${providerTrouble.length} model calls failed along the way.` : ""}`,
      steps,
    };
  }
  const search = searchStep(row);
  const selection = selectionStep(row);
  const writing = writingStep(row);
  steps.push(search, selection, writing);

  let verdict: string;
  if (writing.status === "failed" && row.trace.generation === "unavailable") {
    verdict = "The AI provider failed: no model in the chain returned an answer.";
  } else if (path === "no_answer" && selection.status === "failed") {
    verdict = "Evidence selection found nothing that answers the question among the search results. Either search missed the right passage or the site does not say it. Type what the answer should have been to find out which. (If the question is outside what the site covers, such as a request to write code, declining was the right answer.)";
  } else if (path === "no_answer") {
    verdict = "Search found nothing it trusted, so the assistant said it could not answer. Type what the answer should have been to check whether the site has it.";
  } else if (path === "unsupported" || writing.status === "failed") {
    verdict = "The model read the evidence and declined. Either the passages it was given do not answer the question, or it missed the answer in them.";
  } else if (path === "extractive" || path === "list_fallback") {
    verdict = "No model wrote this: the answer was pasted from the best passage because generation was unavailable.";
  } else if (row.usedFallback) {
    verdict = "Answered, but only by the backup model after the main one failed.";
  } else {
    verdict = "The pipeline ran normally. If the answer is still wrong, type what it should have been to find where the right text was lost.";
  }
  return { verdict, steps };
}

// ---------------------------------------------------------------------------
// Following the expected answer through the pipeline

const STOP = new Set([
  "the", "and", "for", "with", "that", "this", "your", "you", "are", "our", "from", "have", "has",
  "will", "can", "not", "but", "all", "any", "its", "was", "were", "they", "their", "them", "what",
  "when", "which", "who", "how", "about", "into", "than", "then", "there", "here", "also", "just",
]);

/** Numbers and distinctive words that a passage stating the answer must contain. */
export function expectedNeedles(expected: string) {
  const numbers = [...new Set((expected.match(/\d[\d,.]*\d|\d/g) ?? []).map((value) => value.replace(/[,]/g, "")))];
  const emails = expected.match(/[^\s@]+@[^\s@]+\.[a-z]{2,}/gi) ?? [];
  const words = [
    ...new Set(
      expected
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, " ")
        .split(/\s+/)
        .filter((word) => word.length >= 4 && !STOP.has(word) && !/^\d+$/.test(word))
        // A stem, so "delivery" finds "deliver" and "refunds" finds "refund".
        .map((word) => (word.length > 6 ? word.slice(0, 6) : word)),
    ),
  ];
  return { numbers, emails: emails.map((email) => email.toLowerCase()), words };
}

/** Whether a passage states the expected answer. */
export function passageStates(content: string, needles: ReturnType<typeof expectedNeedles>) {
  const text = content.toLowerCase();
  const digits = text.replace(/(\d),(\d)/g, "$1$2");
  if (needles.emails.length && !needles.emails.every((email) => text.includes(email))) return false;
  if (needles.numbers.length && !needles.numbers.every((number) => new RegExp(`(?<![\\d])${number.replace(".", "\\.")}(?![\\d])`).test(digits))) {
    return false;
  }
  if (!needles.words.length) return needles.numbers.length > 0 || needles.emails.length > 0;
  const found = needles.words.filter((word) => text.includes(word)).length;
  // Numbers and addresses carry the answer; words only need to mostly agree.
  const needed = needles.numbers.length || needles.emails.length ? 0.4 : 0.7;
  return found / needles.words.length >= needed;
}

export type ExpectedCheck = {
  expected: string;
  answer: string;
  /** Stored passages that state it, best first. */
  matches: Array<{ chunkId: string; title: string; url: string | null; excerpt: string }>;
  /** Pages the last crawls could not index, for "it was never stored". */
  unindexedPages: Array<{ url: string; outcome: string; reason: string | null }>;
  /** All of them, where `unindexedPages` is the first few. */
  unindexedTotal?: number;
  /** Rank of the first matching passage in a search run now, 1-based; null when outside the window. */
  liveRank: number | null;
  liveWindow: number;
};

/**
 * Follows the text the answer should have contained through each step and
 * names the first one where it disappeared.
 */
export function diagnoseExpected(row: TraceRow, check: ExpectedCheck): Diagnosis {
  const needles = expectedNeedles(check.expected);
  const steps: DiagnosisStep[] = [];
  const early = BEFORE_SEARCH[row.path ?? ""];

  if (passageStates(check.answer, needles)) {
    return {
      verdict: "The answer given already contains this. If it is still wrong, the problem is in how it was worded, not in what the assistant knew.",
      steps: [{ key: "answer", label: "The answer", status: "ok", detail: "Contains the expected text." }],
    };
  }

  if (!check.matches.length) {
    steps.push({
      key: "stored",
      label: "Stored from the site",
      status: "failed",
      detail: `No stored passage states it.${
        check.unindexedPages.length
          ? ` ${check.unindexedTotal ?? check.unindexedPages.length} pages failed or were refused on the last crawls, for example: ${check.unindexedPages
              .slice(0, 5)
              .map((page) => `${page.url} (${page.outcome}${page.reason ? `: ${page.reason}` : ""})`)
              .join("; ")}.`
          : " Every page the crawl found was indexed."
      }`,
      file: `${FILES.crawl}; ${FILES.extract}`,
    });
    return {
      verdict:
        "Lost before search: the text is not in any stored passage. Either the site does not say it, the page that says it was not crawled, or extraction dropped it from the page (a link-only line, a tab, a script-filled value). Open the live page that should say it and compare with what was stored.",
      steps,
    };
  }
  const ids = new Set(check.matches.map((match) => match.chunkId));
  steps.push({
    key: "stored",
    label: "Stored from the site",
    status: "ok",
    detail: `${check.matches.length} stored ${check.matches.length === 1 ? "passage states" : "passages state"} it, e.g. "${check.matches[0].title}"${check.matches[0].url ? ` (${check.matches[0].url})` : ""}.`,
    file: FILES.extract,
  });

  if (early) {
    steps.push({
      key: "route",
      label: "Understanding the question",
      status: "failed",
      detail: `The question was ${early}, so search never ran.`,
      file: FILES.route,
    });
    return {
      verdict: `Lost at routing: the site has the answer, but the question was ${early} and never searched.`,
      steps,
    };
  }

  const searched = new Set([
    ...row.trace.retrievals.flatMap((retrieval) => retrieval.hits.map((hit) => hit.chunkId)),
    ...(row.trace.selection?.candidates ?? []),
    ...(row.trace.extraEvidence ?? []),
  ]);
  const found = [...ids].some((id) => searched.has(id));
  const rankNow =
    check.liveRank === null ? `not in the top ${check.liveWindow} today` : `ranked ${check.liveRank} today`;
  if (!found) {
    steps.push({
      key: "search",
      label: "Search",
      status: "failed",
      detail: `Search did not return the passage that states it (${rankNow}; the answer path reads the top 18, or 30 on small sites).`,
      file: FILES.search,
    });
    return {
      verdict: `Lost at search: the site has the answer, but search did not bring that passage to the model (${rankNow}).`,
      steps,
    };
  }
  steps.push({ key: "search", label: "Search", status: "ok", detail: `Search returned the passage (${rankNow}).`, file: FILES.search });

  const picked = row.trace.selection?.picked;
  if (picked && ![...ids].some((id) => picked.includes(id))) {
    steps.push({
      key: "select",
      label: "Evidence selection",
      status: "failed",
      detail: `The passage was offered to the selector, which kept ${picked.length} others and dropped it.`,
      file: FILES.select,
    });
    return {
      verdict: "Lost at evidence selection: search found the passage, but the model choosing evidence dropped it.",
      steps,
    };
  }
  steps.push({ key: "select", label: "Evidence selection", status: "ok", detail: "The passage was kept.", file: FILES.select });

  steps.push({
    key: "write",
    label: "Writing the answer",
    status: "failed",
    detail:
      row.trace.generation === "declined"
        ? "The model had the passage and still declined to answer."
        : "The model had the passage and wrote an answer without it.",
    file: FILES.write,
  });
  return {
    verdict: "Lost at writing: the model was given the passage that answers the question and did not use it.",
    steps,
  };
}

// ---------------------------------------------------------------------------
// The report a developer pastes into an AI

export function diagnosisReport(input: {
  agentName: string;
  question: string;
  answer: string;
  askedAt: Date;
  requestId: string | null;
  appVersion: string | null;
  row: TraceRow;
  diagnosis: Diagnosis;
  expected?: string;
  feedback?: { rating: number; comment: string | null } | null;
}) {
  const { row } = input;
  const lines = [
    "# ChatGrain answer diagnosis",
    "",
    "ChatGrain is a Next.js app (apps/web) that answers website visitors from a crawled index: crawl -> extract -> chunk -> embed -> hybrid search -> model evidence selection -> model answer.",
    "",
    `- Chatbot: ${input.agentName}`,
    `- Asked: ${input.askedAt.toISOString()}`,
    `- Request id (grep the logs for it): ${input.requestId ?? "none"}`,
    `- Deployed commit: ${input.appVersion ?? "unknown"}`,
    `- Answer path: ${row.path ?? "unknown"}; confidence ${row.confidence?.toFixed(2) ?? "n/a"}; model ${row.model ?? "none"}${row.usedFallback ? " (backup)" : ""}`,
    input.feedback ? `- Visitor rating: ${input.feedback.rating > 0 ? "helpful" : "not helpful"}${input.feedback.comment ? `, note: "${input.feedback.comment}"` : ""}` : "",
    "",
    "## Question",
    input.question,
    "",
    "## Answer given",
    input.answer,
    input.expected ? `\n## What it should have said\n${input.expected}` : "",
    "",
    "## Verdict",
    input.diagnosis.verdict,
    "",
    "## Steps",
    ...input.diagnosis.steps.map(
      (step) => `- [${step.status.toUpperCase()}] ${step.label}: ${step.detail}${step.file ? ` (code: ${step.file})` : ""}`,
    ),
    "",
    "## Search results the model saw",
    ...row.trace.retrievals.flatMap((retrieval, index) => [
      `Search ${index + 1}: "${retrieval.query.replace(/\s+/g, " ").slice(0, 200)}"`,
      ...retrieval.hits.map(
        (hit, position) =>
          `  ${position + 1}. ${hit.title}${hit.url ? ` <${hit.url}>` : ""} rank ${hit.rank} (vector ${hit.vector}, keyword ${hit.keyword}) "${hit.excerpt}"`,
      ),
    ]),
    "",
    "## Model calls",
    ...row.trace.llmCalls.map(
      (call) => `- ${call.step}: ${call.model} (${call.provider}) ${call.outcome}${call.status ? ` ${call.status}` : ""} in ${call.ms} ms`,
    ),
    "",
    "Task: find the cause in the code named above and propose the smallest general fix (one that works for every site, not only this one), with a test.",
  ];
  return lines.filter((line, index, all) => !(line === "" && all[index - 1] === "")).join("\n");
}
