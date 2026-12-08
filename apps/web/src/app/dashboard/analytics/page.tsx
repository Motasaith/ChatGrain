import { BarChart3, Bot, CircleHelp, MessageCircleMore, MessageSquareQuote, ShieldCheck, ThumbsDown, ThumbsUp, Timer, UsersRound } from "lucide-react";
import { and, eq, notInArray, sql } from "drizzle-orm";
import Link from "next/link";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { unansweredQuestions } from "@/lib/analytics/unanswered";
import { excerpt, feedbackFilter, recentFeedback, type FeedbackFilter } from "@/lib/analytics/feedback";
import { PinGapButton } from "@/components/app/pin-gap-button";
import { db } from "@/lib/db/client";
import { agents, conversations, feedback, messages } from "@/lib/db/schema";
import { NON_VISITOR_CHANNELS } from "@/lib/chat/sandbox";

export default async function AnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{ feedback?: string | string[] }>;
}) {
  const [workspace, params] = await Promise.all([getWorkspaceContext(), searchParams]);
  const filter = feedbackFilter(params.feedback);
  const [gaps, votes] = await Promise.all([
    unansweredQuestions(workspace.workspaceId),
    recentFeedback(workspace.workspaceId, { filter }),
  ]);
  const [summary] = await db
    .select({
      conversations: sql<number>`count(distinct ${conversations.id})::int`,
      // The widget's per-browser visitor id; a conversation without one (an
      // API or voice caller) counts as its own visitor. session_id is new for
      // every conversation, so counting it made "visitors" equal "conversations".
      visitors: sql<number>`count(distinct coalesce(${conversations.externalUserId}, ${conversations.sessionId}))::int`,
      // Answered without a person: no ticket opened and no operator reply.
      // Counting status = 'resolved' showed 0%, because nothing marks a
      // conversation resolved unless an operator clicks it.
      resolved: sql<number>`count(distinct ${conversations.id}) filter (where not exists (select 1 from tickets ht where ht.conversation_id = ${conversations.id}) and not exists (select 1 from messages hm where hm.conversation_id = ${conversations.id} and hm.role = 'operator'))::int`,
      averageLatency: sql<number>`coalesce(avg(${messages.latencyMs}) filter (where ${messages.role} = 'assistant'), 0)::int`,
    })
    .from(agents)
    .leftJoin(
      conversations,
      and(
        eq(conversations.agentId, agents.id),
        notInArray(conversations.channel, NON_VISITOR_CHANNELS),
      ),
    )
    .leftJoin(messages, eq(messages.conversationId, conversations.id))
    .where(eq(agents.workspaceId, workspace.workspaceId));
  const [ratings] = await db
    .select({
      positive: sql<number>`count(*) filter (where ${feedback.rating} = 1)::int`,
      total: sql<number>`count(*)::int`,
    })
    .from(feedback)
    .innerJoin(messages, eq(messages.id, feedback.messageId))
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .innerJoin(agents, eq(agents.id, conversations.agentId))
    .where(
      and(
        eq(agents.workspaceId, workspace.workspaceId),
        notInArray(conversations.channel, NON_VISITOR_CHANNELS),
      ),
    );
  const series = await db.execute<{
    day: string;
    value: number;
  }>(sql`
    with days as (
      select generate_series(current_date - interval '13 days', current_date, interval '1 day')::date as day
    )
    select to_char(days.day, 'Mon DD') as day, count(c.id)::int as value
    from days
    -- The workspace filter has to sit inside the join. It used to be on a
    -- second LEFT JOIN, which removes nothing, so every customer's chart
    -- counted every workspace's conversations on the platform.
    left join (
      select c.id, c.created_at
      from ${conversations} c
      join ${agents} a on a.id = c.agent_id
      where a.workspace_id = ${workspace.workspaceId}
        and c.channel not in (${sql.join(NON_VISITOR_CHANNELS.map((channel) => sql`${channel}`), sql`, `)})
    ) c on c.created_at::date = days.day
    group by days.day order by days.day
  `);
  const max = Math.max(1, ...series.map((row) => Number(row.value)));
  const csat = ratings?.total ? Math.round(Number(ratings.positive) / Number(ratings.total) * 100) : 0;
  const resolution = summary?.conversations ? Math.round(Number(summary.resolved) / Number(summary.conversations) * 100) : 0;

  return (
    <>
      <div className="page-heading">
        <div><span className="page-eyebrow">Analytics</span><h1>Answer quality at a glance</h1><p>Measure usage, speed, resolution, and visitor feedback.</p></div>
      </div>
      <div className="stats-grid">
        <Metric icon={MessageCircleMore} label="Conversations" value={Number(summary?.conversations || 0).toLocaleString()} detail="All time" />
        <Metric icon={ShieldCheck} label="Handled by AI" value={summary?.conversations ? `${resolution}%` : "-"} detail="No ticket or operator reply" />
        <Metric icon={ThumbsUp} label="Helpful answers" value={ratings?.total ? `${csat}%` : "—"} detail={`${Number(ratings?.total || 0)} ratings`} />
        <Metric icon={Timer} label="Average response" value={`${Number(summary?.averageLatency || 0)} ms`} detail="Server latency" />
      </div>
      <div className="analytics-grid">
        <section className="data-card chart-card">
          <div className="data-toolbar"><span><BarChart3 size={15} /> Conversation volume</span><i>Last 14 days</i></div>
          <div className="bar-chart">
            {series.map((row) => (
              <div key={row.day}>
                <span title={`${row.day}: ${row.value}`} style={{ height: `${Math.max(3, Number(row.value) / max * 100)}%` }} />
                <small>{row.day.split(" ")[1]}</small>
              </div>
            ))}
          </div>
        </section>
        <section className="data-card quality-card">
          <div className="data-toolbar"><span><Bot size={15} /> Quality signals</span></div>
          <div className="quality-ring" style={{ "--quality": `${csat * 3.6}deg` } as React.CSSProperties}>
            <div><strong>{ratings?.total ? `${csat}%` : "—"}</strong><small>helpful</small></div>
          </div>
          <p>Collect more visitor feedback to make this signal more representative.</p>
          <div className="quality-row"><span><UsersRound size={13} /> Unique visitors</span><b>{Number(summary?.visitors || 0)}</b></div>
        </section>
      </div>
      <section className="data-card gaps-card">
        <div className="data-toolbar">
          <span><CircleHelp size={15} /> Questions you could not answer</span>
          <small>Last 30 days</small>
        </div>
        {gaps.length ? (
          <>
            <p className="gaps-intro">
              Each of these is a visitor who left without an answer. Add the
              missing content to a source, or pin an answer, and the agent
              handles it next time.
            </p>
            <ol className="gaps-list">
              {gaps.map((gap) => (
                <li key={`${gap.conversationId}-${gap.question}`}>
                  <span className="gaps-count" title={`Asked ${gap.count} times`}>
                    {gap.count}&times;
                  </span>
                  <span className="gaps-body">
                    <b>{gap.question}</b>
                    {gap.variants.length ? (
                      <small>Also asked: {gap.variants.join(" · ")}</small>
                    ) : null}
                    <em>
                      {gap.agentName} · last asked{" "}
                      {gap.lastAskedAt.toLocaleDateString()}
                    </em>
                  </span>
                  <span className="gaps-actions">
                    <PinGapButton
                      agentId={gap.agentId}
                      question={gap.question}
                      variants={gap.variants}
                    />
                    <Link
                      href={`/dashboard/activity/${gap.conversationId}`}
                      title="Open the conversation"
                    >
                      Open
                    </Link>
                  </span>
                </li>
              ))}
            </ol>
          </>
        ) : (
          <p className="gaps-empty">
            Nothing unanswered in the last 30 days. This fills up as visitors
            ask things your sources do not cover.
          </p>
        )}
      </section>
      <section className="data-card feedback-card" id="feedback">
        <div className="data-toolbar">
          <span><MessageSquareQuote size={15} /> Visitor feedback</span>
          <nav className="feedback-filter" aria-label="Filter feedback">
            {(
              [
                ["all", "All"],
                ["not_helpful", "Not helpful"],
                ["helpful", "Helpful"],
              ] as Array<[FeedbackFilter, string]>
            ).map(([value, label]) => (
              <Link
                key={value}
                href={value === "all" ? "/dashboard/analytics#feedback" : `/dashboard/analytics?feedback=${value}#feedback`}
                aria-current={filter === value ? "page" : undefined}
                scroll={false}
              >
                {label}
              </Link>
            ))}
          </nav>
        </div>
        {votes.length ? (
          <ol className="feedback-list">
            {votes.map((vote) => (
              <li key={`${vote.conversationId}-${vote.ratedAt.toISOString()}`}>
                <span
                  className={`feedback-vote ${vote.rating > 0 ? "is-up" : "is-down"}`}
                  title={vote.rating > 0 ? "Helpful" : "Not helpful"}
                >
                  {vote.rating > 0 ? <ThumbsUp size={14} /> : <ThumbsDown size={14} />}
                </span>
                <span className="feedback-body">
                  {vote.question ? <b>{vote.question}</b> : null}
                  <small>Answer: {excerpt(vote.answer)}</small>
                  {vote.comment ? <q>{vote.comment}</q> : null}
                  <em>
                    {vote.agentName} · {vote.ratedAt.toLocaleDateString()}
                  </em>
                </span>
                {vote.rating < 0 && vote.question ? (
                  <PinGapButton
                    agentId={vote.agentId}
                    initialAnswer={vote.answer}
                    label="Correct answer"
                    question={vote.question}
                    variants={[]}
                  />
                ) : null}
                <Link href={`/dashboard/activity/${vote.conversationId}`} title="Open the conversation">
                  Open
                </Link>
              </li>
            ))}
          </ol>
        ) : (
          <p className="gaps-empty">
            {filter === "all"
              ? "No ratings yet. Visitors can mark each answer Helpful or Not helpful in the chat, and leave a note when it missed."
              : "No ratings of this kind yet."}
          </p>
        )}
      </section>
    </>
  );
}

function Metric({ icon: Icon, label, value, detail }: { icon: typeof Bot; label: string; value: string; detail: string }) {
  return <article className="stat-card"><div><span>{label}</span><Icon size={17} /></div><strong>{value}</strong><small>{detail}</small></article>;
}
