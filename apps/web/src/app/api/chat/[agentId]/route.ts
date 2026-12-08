import {
  and,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
} from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  answerQuestion,
  replyLimitAnswer,
  referencesConversationImage,
} from "@/lib/chat/answer";
import { readAttachment } from "@/lib/chat/attachment-storage";
import {
  NON_VISITOR_CHANNELS,
  PLAYGROUND_CHANNEL,
  SANDBOX_CHANNEL,
} from "@/lib/chat/sandbox";
import { replyAllowanceExhausted } from "@/lib/billing/usage";
import { readImpersonation } from "@/lib/auth/impersonation";
import { db } from "@/lib/db/client";
import {
  agents,
  conversations,
  messageAttachments,
  messages,
  tickets,
} from "@/lib/db/schema";
import { AppError, errorResponse, readJson } from "@/lib/http/errors";
import { clientIp } from "@/lib/http/client-ip";
import { rateLimit } from "@/lib/http/rate-limit";
import {
  domainAllowed,
  verifyWidgetToken,
} from "@/lib/security/widget-token";
import {
  defaultLlmModel,
  describeImagesForSearch,
} from "@/lib/llm/client";
import { saveAnswerTrace } from "@/lib/observability/answer-trace-store";
import {
  newAnswerTrace,
  runWithRequestContext,
  type AnswerTrace,
} from "@/lib/observability/request-context";

const chatSchema = z.object({
  message: z.string().trim().min(1).max(4_000),
  sessionId: z.string().trim().min(8).max(200),
  conversationId: z.uuid().optional(),
  externalUserId: z.string().trim().max(200).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  embedToken: z.string().max(2_000).optional(),
  attachmentIds: z.array(z.uuid()).max(3).default([]),
});

type RouteContext = { params: Promise<{ agentId: string }> };

/**
 * Every log line written while answering carries this request's id, and the
 * reply's trace is collected along the way and stored with it.
 */
export async function POST(request: Request, context: RouteContext) {
  const requestId = crypto.randomUUID();
  const trace = newAnswerTrace();
  return runWithRequestContext({ requestId, trace }, () =>
    handleChat(request, context, requestId, trace),
  );
}

