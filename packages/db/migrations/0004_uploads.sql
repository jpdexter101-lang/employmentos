-- 0004: uploaded resumes. The file itself lives in private storage outside
-- the web root; this row only describes it. Type is decided from the bytes.

CREATE TABLE uploads (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  original_name      text NOT NULL CHECK (length(original_name) BETWEEN 1 AND 255),
  media_type         text NOT NULL CHECK (media_type IN (
                       'application/pdf',
                       'application/vnd.openxmlformats-officedocument.wordprocessingml.document')),
  size_bytes         integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
  sha256             text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  extraction_status  text NOT NULL DEFAULT 'pending'
                       CHECK (extraction_status IN ('pending','reading','done','failed','waiting_for_ai')),
  extraction_message text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, sha256)
);
CREATE INDEX uploads_user_idx ON uploads (user_id, created_at);

GRANT SELECT, INSERT, UPDATE, DELETE ON uploads TO app_user;
ALTER TABLE uploads ENABLE ROW LEVEL SECURITY;
ALTER TABLE uploads FORCE ROW LEVEL SECURITY;
CREATE POLICY uploads_owner ON uploads
  USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id());
