import Link from "next/link";
import { notFound } from "next/navigation";
import { Stethoscope, ThumbsDown } from "lucide-react";
import { canDiagnoseRole } from "@/lib/auth/roles";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import {
  PROBLEM_KINDS,
  agentsWithAnswers,
  listProblemAnswers,
  problemKind,
} from "@/lib/diagnostics/diagnose-data";

const PATH_LABELS: Record<string, string> = {
  no_answer: "Could not answer",
  unsupported: "Model declined",
  extractive: "No model, pasted text",
  list_fallback: "No model, list",
  handoff: "Sent to contact form",
  generated: "Answered",
  pinned: "Pinned answer",
  small_talk: "Small talk",
  action: "Action",
};

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Answers that went wrong, for developers. Every row opens the step-by-step
 * diagnosis of that one answer.
 */
export default async function DiagnosePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await getWorkspaceContext();
  if (!canDiagnoseRole(context.platformRole)) notFound();
  const params = await searchParams;
  const kind = problemKind(params.kind);
  const days = Math.min(90, Math.max(1, Number(first(params.days)) || 7));
  const agentId = /^[0-9a-f-]{36}$/i.test(first(params.agent) ?? "") ? first(params.agent) : undefined;
  const query = first(params.q)?.trim().slice(0, 200) || undefined;
  const [rows, agentList] = await Promise.all([
    listProblemAnswers({ kind, agentId, days, query }),
    agentsWithAnswers(days),
  ]);

  return (
    <>
      <div className="page-heading">
        <div>
          <span className="page-eyebrow">
            <Stethoscope size={13} /> Answer diagnosis
          </span>
          <h1>Why did this answer fail?</h1>
          <p>
            Answers that went wrong, across every chatbot. Open one to see each step it went through, where it broke,
            and a report to hand to an AI.
          </p>
        </div>
      </div>

      <form className="diagnose-filters" method="get">
        <select aria-label="Kind of problem" defaultValue={kind} name="kind">
          {PROBLEM_KINDS.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.label}
            </option>
          ))}
        </select>
        <select aria-label="Chatbot" defaultValue={agentId ?? ""} name="agent">
          <option value="">All chatbots</option>
          {agentList.map((agent) => (
            <option key={agent.id} value={agent.id}>
              {agent.name}
            </option>
          ))}
        </select>
        <select aria-label="Period" defaultValue={String(days)} name="days">
          {[1, 7, 30, 90].map((value) => (
            <option key={value} value={value}>
              Last {value === 1 ? "day" : `${value} days`}
            </option>
          ))}
        </select>
        <input aria-label="Search questions and answers" defaultValue={query} name="q" placeholder="Search question or answer" />
        <button type="submit">Show</button>
      </form>

      <section className="data-card">
        {rows.length ? (
          <ol className="diagnose-list">
            {rows.map((row) => (
              <li key={row.messageId}>
                <Link href={`/dashboard/diagnose/${row.messageId}`}>
                  <span className="diagnose-question">{row.question || "(no question text)"}</span>
                  <span className="diagnose-answer">{row.answer.replace(/\s+/g, " ").slice(0, 180)}</span>
                  <span className="diagnose-meta">
                    <i className={`status-pill ${row.path === "generated" || row.path === "pinned" ? "" : "status-review"}`}>
                      {PATH_LABELS[row.path ?? ""] ?? row.path ?? "unknown"}
                    </i>
                    {row.usedFallback ? <i className="status-pill status-review">Backup model</i> : null}
                    {row.llmFailures ? <i className="status-pill status-review">{row.llmFailures} failed AI calls</i> : null}
                    {row.rating === -1 ? (
                      <i className="status-pill status-review">
                        <ThumbsDown size={11} /> Not helpful
                      </i>
                    ) : null}
                    <em>
                      {row.agentName} · {row.createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC
                    </em>
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        ) : (
          <p className="gaps-empty">Nothing matches. Widen the period or pick &quot;Every answer&quot;.</p>
        )}
      </section>
    </>
  );
}
