-- Answer traces: how each assistant reply was produced (search results and
-- scores, the passages the model was shown, the provider and model that wrote
-- it). One row per reply, deleted with its message. Applied by hand, like 0022
-- onwards.
CREATE TABLE IF NOT EXISTS answer_traces (
  message_id uuid PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  agent_id uuid NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  request_id text,
  path text,
  provider text,
  model text,
  used_fallback boolean NOT NULL DEFAULT false,
  llm_failures integer NOT NULL DEFAULT 0,
  confidence real,
  latency_ms integer,
  app_version text,
  trace jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS answer_traces_agent_created_idx
  ON answer_traces (agent_id, created_at);

CREATE INDEX IF NOT EXISTS answer_traces_created_idx
  ON answer_traces (created_at);

CREATE INDEX IF NOT EXISTS answer_traces_request_idx
  ON answer_traces (request_id);
