import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
} from "drizzle-orm/pg-core";
import { DEFAULT_AGENT_SYSTEM_PROMPT } from "@/lib/agents/default-prompt";
import type { AnswerTrace } from "@/lib/observability/request-context";

export const agentStatus = pgEnum("agent_status", [
  "draft",
  "training",
  "ready",
  "error",
  "paused",
]);
export const sourceType = pgEnum("source_type", [
  "website",
  "sitemap",
  "url",
  "file",
  "text",
  "qa",
]);
export const sourceStatus = pgEnum("source_status", [
  "pending",
  "crawling",
  "indexing",
  "ready",
  "error",
  /** Stopped by the operator. Distinct from error: nothing went wrong. */
  "cancelled",
]);
/**
 * Where a crawl job currently is. `progress` alone cannot explain a stall -
 * "68%" could mean fetching, embedding, or writing - so the phase is stored
 * separately and shown to the operator.
 */
export const jobPhase = pgEnum("job_phase", [
  "queued",
  /** Finding out what the site has, without indexing any of it. */
  "discovering",
  "crawling",
  /** Reading an upload into text: PDF pages, workbook sheets, CSV rows. */
  "parsing",
  "embedding",
  "indexing",
  "done",
]);

export const jobStatus = pgEnum("job_status", [
  "queued",
  /**
   * Discovery is finished and the job is waiting for a person to say which of
   * the URLs it found should be indexed.
   *
   * A deliberate stop, not a fault. It is the only moment at which excluding a
   * page is free - afterwards the fetching and embedding are already paid for -
   * and it is what keeps the page count still while someone is reading it.
   */
  "awaiting_review",
  "running",
  "succeeded",
  /**
   * Finished, but not with everything it set out to index.
   *
   * A crawl that trips the circuit breaker used to log a warning and return
   * normally, so the dashboard showed a clean 100% over a site that was
   * missing pages - and, when the root page was among the refused ones, missing
   * its logo and favicon too. "Some of it" is a different outcome from "all of
   * it" and the operator is the one who needs to decide what to do about it.
   */
  "partial",
  "failed",
  "cancelled",
]);
export const conversationStatus = pgEnum("conversation_status", [
  "open",
  "resolved",
  "escalated",
]);
export const messageRole = pgEnum("message_role", [
  "user",
  "assistant",
  "operator",
  "system",
  "tool",
]);
export const attachmentKind = pgEnum("attachment_kind", [
  "image",
  "audio",
  "file",
]);
export const ticketStatus = pgEnum("ticket_status", [
  "open",
  "pending",
  "waiting_on_visitor",
  "resolved",
  "closed",
]);
export const ticketKind = pgEnum("ticket_kind", [
  "support",
  "bug",
  "live",
]);

export const ticketPriority = pgEnum("ticket_priority", [
  "low",
  "normal",
  "high",
  "urgent",
]);
export const actionType = pgEnum("action_type", [
  "lead_form",
  "webhook",
  "link",
  "human_handoff",
  "custom_api",
]);

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
};

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    externalId: text("external_id"),
    email: text("email").notNull(),
    name: text("name").notNull(),
    avatarUrl: text("avatar_url"),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    retentionExempt: boolean("retention_exempt").default(false).notNull(),
    /**
     * member | admin | superadmin.
     *
     * Text rather than an enum because adding a value to a Postgres enum cannot
     * be done and used in the same transaction, which has already cost this
     * project one failed migration. The set is validated in `roles.ts`.
     */
    platformRole: text("platform_role").default("member").notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("users_email_unique").on(table.email),
    // Partial: nearly every row is a member, and indexing those is paying for
    // an answer nobody asks for.
    index("users_platform_role_idx")
      .on(table.platformRole)
      .where(sql`${table.platformRole} <> 'member'`),
    uniqueIndex("users_external_id_unique").on(table.externalId),
    index("users_last_seen_idx").on(table.lastSeenAt),
  ],
);

