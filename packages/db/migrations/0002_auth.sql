-- 0002: sign-in by email link, sessions, and the development outbox.
-- These tables are system-only: the app_user role has no access at all.
-- Tokens are never stored, only their SHA-256 hash.

CREATE TABLE auth_email_tokens (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email      text NOT NULL,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at    timestamptz
);
CREATE INDEX auth_email_tokens_email_idx ON auth_email_tokens (email, created_at);

CREATE TABLE auth_sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  user_agent   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz
);
CREATE INDEX auth_sessions_user_idx ON auth_sessions (user_id);

-- Emails the app would have sent. Development and Test Grounds only; never read in production.
CREATE TABLE dev_outbox (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  to_address text NOT NULL,
  subject    text NOT NULL,
  body_text  text NOT NULL,
  link       text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE auth_email_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_email_tokens FORCE ROW LEVEL SECURITY;
ALTER TABLE auth_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_sessions FORCE ROW LEVEL SECURITY;
ALTER TABLE dev_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE dev_outbox FORCE ROW LEVEL SECURITY;
-- No policies and no grants for app_user: only the system connection can touch these.
-- The system connection is a superuser in development, so row-level security does not apply to it.
