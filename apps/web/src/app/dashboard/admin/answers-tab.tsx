import { sql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import type { AnswerTrace } from "@/lib/observability/request-context";
import { type AdminSearchParams, PAGE_SIZE, formatDate, likePattern, readPage, readParam } from "./shared";
import { AdminPanel, FilterChips, Pager, SearchForm, Toolbar } from "./ui";

type AnswerRow = {
  messageId: string;
  createdAt: string;
  agentName: string;
  question: string | null;
  answer: string;
  grounded: boolean | null;
  path: string | null;
  provider: string | null;
  model: string | null;
  usedFallback: boolean;
  llmFailures: number;
  confidence: number | null;
  latencyMs: number | null;
  appVersion: string | null;
  requestId: string | null;
  trace: AnswerTrace;
};

const PATHS = [
  { value: "", label: "All" },
  { value: "generated", label: "Generated" },
  { value: "no_answer", label: "No answer" },
  { value: "unsupported", label: "Declined" },
  { value: "extractive", label: "Pasted text" },
  { value: "small_talk", label: "Small talk" },
] as const;

/** Plain-language names for the answer paths, so the list reads without a key. */
const PATH_LABELS: Record<string, string> = {
  generated: "Written by the model from the evidence",
  extractive: "Model unavailable, sentences pasted from the pages",
  list_fallback: "Model unavailable, list built from the pages",
  no_answer: "Nothing relevant found, declined",
  unsupported: "Model read the pages and said they do not answer it",
  small_talk: "Small talk",
  character_decline: "Refused to reveal its setup",
  handoff: "Handed to a person",
  action: "An action (link or API) answered",
  pinned: "Pinned answer",
  latest_link: "Latest-post link",
  contextual_link: "Link from earlier in the conversation",
  image_page_match: "Matched an uploaded image to a page",
  image_no_match: "Could not match an uploaded image",
  reply_limit: "Monthly reply limit reached",
};

async function answerRows(params: AdminSearchParams, limit: number, offset: number) {
  const query = readParam(params, "q");
  const path = readParam(params, "path");
  const fallback = readParam(params, "fallback") === "1";
  const like = likePattern(query);
  return db.execute<AnswerRow>(sql`
    select
      t.message_id as "messageId",
      t.created_at as "createdAt",
      a.name as "agentName",
      (
        select u.content from messages u
        where u.conversation_id = m.conversation_id and u.role = 'user'
          and u.created_at <= m.created_at
        order by u.created_at desc limit 1
      ) as question,
      m.content as answer,
      m.grounded,
      t.path, t.provider, t.model,
      t.used_fallback as "usedFallback",
      t.llm_failures as "llmFailures",
      t.confidence,
      t.latency_ms as "latencyMs",
      t.app_version as "appVersion",
      t.request_id as "requestId",
      t.trace
    from answer_traces t
    join messages m on m.id = t.message_id
    join agents a on a.id = t.agent_id
    where true
      ${path ? sql`and t.path = ${path}` : sql``}
      ${fallback ? sql`and t.used_fallback` : sql``}
      ${
        query
          ? sql`and (
              a.name ilike ${like}
              or m.content ilike ${like}
              or t.request_id = ${query}
              or t.message_id::text = ${query}
              or exists (
                select 1 from messages u
                where u.conversation_id = m.conversation_id and u.role = 'user'
                  and u.content ilike ${like}
              )
            )`
          : sql``
      }
    order by t.created_at desc
    limit ${limit} offset ${offset}
  `);
}

async function dayCounts() {
  const [row] = await db.execute<{ total: number; fallback: number; failures: number; noAnswer: number }>(sql`
    select
      count(*)::int as total,
      count(*) filter (where used_fallback)::int as fallback,
      count(*) filter (where llm_failures > 0)::int as failures,
      count(*) filter (where path in ('no_answer', 'unsupported'))::int as "noAnswer"
    from answer_traces
    where created_at > now() - interval '1 day'
  `);
  return row;
}

function score(value: number) {
  return value.toFixed(2);
}

function TraceDetail({ row }: { row: AnswerRow }) {
  const trace = row.trace;
  const picked = new Set(trace.selection?.picked ?? []);
  const shown = new Set(trace.evidence ?? []);
  return (
    <div className="admin-trace">
      <dl className="admin-facts">
        <div><dt>How</dt><dd>{PATH_LABELS[row.path ?? ""] ?? row.path ?? "Not recorded"}</dd></div>
        <div>
          <dt>Answered by</dt>
          <dd>
            {row.model ? `${row.model} (${row.provider})` : "No model wrote this reply"}
            {row.usedFallback ? " · backup used" : ""}
          </dd>
        </div>
        <div><dt>Confidence</dt><dd>{row.confidence === null ? "-" : score(row.confidence)}</dd></div>
        <div><dt>Time</dt><dd>{row.latencyMs === null ? "-" : `${(row.latencyMs / 1000).toFixed(1)} s`}</dd></div>
        <div><dt>Code version</dt><dd>{row.appVersion ?? "unknown"}</dd></div>
        <div><dt>Request</dt><dd><code>{row.requestId ?? "-"}</code></dd></div>
      </dl>

      {trace.llmCalls.length ? (
        <>
          <h4>Model calls</h4>
          <table className="admin-table">
            <thead><tr><th>Step</th><th>Provider</th><th>Model</th><th>Result</th><th>Time</th></tr></thead>
            <tbody>
              {trace.llmCalls.map((call, index) => (
                <tr key={index}>
                  <td>{call.step}</td>
                  <td>{call.provider}{call.attempt > 0 ? " (fallback)" : ""}</td>
                  <td>{call.model}</td>
                  <td className={call.outcome === "ok" ? undefined : "admin-warn-text"}>
                    {call.outcome}{call.status && call.outcome !== "ok" ? ` ${call.status}` : ""}
                  </td>
                  <td>{(call.ms / 1000).toFixed(1)} s</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}

      {trace.rewrite ? <p><b>Search reworded to:</b> {trace.rewrite}</p> : null}

      {trace.retrievals.map((retrieval, index) => (
        <div key={index}>
          <h4>
            Search {index + 1}: <code>{retrieval.terms.join(" ") || retrieval.query.slice(0, 80)}</code>{" "}
            <small className="admin-muted">{retrieval.ms} ms</small>
          </h4>
          <table className="admin-table">
            <thead>
              <tr><th>#</th><th>Page and passage</th><th>Rank</th><th>Vector</th><th>Words</th><th>Title</th><th>Used</th></tr>
            </thead>
            <tbody>
              {retrieval.hits.map((hit, position) => (
                <tr key={hit.chunkId}>
                  <td>{position + 1}</td>
                  <td>
                    <b>{hit.title}</b>
                    <small className="admin-muted admin-block">{hit.excerpt}</small>
                  </td>
                  <td>{score(hit.rank)}</td>
                  <td>{score(hit.vector)}</td>
                  <td>{score(hit.lexical)}</td>
                  <td>{score(hit.titleScore)}</td>
                  <td>
                    {picked.has(hit.chunkId) ? "picked" : shown.has(hit.chunkId) ? "shown" : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      {trace.selection ? (
        <p className="admin-muted">
          The model was offered {trace.selection.candidates.length} passages and{" "}
          {trace.selection.picked === null
            ? "its choice could not be read, so search order was used"
            : `kept ${trace.selection.picked.length}`}
          .
        </p>
      ) : null}
      {trace.extraEvidence?.length ? (
        <p className="admin-muted">
          Added ahead of search:{" "}
          {trace.extraEvidence
            .map((id) => (id.startsWith("catalogue:") ? "the product catalogue" : `passage ${id.slice(0, 8)}`))
            .join(", ")}
          {trace.selection?.picked
            ? `; kept ${trace.extraEvidence.filter((id) => trace.selection?.picked?.includes(id)).length}`
            : ""}
          .
        </p>
      ) : null}
    </div>
  );
}

export async function AnswersTab({ params }: { params: AdminSearchParams }) {
  const query = readParam(params, "q");
  const path = readParam(params, "path");
  const fallback = readParam(params, "fallback");
  const page = readPage(params);
  const filters = { q: query, path, fallback };

  let rows: AnswerRow[];
  let counts: Awaited<ReturnType<typeof dayCounts>> | undefined;
  try {
    [rows, counts] = await Promise.all([
      answerRows(params, PAGE_SIZE + 1, page * PAGE_SIZE).then((result) => [...result]),
      dayCounts(),
    ]);
  } catch {
    return (
      <AdminPanel title="Answers">
        <p className="admin-empty">
          Answer traces are not available yet. Apply <code>drizzle/0036_answer_traces.sql</code> to the database.
        </p>
      </AdminPanel>
    );
  }
  const shown = rows.slice(0, PAGE_SIZE);

  return (
    <AdminPanel
      action={
        counts ? (
          <span className="admin-log-summary">
            Last 24h: {counts.total} answers · <b className="log-level-warn">{counts.fallback} used the backup</b> ·{" "}
            <b className="log-level-error">{counts.failures} had a model failure</b> · {counts.noAnswer} declined
          </span>
        ) : null
      }
      description="Every reply with how it was produced: what search found, what the model was shown, and which model wrote it. Open a row for the detail."
      title="Answers"
    >
      <Toolbar>
        <SearchForm
          filters={{ path, fallback }}
          placeholder="Question, answer, agent or request id"
          query={query}
          tab="answers"
        />
        <FilterChips current={path} filters={filters} name="path" options={[...PATHS]} tab="answers" />
        <FilterChips
          current={fallback}
          filters={filters}
          name="fallback"
          options={[
            { value: "", label: "Any model" },
            { value: "1", label: "Backup used" },
          ]}
          tab="answers"
        />
      </Toolbar>
      <div className="admin-log-stream">
        {shown.map((row) => (
          <details key={row.messageId}>
            <summary>
              <time dateTime={new Date(row.createdAt).toISOString()} title={formatDate(row.createdAt)}>
                {new Date(row.createdAt).toLocaleString("en", {
                  month: "short",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </time>
              <span className={`admin-answer-path ${row.usedFallback || row.llmFailures ? "log-level-warn" : ""}`}>
                {row.path ?? "?"}
              </span>
              <span className="admin-log-service">{row.agentName}</span>
              <span className="admin-log-message">
                {(row.question ?? "").slice(0, 120)}
                {row.model ? ` → ${row.model}` : ""}
              </span>
            </summary>
            <p><b>Q:</b> {row.question}</p>
            <p><b>A:</b> {row.answer.slice(0, 1_200)}</p>
            <TraceDetail row={row} />
          </details>
        ))}
        {shown.length ? null : (
          <p className="admin-empty">{query || path || fallback ? "No answers match." : "Answers will appear here as they are given."}</p>
        )}
      </div>
      <Pager filters={filters} hasMore={rows.length > PAGE_SIZE} page={page} shown={shown.length} tab="answers" />
    </AdminPanel>
  );
}