export const workspaces = pgTable("workspaces", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  plan: text("plan").default("community").notNull(),
  /**
   * Set when an administrator suspends this workspace, and null otherwise.
   *
   * A timestamp rather than a boolean, because "when" is the first thing anyone
   * asks afterwards and a boolean cannot answer it.
   *
   * Suspension stops work being *started* - the worker will not pick up a job
   * belonging to a suspended workspace - and deliberately does not stop the
   * widget answering. Silencing a customer's live chat is a far larger act than
   * pausing their crawls, and an administrator reaching for "suspend" over
   * runaway cost or abuse is asking for the second, not the first.
   */
  suspendedAt: timestamp("suspended_at", { withTimezone: true }),
  suspendedReason: text("suspended_reason"),
  /**
   * A ceiling for this workspace alone, or null to use the installation's.
   *
   * The reason this is a column: every limit was an environment variable, so
   * raising one customer's allowance meant an SSH session, an edit and a
   * restart - applied to everybody, because there was nowhere else to put it.
   */
  pageLimit: integer("page_limit"),
  /**
   * The shortest gap this workspace may re-crawl on, in hours, or null for no
   * floor beyond whatever each source asks for.
   *
   * A floor rather than a default, because the problem it solves is cost: a
   * customer who sets every source to Daily on a large site is expensive, and
   * an administrator needs a way to slow that down without editing each source
   * or taking the whole workspace away.
   */
  minRefreshHours: integer("min_refresh_hours"),
  /**
   * When the free trial (Scale features and limits) ends. Set on creation;
   * null only for rows from before plans existed, which migration 0034 fills.
   */
  trialEndsAt: timestamp("trial_ends_at", { withTimezone: true }),
  settings: jsonb("settings").$type<Record<string, unknown>>().default({}),
  ...timestamps,
});

/**
 * What each workspace has cost, rolled up by day.
 *
 * A row per call would be the obvious design and the wrong one: a single crawl
 * of a large site makes tens of thousands of embedding calls, and nobody ever
 * wants to read them individually. This is the aggregate anybody actually asks
 * for - "which workspace is expensive" - and it stays small enough to keep
 * forever.
 *
 * Counting is not billing. There is no price here and no cap; the number has to
 * exist before either can, and today nothing counts at all.
 */
export const workspaceUsage = pgTable(
  "workspace_usage",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    /** The UTC day, as text, so a rollup never depends on the server's zone. */
    day: text("day").notNull(),
    /** generation | embedding | speech */
    kind: text("kind").notNull(),
    calls: integer("calls").default(0).notNull(),
    /**
     * What was charged for, in whatever the provider counts: passages for an
     * embedding, characters for speech. Zero when the provider does not say,
     * which is why `calls` exists separately rather than being inferred.
     */
    units: integer("units").default(0).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("workspace_usage_day_kind_unique").on(
      table.workspaceId,
      table.day,
      table.kind,
    ),
    index("workspace_usage_workspace_idx").on(table.workspaceId, table.day),
  ],
);

export const memberships = pgTable(
  "memberships",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    role: text("role").default("member").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.workspaceId] })],
);

