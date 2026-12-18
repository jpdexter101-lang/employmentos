-- 0007: job discovery. Boards and their postings are public information,
-- fetched by the server from Greenhouse, Lever and Ashby public feeds and
-- shared by everyone. A job a person pastes in is private to them. Matches
-- (how well a job fits one person) are private.

CREATE TABLE job_boards (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ats             text NOT NULL CHECK (ats IN ('greenhouse','lever','ashby')),
  token           text NOT NULL CHECK (token ~ '^[A-Za-z0-9._-]{1,100}$'),
  name            text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  category        text,
  starter         boolean NOT NULL DEFAULT false,
  last_fetched_at timestamptz,
  last_status     text,
  job_count       integer NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (ats, token)
);

CREATE TABLE job_postings (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id        uuid REFERENCES job_boards(id) ON DELETE CASCADE,
  -- Set only for a job a person pasted in themselves: then only they can see it.
  owner_id        uuid REFERENCES users(id) ON DELETE CASCADE,
  external_id     text,
  title           text NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
  company         text NOT NULL CHECK (length(company) BETWEEN 1 AND 200),
  location        text,
  remote          boolean NOT NULL DEFAULT false,
  employment_type text,
  pay_text        text,
  url             text CHECK (url IS NULL OR url ~ '^https://'),
  apply_url       text CHECK (apply_url IS NULL OR apply_url ~ '^https://'),
  description     text NOT NULL DEFAULT '' CHECK (length(description) <= 60000),
  posted_at       timestamptz,
  first_seen_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at    timestamptz NOT NULL DEFAULT now(),
  closed_at       timestamptz,
  CHECK ((board_id IS NULL) <> (owner_id IS NULL)),
  UNIQUE (board_id, external_id)
);
CREATE INDEX job_postings_open_idx ON job_postings (closed_at) WHERE closed_at IS NULL;
CREATE INDEX job_postings_owner_idx ON job_postings (owner_id) WHERE owner_id IS NOT NULL;

-- Employers a person added themselves (the starter directory is followed by everyone).
CREATE TABLE job_follows (
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  board_id   uuid NOT NULL REFERENCES job_boards(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, board_id)
);

CREATE TABLE job_matches (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  posting_id  uuid NOT NULL REFERENCES job_postings(id) ON DELETE CASCADE,
  tier        text NOT NULL CHECK (tier IN ('qualified','close','stretch')),
  score       real NOT NULL,
  reasons     jsonb NOT NULL DEFAULT '[]',
  gaps        jsonb NOT NULL DEFAULT '[]',
  status      text NOT NULL DEFAULT 'new' CHECK (status IN ('new','saved','hidden','preparing')),
  checked_by  text NOT NULL DEFAULT 'code' CHECK (checked_by IN ('code','ai','sample')),
  computed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, posting_id)
);
CREATE INDEX job_matches_user_idx ON job_matches (user_id, tier, score DESC);

-- Public boards: everyone may read; only the server (system access) writes.
GRANT SELECT ON job_boards TO app_user;
ALTER TABLE job_boards ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_boards FORCE ROW LEVEL SECURITY;
CREATE POLICY job_boards_read ON job_boards FOR SELECT USING (true);

-- Postings: public ones for everyone, pasted ones only for their owner.
GRANT SELECT, INSERT, DELETE ON job_postings TO app_user;
ALTER TABLE job_postings ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_postings FORCE ROW LEVEL SECURITY;
CREATE POLICY job_postings_read ON job_postings FOR SELECT
  USING (owner_id IS NULL OR owner_id = app_current_user_id());
CREATE POLICY job_postings_own_insert ON job_postings FOR INSERT
  WITH CHECK (owner_id = app_current_user_id() AND board_id IS NULL);
CREATE POLICY job_postings_own_delete ON job_postings FOR DELETE
  USING (owner_id = app_current_user_id());

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['job_follows','job_matches']
  LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO app_user', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id())',
                   t || '_owner', t);
  END LOOP;
END $$;

-- A tailored resume belongs to one job posting. Default rule (NO ACTION): a pasted
-- job with resumes made for it is kept; deleting a whole account still removes both.
ALTER TABLE resume_versions
  ADD CONSTRAINT resume_versions_job_fk FOREIGN KEY (job_id) REFERENCES job_postings(id);
