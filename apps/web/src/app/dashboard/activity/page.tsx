import Link from "next/link";
import { Bot, ChevronRight, Inbox, MessageCircleMore, ThumbsDown, ThumbsUp } from "lucide-react";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { db } from "@/lib/db/client";
import { agents, conversations, messages } from "@/lib/db/schema";
import { SANDBOX_CHANNEL } from "@/lib/chat/sandbox";
import { relativeTime } from "@/lib/format";

/** Votes in one conversation, counted in a subquery so the message join is not multiplied. */
function votes(rating: 1 | -1) {
  return sql<number>`(
    select count(*)::int from feedback f
    join messages fm on fm.id = f.message_id
    where fm.conversation_id = ${conversations.id} and f.rating = ${rating}
  )`;
}

export default async function ActivityPage({
  searchParams,
}: {
  searchParams: Promise<{ feedback?: string | string[] }>;
}) {
  const [workspace, params] = await Promise.all([getWorkspaceContext(), searchParams]);
  const notHelpfulOnly = params.feedback === "not_helpful";
  const rows = await db
    .select({
      id: conversations.id,
      agentName: agents.name,
      agentColor: agents.primaryColor,
      status: conversations.status,
      visitorName: conversations.visitorName,
      visitorEmail: conversations.visitorEmail,
      topic: conversations.topic,
      lastMessageAt: conversations.lastMessageAt,
      messageCount: sql<number>`count(${messages.id})::int`,
      helpful: votes(1),
      notHelpful: votes(-1),
    })
    .from(conversations)
    .innerJoin(agents, eq(agents.id, conversations.agentId))
    .leftJoin(messages, eq(messages.conversationId, conversations.id))
    .where(
      and(
        eq(agents.workspaceId, workspace.workspaceId),
        // Administrators' sandbox conversations are not this workspace's
        // conversations. They are scratch data from a support session, deleted
        // when it ends, and the customer should never have seen them at all.
        ne(conversations.channel, SANDBOX_CHANNEL),
        notHelpfulOnly ? sql`${votes(-1)} > 0` : undefined,
      ),
    )
    .groupBy(conversations.id, agents.id)
    .orderBy(desc(conversations.lastMessageAt))
    .limit(100);

  return (
    <>
      <div className="page-heading">
        <div><span className="page-eyebrow">Activity</span><h1>Conversation inbox</h1><p>Review answers, citations, feedback, and handoffs.</p></div>
      </div>
      <section className="data-card">
        <div className="data-toolbar">
          <span><Inbox size={15} /> {notHelpfulOnly ? "Rated not helpful" : "All conversations"}</span>
          <nav className="feedback-filter" aria-label="Filter conversations">
            <Link href="/dashboard/activity" aria-current={notHelpfulOnly ? undefined : "page"}>All</Link>
            <Link href="/dashboard/activity?feedback=not_helpful" aria-current={notHelpfulOnly ? "page" : undefined}>Not helpful</Link>
          </nav>
          <i>{rows.length} shown</i>
        </div>
        {rows.length ? (
          <div className="inbox-list">
            {rows.map((row) => (
              <Link href={`/dashboard/activity/${row.id}`} key={row.id}>
                <span className="conversation-avatar" style={{ background: row.agentColor }}>
                  {(row.visitorName || "V")[0].toUpperCase()}
                </span>
                <div>
                  <b>{row.visitorName || row.visitorEmail || "Anonymous visitor"}</b>
                  <small>
                    {row.topic || "General question"} · {row.agentName}
                    {row.helpful ? <em className="feedback-count is-up" title={`${row.helpful} helpful`}><ThumbsUp size={11} /> {row.helpful}</em> : null}
                    {row.notHelpful ? <em className="feedback-count is-down" title={`${row.notHelpful} not helpful`}><ThumbsDown size={11} /> {row.notHelpful}</em> : null}
                  </small>
                </div>
                <span><MessageCircleMore size={12} /> {row.messageCount}</span>
                <i className={`status-pill status-${row.status}`}>{row.status}</i>
                <time>{relativeTime(row.lastMessageAt)}</time>
                <ChevronRight size={15} />
              </Link>
            ))}
          </div>
        ) : (
          <div className="data-empty"><Bot size={25} /><b>{notHelpfulOnly ? "No conversations rated not helpful" : "No conversations yet"}</b><span>{notHelpfulOnly ? "When a visitor marks an answer Not helpful, the conversation shows up here." : "Messages from your playground and widgets will appear here."}</span></div>
        )}
      </section>
    </>
  );
}