export const agents = pgTable(
  "agents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").default("").notNull(),
    status: agentStatus("status").default("draft").notNull(),
    systemPrompt: text("system_prompt")
      .default(DEFAULT_AGENT_SYSTEM_PROMPT)
      .notNull(),
    welcomeMessage: text("welcome_message")
      .default("Hi! How can I help?")
      .notNull(),
    fallbackMessage: text("fallback_message")
      .default("I couldn’t find a reliable answer in the connected sources.")
      .notNull(),
    primaryColor: text("primary_color").default("#177e51").notNull(),
    logoUrl: text("logo_url"),
    iconUrl: text("icon_url"),
    widgetPosition: text("widget_position").default("right").notNull(),
    teaserMessages: text("teaser_messages")
      .array()
      .default([
        "Hey! Have a question?",
        "I can help you find the right answer.",
      ])
      .notNull(),
    attentionMessage: text("attention_message")
      .default("Ask us anything")
      .notNull(),
    suggestedQuestions: text("suggested_questions")
      .array()
      .default([])
      .notNull(),
    helpCenterEnabled: boolean("help_center_enabled").default(true).notNull(),
    helpCenterGreeting: text("help_center_greeting")
      .default("How can we help?")
      .notNull(),
    showBranding: boolean("show_branding").default(true).notNull(),
    collectFeedback: boolean("collect_feedback").default(true).notNull(),
    followUpSuggestions: boolean("follow_up_suggestions")
      .default(true)
      .notNull(),
    /** Published support hours; null means the team never claims to be live. */
    businessHours: jsonb("business_hours").$type<{
      timezone: string;
      days: Array<Array<{ start: number; end: number }>>;
    } | null>(),
    showCitations: boolean("show_citations").default(true).notNull(),
    strictMode: boolean("strict_mode").default(true).notNull(),
    allowedDomains: text("allowed_domains").array().default([]).notNull(),
    // Bring-your-own-key. Null means this agent uses the installation's
    // configured providers; the key is encrypted at rest because it is the
    // customer's credential, not ours.
    llmBaseUrl: text("llm_base_url"),
    llmApiKeyEncrypted: text("llm_api_key_encrypted"),
    modelProvider: text("model_provider").default("ollama").notNull(),
    modelName: text("model_name").default("gemma4:31b"),
    temperature: real("temperature").default(0.1).notNull(),
    ...timestamps,
  },
  (table) => [
    index("agents_workspace_idx").on(table.workspaceId),
    index("agents_status_idx").on(table.status),
  ],
);

export const sources = pgTable(
  "sources",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    type: sourceType("type").notNull(),
    status: sourceStatus("status").default("pending").notNull(),
    name: text("name").notNull(),
    rootUrl: text("root_url"),
    /**
     * A sitemap the operator supplied, tried before anything is guessed.
     *
     * Worth a column because the alternative is bad: a site whose sitemap sits
     * at an unconventional path, or behind a firewall that answers robots.txt
     * but not XML, falls back to walking links - which on a large site is the
     * difference between knowing the page list in a minute and inferring a
     * worse one over hours.
     */
    sitemapUrl: text("sitemap_url"),
    /**
     * Whether pages are run in a browser before being read.
     *
     * "auto" detects the common client-side frameworks by their fingerprints
     * and renders only when a page arrives with almost no text. That covers
     * most of the web and costs nothing on an ordinary site. It cannot cover a
     * hand-rolled client-side site with no framework fingerprint - which is
     * exactly what "always" is for, and why this is a setting rather than a
     * cleverer guess.
     */
    renderJs: text("render_js").default("auto").notNull(),
    includePaths: text("include_paths").array().default([]).notNull(),
    excludePaths: text("exclude_paths").array().default([]).notNull(),
    pageLimit: integer("page_limit").default(10_000).notNull(),
    refreshIntervalHours: integer("refresh_interval_hours"),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    nextSyncAt: timestamp("next_sync_at", { withTimezone: true }),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}),
    ...timestamps,
  },
  (table) => [
    index("sources_agent_idx").on(table.agentId),
    index("sources_status_idx").on(table.status),
    uniqueIndex("sources_agent_root_url_unique")
      .on(table.agentId, table.rootUrl)
      .where(sql`${table.rootUrl} is not null`),
  ],
);

export const documents = pgTable(
  "documents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => sources.id, { onDelete: "cascade" }),
    canonicalUrl: text("canonical_url"),
    title: text("title").notNull(),
    contentHash: text("content_hash").notNull(),
    mimeType: text("mime_type").default("text/html").notNull(),
    characterCount: integer("character_count").default(0).notNull(),
    /**
     * The job that last produced or confirmed this document.
     *
     * This is the checkpoint. A crawl writes pages as it finishes them rather
     * than holding the whole site until one closing transaction, so "what has
     * this run already done" has to be answerable from the data itself: it is
     * the set of rows carrying the current job id. A separate progress ledger
     * would be consulted only under crash conditions, which is exactly when a
     * value that drifted from what was really written does the most harm.
     *
     * Stable across retries because a retried job reuses its row, so a resumed
     * attempt recognises its own earlier work. Rows left over from a previous
     * run keep the old id and are swept once the new one completes.
     */
    runId: uuid("run_id"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}),
    fetchedAt: timestamp("fetched_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    ...timestamps,
  },
  (table) => [
    index("documents_source_idx").on(table.sourceId),
    index("documents_run_idx").on(table.sourceId, table.runId),
    uniqueIndex("documents_source_url_unique")
      .on(table.sourceId, table.canonicalUrl)
      .where(sql`${table.canonicalUrl} is not null`),
  ],
);

