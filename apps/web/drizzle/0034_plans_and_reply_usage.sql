-- Plans, the free trial, and counting AI replies.
--
-- Additive and idempotent, like the migrations before it.
--
-- trial_ends_at: every account gets the Scale plan's features for three months.
-- Workspaces that existed before plans were enforced get their three months
-- from today, not from when they signed up, so nobody who joined during the
-- open beta finds themselves on Free the day this ships.
ALTER TABLE "workspaces"
  ADD COLUMN IF NOT EXISTS "trial_ends_at" timestamp with time zone;

UPDATE "workspaces"
  SET "trial_ends_at" = greatest("created_at", now()) + interval '3 months'
  WHERE "trial_ends_at" IS NULL;

-- billable: whether an assistant message used the monthly AI reply allowance.
-- Greetings, pinned answers, handoffs and the dashboard's own test chats do
-- not. Null on messages written before this, which are never counted because
-- counting only looks at the current month.
ALTER TABLE "messages"
  ADD COLUMN IF NOT EXISTS "billable" boolean;

-- The monthly count walks one workspace's billable replies since the first of
-- the month, so it needs to find those without scanning every message.
CREATE INDEX IF NOT EXISTS "messages_billable_created_idx"
  ON "messages" ("created_at")
  WHERE "billable" = true;
