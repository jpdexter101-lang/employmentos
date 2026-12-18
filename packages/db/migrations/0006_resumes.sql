-- 0006: resume versions. A base resume (the makeover) or one tailored to a
-- job. Drafts can be edited; an approved version is frozen for good, enforced
-- by a trigger so no code path can change it. Changes make a new version.

CREATE TABLE resume_versions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind          text NOT NULL CHECK (kind IN ('base','tailored')),
  job_id        uuid,
  snapshot_id   uuid REFERENCES profile_snapshots(id),
  status        text NOT NULL DEFAULT 'making' CHECK (status IN ('making','draft','approved','failed')),
  message       text,
  target        text CHECK (target IS NULL OR length(target) <= 200),
  -- The finished resume (ResumeDoc), the line-by-line changes and the questions for the person.
  content       jsonb,
  changes       jsonb NOT NULL DEFAULT '[]',
  questions     jsonb NOT NULL DEFAULT '[]',
  dropped_count integer NOT NULL DEFAULT 0 CHECK (dropped_count >= 0),
  ai_source     text CHECK (ai_source IS NULL OR ai_source IN ('ai','sample','none')),
  sha256        text CHECK (sha256 IS NULL OR sha256 ~ '^[0-9a-f]{64}$'),
  approved_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'approved') = (approved_at IS NOT NULL AND sha256 IS NOT NULL))
);
CREATE INDEX resume_versions_user_idx ON resume_versions (user_id, created_at);

-- Deleting a whole account still removes everything: the cascade runs after the
-- users row is gone, and only then is an approved version allowed to go.
CREATE FUNCTION resume_versions_frozen() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM users WHERE id = OLD.user_id) THEN
    RETURN OLD;
  END IF;
  IF OLD.status = 'approved' THEN
    RAISE EXCEPTION 'approved resume versions cannot be changed or deleted' USING ERRCODE = 'check_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER resume_versions_frozen BEFORE UPDATE OR DELETE ON resume_versions
  FOR EACH ROW EXECUTE FUNCTION resume_versions_frozen();

GRANT SELECT, INSERT, UPDATE, DELETE ON resume_versions TO app_user;
ALTER TABLE resume_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE resume_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY resume_versions_owner ON resume_versions
  USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id());