export const chunks = pgTable(
  "chunks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => sources.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    content: text("content").notNull(),
    tokenCount: integer("token_count").default(0).notNull(),
    // Must match EMBEDDING_DIMENSIONS in lib/rag/embeddings.ts, and must stay
    // <= 2000 or the HNSW index below cannot be built at all. Models wider than
    // this are truncated to fit, so the model has to support that (Qwen3 and
    // EmbeddingGemma both do, via Matryoshka).
    // Vectors from different models are not comparable: changing the model or
    // this width means re-indexing every source, not a migration.
    embedding: vector("embedding", { dimensions: 768 }),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("chunks_agent_idx").on(table.agentId),
    index("chunks_document_idx").on(table.documentId),
    index("chunks_embedding_hnsw").using(
      "hnsw",
      table.embedding.op("vector_cosine_ops"),
    ),
    index("chunks_content_fts").using(
      "gin",
      sql`to_tsvector('english', ${table.content})`,
    ),
  ],
);

export const pinnedAnswers = pgTable(
  "pinned_answers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    questions: text("questions").array().notNull(),
    answer: text("answer").notNull(),
    /**
     * One embedding per entry in `questions`, in the same order.
     *
     * Lets a pin match a question that means the same thing without being
     * spelled the same. Null on rows written before this existed, and null when
     * the embedding provider was unavailable at the time - both fall back to
     * word overlap, which is what the matching did before.
     */
    questionVectors: jsonb("question_vectors").$type<number[][] | null>(),
    useCount: integer("use_count").default(0).notNull(),
    ...timestamps,
  },
  (table) => [index("pinned_answers_agent_idx").on(table.agentId)],
);

export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    externalUserId: text("external_user_id"),
    sessionId: text("session_id").notNull(),
    status: conversationStatus("status").default("open").notNull(),
    channel: text("channel").default("widget").notNull(),
    visitorName: text("visitor_name"),
    visitorEmail: text("visitor_email"),
    visitorCountry: text("visitor_country"),
    sentiment: text("sentiment"),
    topic: text("topic"),
    title: text("title"),
    visitorLastReadAt: timestamp("visitor_last_read_at", {
      withTimezone: true,
    }),
    operatorLastReadAt: timestamp("operator_last_read_at", {
      withTimezone: true,
    }),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    ...timestamps,
  },
  (table) => [
    index("conversations_agent_last_message_idx").on(
      table.agentId,
      table.lastMessageAt,
    ),
    uniqueIndex("conversations_visitor_session_unique").on(
      table.agentId,
      table.externalUserId,
      table.sessionId,
    ),
    index("conversations_visitor_history_idx").on(
      table.agentId,
      table.externalUserId,
      table.lastMessageAt,
    ),
    index("conversations_session_idx").on(table.sessionId),
  ],
);

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    role: messageRole("role").notNull(),
    content: text("content").notNull(),
    citations: jsonb("citations")
      .$type<
        Array<{ chunkId: string; title: string; url?: string; excerpt: string }>
      >()
      .default([]),
    // Interactive follow-up attached to an answer, such as the lead form. It
    // must be stored: it was previously only present on the live response, so
    // any history reload silently dropped the form the visitor was filling in.
    action: jsonb("action").$type<{
      type: string;
      title: string;
      description: string;
      submitLabel: string;
    } | null>(),
    // Stored for the same reason as `action` above: they were only ever on the
    // live response, so the first history reload made the chips vanish a
    // second after the answer arrived.
    followUps: jsonb("follow_ups").$type<string[]>().default([]),
    grounded: boolean("grounded"),
    /** Counted against the workspace's monthly AI replies. */
    billable: boolean("billable"),
    latencyMs: integer("latency_ms"),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    errorCode: text("error_code"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("messages_conversation_idx").on(
      table.conversationId,
      table.createdAt,
    ),
    // The monthly AI reply count reads only this month's billable replies.
    index("messages_billable_created_idx")
      .on(table.createdAt)
      .where(sql`${table.billable} = true`),
  ],
);

