-- 0005: every profile item records where it came from and whether the person
-- has confirmed it. Things a person types are confirmed; things read from an
-- upload start as suggestions. Only confirmed items may ever reach a document.

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['employment_records','education_records','skills','projects','certifications']
  LOOP
    EXECUTE format($f$
      ALTER TABLE %I
        ADD COLUMN review_status text NOT NULL DEFAULT 'user_confirmed'
          CHECK (review_status IN ('suggested','user_confirmed','rejected')),
        ADD COLUMN origin text NOT NULL DEFAULT 'user_typed'
          CHECK (origin IN ('user_typed','extracted_from_upload','ai_suggested')),
        ADD COLUMN source_upload_id uuid REFERENCES uploads(id) ON DELETE SET NULL
    $f$, t);
  END LOOP;
END $$;

ALTER TABLE profile_facts ADD COLUMN source_upload_id uuid REFERENCES uploads(id) ON DELETE SET NULL;

-- Contact details read from an upload wait here until the person accepts them.
ALTER TABLE profile_contact ADD COLUMN suggested jsonb;

-- How many items the truth check removed from the last reading, shown to the person.
ALTER TABLE uploads ADD COLUMN dropped_count integer NOT NULL DEFAULT 0 CHECK (dropped_count >= 0);

-- Unknown is a real answer. A resume that does not say a course was finished,
-- or a job was full time, must not be recorded as if it did.
ALTER TABLE education_records DROP CONSTRAINT education_records_status_check;
ALTER TABLE education_records ADD CONSTRAINT education_records_status_check
  CHECK (status IN ('completed','in_progress','not_completed','not_stated'));
ALTER TABLE employment_records ALTER COLUMN employment_type DROP NOT NULL;
ALTER TABLE employment_records ALTER COLUMN employment_type DROP DEFAULT;
