import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CircleCheck, CircleDashed, CircleX, TriangleAlert } from "lucide-react";
import { CopyReportButton } from "@/components/app/copy-report-button";
import { canDiagnoseRole } from "@/lib/auth/roles";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { diagnoseExpected, diagnoseTrace, diagnosisReport, type StepStatus } from "@/lib/diagnostics/diagnose";
import { checkExpected, loadAnswerDetail } from "@/lib/diagnostics/diagnose-data";

const ICONS: Record<StepStatus, typeof CircleCheck> = {
  ok: CircleCheck,
  failed: CircleX,
  warn: TriangleAlert,
  skipped: CircleDashed,
};

/**
 * One answer, step by step: what happened to the question, where it broke,
 * and, given what the answer should have said, the step that lost it.
 */
export default async function DiagnoseAnswerPage({
  params,
  searchParams,
}: {
  params: Promise<{ messageId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await getWorkspaceContext();
  if (!canDiagnoseRole(context.platformRole)) notFound();
  const [{ messageId }, query] = await Promise.all([params, searchParams]);
  const detail = await loadAnswerDetail(messageId);
  if (!detail) notFound();
  const expectedParam = Array.isArray(query.expected) ? query.expected[0] : query.expected;
  const expected = expectedParam?.trim().slice(0, 500) || "";
  const check = expected ? await checkExpected(detail, expected) : null;
  const diagnosis = check ? diagnoseExpected(detail.row, check) : diagnoseTrace(detail.row);
  const report = diagnosisReport({
    agentName: detail.agentName,
    question: detail.question,
    answer: detail.answer,
    askedAt: detail.askedAt,
    requestId: detail.requestId,
    appVersion: detail.appVersion,
    row: detail.row,
    diagnosis,
    expected: expected || undefined,
    feedback: detail.feedback,
  });

  return (
    <>
      <Link className="quiet-back-link" href="/dashboard/diagnose">
        <ArrowLeft size={14} /> All problem answers
      </Link>
      <div className="diagnose-detail">
        <section className="data-card diagnose-exchange">
          <small>
            {detail.agentName} · {detail.askedAt.toISOString().slice(0, 16).replace("T", " ")} UTC · request{" "}
            <code>{detail.requestId ?? "none"}</code>
          </small>
          <h2>{detail.question || "(no question text)"}</h2>
          <p>{detail.answer}</p>
          {detail.feedback ? (
            <p className="admin-muted">
              Visitor rated it {detail.feedback.rating > 0 ? "helpful" : "not helpful"}
              {detail.feedback.comment ? `: "${detail.feedback.comment}"` : "."}
            </p>
          ) : null}
        </section>

        <section className="data-card">
          <h2>Verdict</h2>
          <p className="diagnose-verdict">{diagnosis.verdict}</p>
          <ol className="diagnose-steps">
            {diagnosis.steps.map((step) => {
              const Icon = ICONS[step.status];
              return (
                <li className={`is-${step.status}`} key={step.key}>
                  <Icon size={16} />
                  <div>
                    <b>{step.label}</b>
                    <p>{step.detail}</p>
                    {step.file ? <code>{step.file}</code> : null}
                  </div>
                </li>
              );
            })}
          </ol>
        </section>

        <section className="data-card">
          <h2>What should it have said?</h2>
          <p className="admin-muted">
            Type the fact the answer needed, for example &quot;2 to 4 working days&quot; or
            &quot;support@shop.pk&quot;. The page follows it through the crawl, search, evidence selection and
            the model, and names the step where it was lost.
          </p>
          <form className="diagnose-expected" method="get">
            <input defaultValue={expected} name="expected" placeholder="The right answer, or the key fact in it" />
            <button type="submit">Find where it was lost</button>
          </form>
          {check?.matches.length ? (
            <details>
              <summary>
                {check.matches.length} stored {check.matches.length === 1 ? "passage states" : "passages state"} it
              </summary>
              <ul className="diagnose-matches">
                {check.matches.map((match) => (
                  <li key={match.chunkId}>
                    <b>{match.title}</b> {match.url ? <a href={match.url}>{match.url}</a> : null}
                    <p>{match.excerpt}</p>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </section>

        <section className="data-card">
          <h2>Report for an AI</h2>
          <p className="admin-muted">
            Everything above with the search results and model calls, ready to paste into Claude or another
            assistant. It holds no API keys and none of the visitor&apos;s profile (name, email, location); only
            what they typed is included, so check the question for personal details before sharing it.
          </p>
          <CopyReportButton report={report} />
          <details>
            <summary>Show the report</summary>
            <pre className="diagnose-report">{report}</pre>
          </details>
          <p className="admin-muted">
            <Link href={`/dashboard/activity/${detail.conversationId}`}>Open the conversation</Link> (workspace
            members and administrators only).
          </p>
        </section>
      </div>
    </>
  );
}