/**
 * How each assistant reply was produced: the passages search returned and
 * their scores, the ones the model was shown, and which provider and model
 * wrote it. One row per reply, removed with the message.
 *
 * Kept apart from `messages` because it is diagnostics, read only when an
 * answer is questioned, and it has its own retention period.
 */
export const answerTraces = pgTable(
  "answer_traces",
  {
    messageId: uuid("message_id")
      .primaryKey()
      .references(() => messages.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    requestId: text("request_id"),
    /** See `AnswerPath`: generated, extractive, no_answer, pinned... */
    path: text("path"),
    /** The provider chain entry and model whose text became the reply. */
    provider: text("provider"),
    model: text("model"),
    /** The main model failed, or something other than the first choice answered. */
    usedFallback: boolean("used_fallback").default(false).notNull(),
    llmFailures: integer("llm_failures").default(0).notNull(),
    confidence: real("confidence"),
    latencyMs: integer("latency_ms"),
    /** The deployed commit, so an answer can be tied to the code that gave it. */
    appVersion: text("app_version"),
    trace: jsonb("trace").$type<AnswerTrace>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("answer_traces_agent_created_idx").on(table.agentId, table.createdAt),
    index("answer_traces_created_idx").on(table.createdAt),
    index("answer_traces_request_idx").on(table.requestId),
  ],
);

export const messageAttachments = pgTable(
  "message_attachments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    messageId: uuid("message_id").references(() => messages.id, {
      onDelete: "cascade",
    }),
    kind: attachmentKind("kind").notNull(),
    storageKey: text("storage_key").notNull().unique(),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    durationMs: integer("duration_ms"),
    transcript: text("transcript"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("message_attachments_conversation_idx").on(table.conversationId),
    index("message_attachments_message_idx").on(table.messageId),
  ],
);

export const feedback = pgTable(
  "feedback",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    messageId: uuid("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    rating: integer("rating").notNull(),
    comment: text("comment"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [uniqueIndex("feedback_message_unique").on(table.messageId)],
);

export const leads = pgTable(
  "leads",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    conversationId: uuid("conversation_id").references(
      () => conversations.id,
      { onDelete: "set null" },
    ),
    name: text("name"),
    email: text("email"),
    phone: text("phone"),
    data: jsonb("data").$type<Record<string, unknown>>().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("leads_agent_idx").on(table.agentId)],
);

export const tickets = pgTable(
  "tickets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    reference: text("reference").notNull().unique(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    leadId: uuid("lead_id").references(() => leads.id, {
      onDelete: "set null",
    }),
    subject: text("subject").notNull(),
    status: ticketStatus("status").default("open").notNull(),
    priority: ticketPriority("priority").default("normal").notNull(),
    assigneeUserId: uuid("assignee_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    requesterName: text("requester_name"),
    requesterEmail: text("requester_email"),
    requesterPhone: text("requester_phone"),
    lastReplyBy: text("last_reply_by"),
    // Which help-centre form opened this, so the dashboard can triage a bug
    // report differently from a general question.
    kind: ticketKind("kind").default("support").notNull(),
    // Form-specific extras: the page a bug was reported from, and so on.
    details: jsonb("details").$type<Record<string, unknown>>().default({}),
    /** Set once a reply notification has gone out, so it is sent once. */
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("tickets_conversation_unique").on(table.conversationId),
    index("tickets_workspace_status_idx").on(
      table.workspaceId,
      table.status,
    ),
    index("tickets_agent_idx").on(table.agentId),
  ],
);

export const actions = pgTable(
  "actions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").default("").notNull(),
    type: actionType("type").notNull(),
    enabled: boolean("enabled").default(true).notNull(),
    config: jsonb("config").$type<Record<string, unknown>>().default({}),
    ...timestamps,
  },
  (table) => [index("actions_agent_idx").on(table.agentId)],
);

/**
 * One event on its way to one webhook action. The worker sends it and retries
 * with backoff; see lib/actions/deliver.ts.
 */