async function handleChat(
  request: Request,
  context: RouteContext,
  requestId: string,
  trace: AnswerTrace,
) {
  const startedAt = performance.now();
  try {
    const { agentId } = await context.params;
    const ip = clientIp(request.headers);
    rateLimit(`${agentId}:${ip}`, 40, 60_000);
    const input = chatSchema.parse(await readJson(request, 100_000));
    const [agent] = await db
      .select()
      .from(agents)
      .where(eq(agents.id, agentId))
      .limit(1);
    if (!agent || agent.status === "paused") {
      throw new AppError("AGENT_NOT_AVAILABLE", "Agent is not available.", 404);
    }
    // The dashboard playground signs its requests with a token for the
    // reserved "__dashboard__" host. Read whenever present, not only when the
    // agent has a domain list, so the owner's own test chats can be kept out
    // of the visitor numbers.
    const presented = input.embedToken
      ? await verifyWidgetToken(input.embedToken, agent.id).catch((error) => {
          if (agent.allowedDomains.length) throw error;
          return null;
        })
      : null;
    const fromPlayground = presented?.host === "__dashboard__";
    if (agent.allowedDomains.length) {
      if (!input.embedToken || !presented) {
        throw new AppError(
          "WIDGET_TOKEN_REQUIRED",
          "This agent requires an authorized widget session.",
          403,
        );
      }
      const token = presented;
      if (
        token.host !== "__dashboard__" &&
        !domainAllowed(token.host, agent.allowedDomains)
      ) {
        throw new AppError(
          "DOMAIN_NOT_ALLOWED",
          "This agent is not allowed on the requesting domain.",
          403,
        );
      }
    }

    let conversation;
    if (input.conversationId) {
      [conversation] = await db
        .select()
        .from(conversations)
        .where(
          and(
            eq(conversations.id, input.conversationId),
            eq(conversations.agentId, agentId),
            eq(conversations.sessionId, input.sessionId),
            ...(input.externalUserId
              ? [eq(conversations.externalUserId, input.externalUserId)]
              : []),
          ),
        )
        .limit(1);
      if (!conversation) {
        throw new AppError(
          "CONVERSATION_NOT_FOUND",
          "Conversation not found.",
          404,
        );
      }
    }
    if (!conversation) {
      // A conversation started from inside a sandbox session is marked as one
      // at the moment it is created, and never afterwards. The mark is what
      // every "show me my conversations" query filters on and what the cleanup
      // deletes by, so a row that missed it here would be indistinguishable
      // from a customer's own - visible to them, and permanent.
      //
      // Read from the cookie rather than passed in by the caller: the widget
      // posts here too, and a client-supplied "this is a sandbox" flag would
      // let anybody hide their conversation from the workspace that owns it.
      const acting = await readImpersonation();
      const sandboxed =
        acting?.mode === "sandbox" && acting.workspaceId === agent.workspaceId;

      [conversation] = await db
        .insert(conversations)
        .values({
          agentId,
          sessionId: input.sessionId,
          externalUserId: input.externalUserId,
          metadata: input.metadata ?? {},
          ...(sandboxed
            ? { channel: SANDBOX_CHANNEL }
            : fromPlayground
              ? { channel: PLAYGROUND_CHANNEL }
              : {}),
        })
        .returning();
    }
    const attachments = input.attachmentIds.length
      ? await db
          .select()
          .from(messageAttachments)
          .where(
            and(
              inArray(messageAttachments.id, input.attachmentIds),
              eq(messageAttachments.conversationId, conversation.id),
              isNull(messageAttachments.messageId),
            ),
          )
      : [];
    if (attachments.length !== input.attachmentIds.length) {
      throw new AppError(
        "ATTACHMENT_NOT_FOUND",
        "One or more attachments are not available.",
        404,
      );
    }

    const recentMessages = await db
      .select({
        id: messages.id,
        role: messages.role,
        content: messages.content,
        citations: messages.citations,
        grounded: messages.grounded,
      })
      .from(messages)
      .where(eq(messages.conversationId, conversation.id))
      .orderBy(desc(messages.createdAt))
      .limit(12);
    const history = recentMessages
      .reverse()
      .filter(
        (message): message is typeof message & {
          role: "user" | "assistant";
        } => message.role === "user" || message.role === "assistant",
      );
    const [userMessage] = await db
      .insert(messages)
      .values({
        conversationId: conversation.id,
        role: "user",
        content: input.message,
      })
      .returning();
    if (attachments.length) {
      await db
        .update(messageAttachments)
        .set({ messageId: userMessage.id })
        .where(inArray(messageAttachments.id, attachments.map(({ id }) => id)));
    }
    const [ticket] = await db
      .select({ id: tickets.id, status: tickets.status })
      .from(tickets)
      .where(eq(tickets.conversationId, conversation.id))
      .limit(1);
    // Only a ticket still being worked holds the conversation for a person.
    // Any ticket used to, so once a ticket was resolved the visitor's later
    // questions in the same chat went to an empty operator queue and the bot
    // never answered again.
    if (ticket && ticket.status !== "resolved" && ticket.status !== "closed") {
      const now = new Date();
      await Promise.all([
        db
          .update(tickets)
          .set({
            status: "pending",
            lastReplyBy: "visitor",
            resolvedAt: null,
            updatedAt: now,
          })
          .where(eq(tickets.id, ticket.id)),
        db
          .update(conversations)
          .set({
            status: "escalated",
            lastMessageAt: now,
            updatedAt: now,
            title:
              conversation.title ||
              input.message.replace(/\s+/g, " ").slice(0, 90),
          })
          .where(eq(conversations.id, conversation.id)),
      ]);
      return NextResponse.json(
        {
          data: {
            conversationId: conversation.id,
            messageId: userMessage.id,
            answer: "",
            grounded: true,
            confidence: 1,
            citations: [],
            latencyMs: Math.round(performance.now() - startedAt),
            queuedForOperator: true,
          },
          requestId,
        },
        { headers: { "access-control-allow-origin": "*" } },
      );
    }
    let imageAttachments = attachments.filter(
      (attachment) => attachment.kind === "image",
    );
    if (
      !imageAttachments.length &&
      referencesConversationImage(input.message)
    ) {
      const recentMessageIds = recentMessages.map((message) => message.id);
      if (recentMessageIds.length) {
        imageAttachments = await db
          .select()
          .from(messageAttachments)
          .where(
            and(
              eq(messageAttachments.conversationId, conversation.id),
              eq(messageAttachments.kind, "image"),
              isNotNull(messageAttachments.messageId),
              inArray(messageAttachments.messageId, recentMessageIds),
            ),
          )
          .orderBy(desc(messageAttachments.createdAt))
          .limit(1);
      }
    }
    const images = await Promise.all(
      imageAttachments.map(async (attachment) => ({
          mimeType: attachment.mimeType,
          base64: (await readAttachment(attachment.storageKey)).toString(
            "base64",
          ),
        })),
    );
    let visualSearchText = imageAttachments
      .map((attachment) => attachment.metadata?.visualSearchText)
      .find(
        (value): value is string =>
          typeof value === "string" && Boolean(value.trim()),
      );
    if (images.length && !visualSearchText) {
      visualSearchText =
        (await describeImagesForSearch({
          model:
            process.env.VISION_LLM_MODEL?.trim() ||
            agent.modelName ||
            defaultLlmModel(),
          images,
        })) ?? undefined;
      if (visualSearchText) {
        await Promise.all(
          imageAttachments.map((attachment) =>
            db
              .update(messageAttachments)
              .set({
                metadata: {
                  ...(attachment.metadata ?? {}),
                  visualSearchText,
                },
              })
              .where(eq(messageAttachments.id, attachment.id)),
          ),
        );
      }
    }
    // The owner testing in the dashboard is never counted or cut off; a
    // visitor past the monthly allowance gets the contact form instead.
    const visitor = !NON_VISITOR_CHANNELS.includes(conversation.channel);
    const result =
      visitor && (await replyAllowanceExhausted(agent.workspaceId))
        ? await replyLimitAnswer(agent)
        : await answerQuestion(
            agent,
            input.message,
            history,
            images,
            visualSearchText,
          );
    const latencyMs = Math.round(performance.now() - startedAt);
    const [assistantMessage] = await db
      .insert(messages)
      .values({
        conversationId: conversation.id,
        role: "assistant",
        content: result.answer,
        citations: result.citations,
        // Persisted so the lead form survives a history reload. It used to
        // exist only on this response, so reopening the chat dropped the form
        // out from under whoever was filling it in.
        action: "action" in result ? (result.action ?? null) : null,
        followUps: "followUps" in result ? (result.followUps ?? []) : [],
        grounded: result.grounded,
        billable: visitor && result.billable !== false,
        latencyMs,
      })
      .returning();
    // Not awaited: the visitor is waiting for the reply, not for diagnostics.
    void saveAnswerTrace({
      messageId: assistantMessage.id,
      agentId,
      requestId,
      trace,
      confidence: result.confidence,
      latencyMs,
    });
    await db
      .update(conversations)
      .set({
        lastMessageAt: new Date(),
        updatedAt: new Date(),
        title:
          conversation.title ||
          input.message.replace(/\s+/g, " ").slice(0, 90),
      })
      .where(eq(conversations.id, conversation.id));

    return NextResponse.json(
      {
        data: {
          conversationId: conversation.id,
          messageId: assistantMessage.id,
          ...result,
          latencyMs,
        },
        requestId,
      },
      { headers: { "access-control-allow-origin": "*" } },
    );
  } catch (error) {
    const response = errorResponse(error, requestId);
    response.headers.set("access-control-allow-origin", "*");
    return response;
  }
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "content-type",
    },
  });
}
