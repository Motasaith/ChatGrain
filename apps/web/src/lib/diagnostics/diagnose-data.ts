import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import type { AnswerTrace } from "@/lib/observability/request-context";
import { hybridRetrieve } from "@/lib/rag/retrieve";
import { expectedNeedles, passageStates, type ExpectedCheck, type TraceRow } from "./diagnose";

export type ProblemKind = "problems" | "no_answer" | "not_helpful" | "provider" | "handoff" | "all";

export const PROBLEM_KINDS: Array<{ id: ProblemKind; label: string }> = [
  { id: "problems", label: "All problems" },
  { id: "no_answer", label: "Could not answer" },
  { id: "not_helpful", label: "Marked not helpful" },
  { id: "provider", label: "AI provider trouble" },
  { id: "handoff", label: "Sent to contact form" },
  { id: "all", label: "Every answer" },
];

export function problemKind(value: string | string[] | undefined): ProblemKind {
  return PROBLEM_KINDS.some((kind) => kind.id === value) ? (value as ProblemKind) : "problems";
}

function kindFilter(kind: ProblemKind) {
  switch (kind) {
    case "no_answer":
      return sql`and t.path in ('no_answer', 'unsupported')`;
    case "not_helpful":
      return sql`and f.rating = -1`;
    case "provider":
      return sql`and (t.used_fallback or t.llm_failures > 0 or t.path in ('extractive', 'list_fallback'))`;
    case "handoff":
      return sql`and t.path = 'handoff'`;
    case "all":
      return sql``;
    default:
      return sql`and (t.path in ('no_answer', 'unsupported', 'extractive', 'list_fallback', 'handoff')
        or t.used_fallback or t.llm_failures > 0 or f.rating = -1)`;
  }
}

export type ProblemRow = {
  messageId: string;
  agentId: string;
  agentName: string;
  path: string | null;
  usedFallback: boolean;
  llmFailures: number;
  confidence: number | null;
  createdAt: Date;
  question: string | null;
  answer: string;
  rating: number | null;
};

/** Answers worth a look, newest first. Across every workspace: this is a platform tool. */
export async function listProblemAnswers({
  kind,
  agentId,
  days,
  query,
}: {
  kind: ProblemKind;
  agentId?: string;
  days: number;
  query?: string;
}): Promise<ProblemRow[]> {
  const rows = await db.execute<{
    message_id: string;
    agent_id: string;
    agent_name: string;
    path: string | null;
    used_fallback: boolean;
    llm_failures: number;
    confidence: number | null;
    created_at: string | Date;
    question: string | null;
    answer: string;
    rating: number | null;
  }>(sql`
    select t.message_id, t.agent_id, a.name as agent_name, t.path, t.used_fallback, t.llm_failures,
      t.confidence, t.created_at, q.content as question, m.content as answer, f.rating
    from answer_traces t
    join messages m on m.id = t.message_id
    join agents a on a.id = t.agent_id
    left join feedback f on f.message_id = t.message_id
    left join lateral (
      select u.content from messages u
      where u.conversation_id = m.conversation_id and u.role = 'user' and u.created_at <= m.created_at
      order by u.created_at desc limit 1
    ) q on true
    where t.created_at > now() - make_interval(days => ${days})
      ${kindFilter(kind)}
      ${agentId ? sql`and t.agent_id = ${agentId}` : sql``}
      ${query ? sql`and (q.content ilike ${`%${query}%`} or m.content ilike ${`%${query}%`})` : sql``}
    order by t.created_at desc
    limit 150
  `);
  return [...rows].map((row) => ({
    messageId: row.message_id,
    agentId: row.agent_id,
    agentName: row.agent_name,
    path: row.path,
    usedFallback: Boolean(row.used_fallback),
    llmFailures: Number(row.llm_failures ?? 0),
    confidence: row.confidence === null ? null : Number(row.confidence),
    createdAt: new Date(row.created_at),
    question: row.question,
    answer: row.answer,
    rating: row.rating === null ? null : Number(row.rating),
  }));
}

/** Chatbots that have answers in the window, for the filter. */
export async function agentsWithAnswers(days: number) {
  const rows = await db.execute<{ id: string; name: string }>(sql`
    select distinct a.id, a.name from answer_traces t join agents a on a.id = t.agent_id
    where t.created_at > now() - make_interval(days => ${days})
    order by a.name
  `);
  return [...rows];
}

export type AnswerDetail = {
  messageId: string;
  agentId: string;
  agentName: string;
  conversationId: string;
  question: string;
  answer: string;
  askedAt: Date;
  requestId: string | null;
  appVersion: string | null;
  feedback: { rating: number; comment: string | null } | null;
  row: TraceRow;
};