export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    actionId: uuid("action_id")
      .notNull()
      .references(() => actions.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    event: text("event").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    status: text("status").default("pending").notNull(),
    attempts: integer("attempts").default(0).notNull(),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    lastStatusCode: integer("last_status_code"),
    lastError: text("last_error"),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("webhook_deliveries_due_idx")
      .on(table.nextAttemptAt)
      .where(sql`${table.status} = 'pending'`),
    index("webhook_deliveries_action_idx").on(table.actionId, table.createdAt),
  ],
);

export const integrations = pgTable(
  "integrations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    status: text("status").default("disconnected").notNull(),
    encryptedCredentials: text("encrypted_credentials"),
    settings: jsonb("settings").$type<Record<string, unknown>>().default({}),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("integrations_workspace_provider_unique").on(
      table.workspaceId,
      table.provider,
    ),
  ],
);

export const crawlJobs = pgTable(
  "crawl_jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => sources.id, { onDelete: "cascade" }),
    status: jobStatus("status").default("queued").notNull(),
    /**
     * Groups the jobs created by one multi-file upload, so the dashboard can
     * show "4 of 12 files" without the client having to track a list of ids
     * across a page reload.
     */
    batchId: uuid("batch_id"),
    /**
     * Set by the operator pressing stop. A running job is owned by its worker,
     * so the request cannot simply write `cancelled` and expect the work to
     * halt; the worker reads this at each safe point and unwinds itself.
     */
    cancelRequestedAt: timestamp("cancel_requested_at", { withTimezone: true }),
    /** Genuine failures. Incremented when a job throws, never when a worker dies. */
    attempt: integer("attempt").default(0).notNull(),
    maxAttempts: integer("max_attempts").default(3).notNull(),
    /**
     * Times this job was handed back because the worker holding it stopped -
     * a deploy, a restart, a crash - rather than because the job failed.
     *
     * Kept apart from `attempt` because the two need opposite treatment. A
     * restart is not the job's fault and must not spend its retries; a job that
     * kills every worker that touches it is nobody's idea of healthy either, so
     * this gets its own, looser ceiling instead of no ceiling at all.
     */
    recoveries: integer("recoveries").default(0).notNull(),
    maxRecoveries: integer("max_recoveries").default(10).notNull(),
    /**
     * When discovery finished. Null means it has not run, which is how a
     * resumed job knows to look for URLs rather than start fetching them.
     */
    discoveredAt: timestamp("discovered_at", { withTimezone: true }),
    /**
     * Skip the review step and index whatever is already selected.
     *
     * Set for scheduled re-crawls, which run at three in the morning with
     * nobody to approve anything. The operator reviews once; the schedule
     * honours that decision from then on.
     */
    autoApprove: boolean("auto_approve").default(false).notNull(),
    /**
     * `full` reads every selected page and removes pages the site no longer
     * has. `failed` retries only the pages whose last attempt failed, and
     * removes nothing, because a run over a few pages proves nothing about
     * the rest.
     */
    scope: text("scope").default("full").notNull(),
    priority: integer("priority").default(0).notNull(),
    progress: integer("progress").default(0).notNull(),
    phase: jobPhase("phase").default("queued").notNull(),
    pagesDiscovered: integer("pages_discovered").default(0).notNull(),
    pagesProcessed: integer("pages_processed").default(0).notNull(),
    /** Pages whose content hash was unchanged, so embedding was skipped. */
    pagesSkipped: integer("pages_skipped").default(0).notNull(),
    pagesFailed: integer("pages_failed").default(0).notNull(),
    pagesEmbedded: integer("pages_embedded").default(0).notNull(),
    chunksIndexed: integer("chunks_indexed").default(0).notNull(),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    lockedBy: text("locked_by"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("crawl_jobs_queue_idx").on(
      table.status,
      table.nextAttemptAt,
      table.priority,
    ),
    index("crawl_jobs_batch_idx").on(table.batchId),
  ],
);

