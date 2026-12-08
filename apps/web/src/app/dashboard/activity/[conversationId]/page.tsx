import { and, asc, eq, inArray } from "drizzle-orm";
import { ArrowLeft, Bot, ExternalLink, ShieldCheck, ThumbsDown, ThumbsUp, UserRound } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ConversationActions } from "@/components/app/conversation-actions";
import { PinGapButton } from "@/components/app/pin-gap-button";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { db } from "@/lib/db/client";
import {
  agents,
  conversations,
  feedback,
  messageAttachments,
  messages,
  tickets,
} from "@/lib/db/schema";

export default async function ConversationPage({ params }: { params: Promise<{ conversationId: string }> }) {
  const [{ conversationId }, workspace] = await Promise.all([params, getWorkspaceContext()]);
  const [conversation] = await db
    .select({ conversation: conversations, agent: agents })
    .from(conversations)
    .innerJoin(agents, eq(agents.id, conversations.agentId))
    .where(and(eq(conversations.id, conversationId), eq(agents.workspaceId, workspace.workspaceId)))
    .limit(1);
  if (!conversation) notFound();
  const history = await db.select().from(messages).where(eq(messages.conversationId, conversationId)).orderBy(asc(messages.createdAt));
  const attachments = await db
    .select()
    .from(messageAttachments)
    .where(eq(messageAttachments.conversationId, conversationId));
  const ratings = history.length
    ? await db
        .select({ messageId: feedback.messageId, rating: feedback.rating, comment: feedback.comment })
        .from(feedback)
        .where(inArray(feedback.messageId, history.map((message) => message.id)))
    : [];
  const ratingFor = new Map(ratings.map((entry) => [entry.messageId, entry]));
  const [ticket] = await db
    .select()
    .from(tickets)
    .where(eq(tickets.conversationId, conversationId))
    .limit(1);

  return (
    <>
      <Link href="/dashboard/activity" className="quiet-back-link"><ArrowLeft size={14} /> Conversations</Link>
      <div className="conversation-page">
        <section className="conversation-transcript">
          <div className="panel-heading">
            <div><h2>{conversation.conversation.visitorName || "Anonymous visitor"}</h2><p>{conversation.agent.name} · {history.length} messages</p></div>
            <i className={`status-pill status-${conversation.conversation.status}`}>{conversation.conversation.status}</i>
          </div>
          <div className="transcript">
            {history.map((message, index) => (
              <article className={`transcript-${message.role}`} key={message.id}>
                <span>{message.role === "user" ? <UserRound size={14} /> : <Bot size={14} />}</span>
                <div>
                  <small>{message.role === "operator" ? "Operator" : message.role}</small>
                  <p>{message.content}</p>
                  {attachments.some(
                    (attachment) => attachment.messageId === message.id,
                  ) ? (
                    <div className="transcript-attachments">
                      {attachments
                        .filter(
                          (attachment) => attachment.messageId === message.id,
                        )
                        .map((attachment) =>
                          attachment.kind === "image" ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              alt={attachment.fileName}
                              key={attachment.id}
                              src={`/api/conversations/${conversationId}/attachments/${attachment.id}`}
                            />
                          ) : attachment.kind === "audio" ? (
                            <div key={attachment.id}>
                              <audio
                                controls
                                preload="metadata"
                                src={`/api/conversations/${conversationId}/attachments/${attachment.id}`}
                              />
                              {attachment.transcript ? (
                                <small>
                                  Transcript: {attachment.transcript}
                                </small>
                              ) : null}
                            </div>
                          ) : null,
                        )}
                    </div>
                  ) : null}
                  {ratingFor.has(message.id) ? (
                    <div className={`transcript-rating ${ratingFor.get(message.id)!.rating > 0 ? "is-up" : "is-down"}`}>
                      <b>
                        {ratingFor.get(message.id)!.rating > 0 ? <ThumbsUp size={11} /> : <ThumbsDown size={11} />}
                        {ratingFor.get(message.id)!.rating > 0 ? "Visitor found this helpful" : "Visitor found this not helpful"}
                      </b>
                      {ratingFor.get(message.id)!.comment?.trim() ? (
                        <q>{ratingFor.get(message.id)!.comment!.trim()}</q>
                      ) : null}
                    </div>
                  ) : null}
                  {message.role === "assistant" && index > 0 && history[index - 1].role === "user" ? (
                    // A wrong answer is fixed where it is read: the visitor's
                    // question and the reply, pinned as the right answer.
                    <div className="transcript-correct">
                      <PinGapButton
                        agentId={conversation.agent.id}
                        initialAnswer={message.content}
                        label="Correct this answer"
                        question={history[index - 1].content}
                        variants={[]}
                      />
                    </div>
                  ) : null}
                  {message.citations?.length ? (
                    <div className="transcript-sources">
                      <b><ShieldCheck size={11} /> Sources</b>
                      {message.citations.map((citation) => (
                        citation.url ? <a href={citation.url} key={citation.chunkId} rel="noreferrer" target="_blank">{citation.title}<ExternalLink size={10} /></a> : <span key={citation.chunkId}>{citation.title}</span>
                      ))}
                    </div>
                  ) : null}
                </div>
              </article>
            ))}
          </div>
        </section>
        <aside>
          <ConversationActions
            conversationId={conversationId}
            initialStatus={conversation.conversation.status}
            ticket={
              ticket
                ? {
                    reference: ticket.reference,
                    status: ticket.status,
                    priority: ticket.priority,
                  }
                : undefined
            }
          />
          <div className="visitor-card">
            <h3>Visitor</h3>
            <dl>
              <div><dt>Email</dt><dd>{conversation.conversation.visitorEmail || "Not provided"}</dd></div>
              <div><dt>Session</dt><dd>{conversation.conversation.sessionId.slice(0, 12)}…</dd></div>
              <div><dt>Channel</dt><dd>{conversation.conversation.channel}</dd></div>
            </dl>
          </div>
        </aside>
      </div>
    </>
  );
}