export async function loadAnswerDetail(messageId: string): Promise<AnswerDetail | null> {
  if (!/^[0-9a-f-]{36}$/i.test(messageId)) return null;
  const rows = await db.execute<{
    message_id: string;
    agent_id: string;
    agent_name: string;
    conversation_id: string;
    question: string | null;
    answer: string;
    created_at: string | Date;
    request_id: string | null;
    app_version: string | null;
    rating: number | null;
    comment: string | null;
    path: string | null;
    confidence: number | null;
    used_fallback: boolean;
    llm_failures: number;
    provider: string | null;
    model: string | null;
    trace: AnswerTrace;
  }>(sql`
    select t.message_id, t.agent_id, a.name as agent_name, m.conversation_id, q.content as question,
      m.content as answer, t.created_at, t.request_id, t.app_version, f.rating, f.comment,
      t.path, t.confidence, t.used_fallback, t.llm_failures, t.provider, t.model, t.trace
    from answer_traces t
    join messages m on m.id = t.message_id
    join agents a on a.id = t.agent_id
    left join feedback f on f.message_id = t.message_id
    left join lateral (
      select u.content from messages u
      where u.conversation_id = m.conversation_id and u.role = 'user' and u.created_at <= m.created_at
      order by u.created_at desc limit 1
    ) q on true
    where t.message_id = ${messageId}
    limit 1
  `);
  const row = [...rows][0];
  if (!row) return null;
  return {
    messageId: row.message_id,
    agentId: row.agent_id,
    agentName: row.agent_name,
    conversationId: row.conversation_id,
    question: row.question ?? "",
    answer: row.answer,
    askedAt: new Date(row.created_at),
    requestId: row.request_id,
    appVersion: row.app_version,
    feedback: row.rating === null ? null : { rating: Number(row.rating), comment: row.comment },
    row: {
      path: row.path,
      confidence: row.confidence === null ? null : Number(row.confidence),
      usedFallback: Boolean(row.used_fallback),
      llmFailures: Number(row.llm_failures ?? 0),
      provider: row.provider,
      model: row.model,
      // Older rows may lack a list; the diagnosis reads both.
      trace: {
        ...(row.trace ?? {}),
        retrievals: row.trace?.retrievals ?? [],
        llmCalls: row.trace?.llmCalls ?? [],
      },
    },
  };
}

/** A Postgres regex for a needle, so "2500" also finds "2,500". */
function anchorPattern(needles: ReturnType<typeof expectedNeedles>) {
  const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (needles.emails[0]) return escape(needles.emails[0]);
  const number = needles.numbers.sort((a, b) => b.length - a.length)[0];
  if (number) return `(^|[^0-9])${number.split("").map(escape).join(",?")}([^0-9]|$)`;
  const word = [...needles.words].sort((a, b) => b.length - a.length)[0];
  return word ? escape(word) : null;
}

const LIVE_WINDOW = 60;

/**
 * The facts `diagnoseExpected` needs: stored passages that state the expected
 * answer, pages the crawls could not index, and where search ranks the first
 * matching passage today. The live search costs one embedding, no model call.
 */
export async function checkExpected(detail: AnswerDetail, expected: string): Promise<ExpectedCheck> {
  const needles = expectedNeedles(expected);
  const pattern = anchorPattern(needles);
  const candidates = pattern
    ? await db.execute<{ chunk_id: string; title: string; url: string | null; content: string }>(sql`
        select c.id as chunk_id, d.title, d.canonical_url as url, c.content
        from chunks c join documents d on d.id = c.document_id
        where c.agent_id = ${detail.agentId} and c.content ~* ${pattern}
        limit 400
      `)
    : [];
  const matches = [...candidates]
    .filter((candidate) => passageStates(candidate.content, needles))
    .slice(0, 10)
    .map((candidate) => ({
      chunkId: candidate.chunk_id,
      title: candidate.title,
      url: candidate.url,
      excerpt: candidate.content.replace(/\s+/g, " ").slice(0, 280),
    }));
  // Pages skipped on purpose (robots.txt, excluded paths) are not a lead.
  const unindexed = await db.execute<{ url: string; outcome: string; reason: string | null; total: number }>(sql`
    select p.url, p.outcome, p.reason, count(*) over ()::int as total
    from crawl_pages p join sources s on s.id = p.source_id
    where s.agent_id = ${detail.agentId} and p.outcome in ('failed', 'blocked', 'thin', 'redirected')
      and not (p.outcome = 'blocked' and coalesce(p.reason, '') ilike 'skipped%')
    order by case p.outcome when 'failed' then 0 when 'thin' then 1 else 2 end, p.url
    limit 25
  `);
  let liveRank: number | null = null;
  if (matches.length && detail.question) {
    try {
      const ids = new Set(matches.map((match) => match.chunkId));
      const hits = await hybridRetrieve(detail.agentId, detail.question, LIVE_WINDOW);
      const index = hits.findIndex((hit) => ids.has(hit.chunkId));
      liveRank = index >= 0 ? index + 1 : null;
    } catch {
      liveRank = null;
    }
  }
  return {
    expected,
    answer: detail.answer,
    matches,
    unindexedPages: [...unindexed].map(({ url, outcome, reason }) => ({ url, outcome, reason })),
    unindexedTotal: Number([...unindexed][0]?.total ?? 0),
    liveRank,
    liveWindow: LIVE_WINDOW,
  };
}