/**
 * The page inventory: one row per URL this source has ever produced.
 *
 * Keyed by URL rather than by run. It used to be keyed by job and wiped at the
 * start of every crawl, on the reasoning that only the latest run is useful and
 * keeping every run of a 7,000-page site would grow without bound. The first
 * half of that was wrong. An operator wants to open a source a month later and
 * see what it actually holds, decide that forty tag archives are not worth
 * indexing, and have that decision survive the next crawl. None of that is
 * possible if the list is deleted and rebuilt each time.
 *
 * The bound still holds, and more tightly than before: one row per URL means
 * the table is capped by the size of the site, not by the size of the site
 * times the number of times it has been crawled.
 */
export const crawlPages = pgTable(
  "crawl_pages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /**
     * The run that last touched this URL, for "what did the current crawl do
     * with this page". Nullable and cleared rather than cascaded on purpose:
     * the inventory outlives any individual job, so pruning old jobs must not
     * take the page list with it.
     */
    jobId: uuid("job_id").references(() => crawlJobs.id, {
      onDelete: "set null",
    }),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => sources.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    /**
     * Order the page was handled in. Rows are written in batches whose
     * timestamps are nearly identical, so `createdAt` cannot order them and a
     * "most recent pages" view would be arbitrary without this.
     */
    sequence: integer("sequence").default(0).notNull(),
    /** indexed | unchanged | duplicate | thin | failed | blocked | redirected */
    outcome: text("outcome").notNull(),
    title: text("title"),
    reason: text("reason"),
    chunkCount: integer("chunk_count").default(0).notNull(),
    /**
     * The operator's decision about this URL, which the crawler honours and a
     * re-crawl does not reset. Excluding a page here is the per-URL counterpart
     * to the path patterns on the source: patterns are the right tool for
     * "every /tag/ archive", this is the right tool for the one page that keeps
     * coming back wrong.
     */
    selected: boolean("selected").default(true).notNull(),
    /** First run that ever saw this URL. Never updated after insert. */
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    /** Most recent run that saw it, so a vanished page is visible as stale. */
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("crawl_pages_job_sequence_idx").on(table.jobId, table.sequence),
    index("crawl_pages_source_sequence_idx").on(table.sourceId, table.sequence),
    index("crawl_pages_source_outcome_idx").on(table.sourceId, table.outcome),
    index("crawl_pages_source_idx").on(table.sourceId),
    /**
     * One row per URL per source, enforced rather than hoped for.
     *
     * This was (jobId, url), which fixed the fault it was written for - a
     * retried job appended a second set of events and the dashboard summed
     * them, so a reporter watched 3,400 indexed pages become 6,800 and keep
     * climbing. Widening it to the source fixes the same class of problem
     * across runs rather than within one, and is what lets a crawl upsert into
     * a list that already exists instead of replacing it.
     */
    uniqueIndex("crawl_pages_source_url_unique").on(table.sourceId, table.url),
  ],
);

export const events = pgTable(
  "events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").references(() => workspaces.id, {
      onDelete: "cascade",
    }),
    agentId: uuid("agent_id").references(() => agents.id, {
      onDelete: "cascade",
    }),
    type: text("type").notNull(),
    properties: jsonb("properties").$type<Record<string, unknown>>().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("events_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt,
    ),
    index("events_agent_created_idx").on(table.agentId, table.createdAt),
  ],
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").references(() => workspaces.id, {
      onDelete: "cascade",
    }),
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    actorEmail: text("actor_email"),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    message: text("message").notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}),
    ipAddress: text("ip_address"),
    requestId: text("request_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("audit_logs_created_idx").on(table.createdAt),
    index("audit_logs_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt,
    ),
    index("audit_logs_actor_idx").on(table.actorUserId),
  ],
);

export const systemLogs = pgTable(
  "system_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    level: text("level").default("info").notNull(),
    service: text("service").default("docent-web").notNull(),
    message: text("message").notNull(),
    context: jsonb("context").$type<Record<string, unknown>>().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("system_logs_created_idx").on(table.createdAt),
    index("system_logs_level_created_idx").on(table.level, table.createdAt),
  ],
);

/**
 * Heartbeat from operators with the dashboard open.
 *
 * Presence has to be observed rather than declared: an "available" toggle
 * someone forgot to switch off is worse than no signal at all, because the
 * widget then promises a live person who is not there.
 */
