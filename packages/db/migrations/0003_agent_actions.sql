-- 0003: a log of every AI call. Counts and cost only, never the prompt or the
-- answer (those can hold a person's whole work history). Append-only for the app.

CREATE TABLE agent_actions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  task               text NOT NULL,
  prompt_version     text NOT NULL,
  provider           text NOT NULL,
  model              text NOT NULL,
  status             text NOT NULL CHECK (status IN ('ok','refused','invalid_output','truncated','error')),
  input_tokens       integer NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens      integer NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  cache_read_tokens  integer NOT NULL DEFAULT 0 CHECK (cache_read_tokens >= 0),
  cache_write_tokens integer NOT NULL DEFAULT 0 CHECK (cache_write_tokens >= 0),
  cost_micro_usd     bigint  NOT NULL DEFAULT 0 CHECK (cost_micro_usd >= 0),
  duration_ms        integer NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agent_actions_user_idx ON agent_actions (user_id, created_at);

GRANT SELECT, INSERT ON agent_actions TO app_user;
ALTER TABLE agent_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_actions FORCE ROW LEVEL SECURITY;
CREATE POLICY agent_actions_owner ON agent_actions
  USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id());
