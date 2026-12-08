import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { NON_VISITOR_CHANNELS } from "@/lib/chat/sandbox";

export type FeedbackFilter = "all" | "helpful" | "not_helpful";

export type FeedbackEntry = {
  rating: 1 | -1;
  comment: string | null;
  ratedAt: Date;
  question: string | null;
  answer: string;
  conversationId: string;
  agentId: string;
  agentName: string;
};

/** Reads ?feedback= from the page URL; anything unknown means all. */
export function feedbackFilter(value: string | string[] | undefined): FeedbackFilter {
  return value === "helpful" || value === "not_helpful" ? value : "all";
}

/**
 * The Helpful / Not helpful votes visitors left, newest first, with the answer
 * they rated, the question that led to it and any note they wrote.
 *
 * The widget tells a visitor "the team will see your note", but until this the
 * dashboard only showed the overall helpful percentage, so no note was ever
 * readable. The question is the visitor's last message before the rated
 * answer, found by walking back in that conversation, as in unanswered.ts.
 */
export async function recentFeedback(
  workspaceId: string,
  { filter = "all", limit = 50 }: { filter?: FeedbackFilter; limit?: number } = {},
): Promise<FeedbackEntry[]> {
  type Row = {
    rating: number;
    comment: string | null;
    rated_at: string | Date;
    question: string | null;
    answer: string;
    conversation_id: string;
    agent_id: string;
    agent_name: string;
  };
  const rating =
    filter === "helpful" ? sql`and f.rating = 1` : filter === "not_helpful" ? sql`and f.rating = -1` : sql``;
  const result = await db.execute<Row>(sql`
    select
      f.rating,
      nullif(trim(f.comment), '') as comment,
      f.created_at as rated_at,
      q.content as question,
      m.content as answer,
      c.id as conversation_id,
      a.id as agent_id,
      a.name as agent_name
    from feedback f
    join messages m on m.id = f.message_id
    join conversations c on c.id = m.conversation_id
    join agents a on a.id = c.agent_id
    left join lateral (
      select u.content
      from messages u
      where u.conversation_id = m.conversation_id
        and u.role = 'user'
        and u.created_at <= m.created_at
      order by u.created_at desc
      limit 1
    ) q on true
    where a.workspace_id = ${workspaceId}
      and c.channel not in (${sql.join(NON_VISITOR_CHANNELS.map((channel) => sql`${channel}`), sql`, `)})
      ${rating}
    order by f.created_at desc
    limit ${limit}
  `);
  return result.map((row) => ({
    rating: Number(row.rating) > 0 ? 1 : -1,
    comment: row.comment,
    ratedAt: new Date(row.rated_at),
    question: row.question,
    answer: row.answer,
    conversationId: row.conversation_id,
    agentId: row.agent_id,
    agentName: row.agent_name,
  }));
}

/** Shortens an answer for a list row, on a word boundary. */
export function excerpt(value: string, max = 220) {
  const flat = value.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