export const operatorPresence = pgTable("operator_presence", {
  workspaceId: uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
}, (table) => [
  primaryKey({ columns: [table.workspaceId, table.userId] }),
  index("operator_presence_seen_idx").on(table.workspaceId, table.lastSeenAt),
]);

export const systemState = pgTable("system_state", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<Record<string, unknown>>().default({}),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

/**
 * A customer's recorded permission for an administrator to change their account.
 *
 * The rule this exists to enforce: an administrator may look without asking and
 * may reproduce a fault without asking, but may not change what a customer owns
 * without the customer saying so. Read and sandbox sessions need nothing from
 * this table; a write session cannot start without a row here in "approved".
 *
 * The grant is per workspace, per administrator and time-limited, so consent
 * given once for one problem does not become standing access. It is a table
 * rather than a flag because the useful question afterwards is "who allowed
 * what, when, and why" - which a boolean cannot answer.
 */
export const impersonationGrants = pgTable(
  "impersonation_grants",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    /** The administrator who asked. Not a user id: they may not be a member. */
    adminEmail: text("admin_email").notNull(),
    /** Shown to the customer. The whole basis on which they decide. */
    reason: text("reason").notNull(),
    /** pending | approved | declined | revoked */
    status: text("status").default("pending").notNull(),
    /**
     * The secret in the approval link.
     *
     * Long and random, because the link is the authority: it arrives by email and
     * whoever opens it is answering on the workspace's behalf. Being signed in as
     * a member of the workspace is required as well - the token alone is not
     * enough - so a forwarded email cannot approve anything by itself.
     */
    token: text("token").notNull().unique(),
    requestedAt: timestamp("requested_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    /** When the request itself goes stale, answered or not. */
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    respondedAt: timestamp("responded_at", { withTimezone: true }),
    respondedByEmail: text("responded_by_email"),
    /** How long write access lasts once approved. Null until it is. */
    grantExpiresAt: timestamp("grant_expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  // Declared here and not only in the migration. `db:push` treats this file
  // as the truth and drops anything in the database it does not find in it -
  // which is what it silently did to both of these on the first deploy after
  // they were added. An index created by raw SQL alone survives exactly until
  // the next deploy.
  (table) => [
    index("impersonation_grants_lookup_idx").on(
      table.workspaceId,
      table.adminEmail,
      table.status,
    ),
    index("impersonation_grants_pending_idx").on(
      table.workspaceId,
      table.status,
      table.requestedAt,
    ),
  ],
);

/**
 * One administrator edit session, and the restore point it leaves behind.
 *
 * The snapshot is taken when the session starts and is *not* thrown away when
 * it ends. That is the decision the whole design rests on: "discard" is simply
 * "restore this now", and because the row survives, the same restore is still
 * available tomorrow - from the admin dashboard, or on the customer's request
 * after a support fix turned out to make things worse.
 *
 * It also answers the case that would otherwise be a hole. Most sessions never
 * reach the exit dialog: a tab gets closed, a session expires, a laptop lid
 * comes down. Those changes stay live, because silently undoing an
 * administrator's completed work would leave the customer broken and nobody
 * any the wiser - but they stay live with a way back, which is the part that
 * makes keeping them defensible.
 */
export const adminSessions = pgTable(
  "admin_sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    adminEmail: text("admin_email").notNull(),
    reason: text("reason"),
    /** open | kept | discarded | reverted */
    status: text("status").default("open").notNull(),
    /** The workspace's configuration as it stood when the session began. */
    snapshot: jsonb("snapshot").notNull(),
    /** What actually differed, worked out when the session ended. */
    summary: jsonb("summary"),
    startedAt: timestamp("started_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decidedBy: text("decided_by"),
  },
  (table) => [
    index("admin_sessions_workspace_idx").on(
      table.workspaceId,
      table.startedAt,
    ),
  ],
);

export type Agent = typeof agents.$inferSelect;
export type AdminSession = typeof adminSessions.$inferSelect;
export type Source = typeof sources.$inferSelect;
export type ImpersonationGrant = typeof impersonationGrants.$inferSelect;
