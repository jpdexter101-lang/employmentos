-- 0008: applications. One per person per job: the tailored resume, the cover
-- letter and draft answers we prepared, and when the person says they applied.
-- We never submit anything: the person presses Submit on the employer's site.

CREATE TABLE applications (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  posting_id        uuid NOT NULL REFERENCES job_postings(id),
  status            text NOT NULL DEFAULT 'preparing' CHECK (status IN ('preparing','ready','applied','failed')),
  message           text,
  resume_version_id uuid REFERENCES resume_versions(id),
  -- Cover letter: paragraphs, where they came from ('ai' or 'template'), and how many sentences the check removed.
  letter            jsonb,
  answers           jsonb NOT NULL DEFAULT '[]',
  applied_at        timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'applied') = (applied_at IS NOT NULL)),
  UNIQUE (user_id, posting_id)
);
CREATE INDEX applications_user_idx ON applications (user_id, created_at);

GRANT SELECT, INSERT, UPDATE, DELETE ON applications TO app_user;
ALTER TABLE applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE applications FORCE ROW LEVEL SECURITY;
CREATE POLICY applications_owner ON applications
  USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id());
