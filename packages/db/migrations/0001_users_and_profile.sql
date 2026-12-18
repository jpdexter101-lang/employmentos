-- 0001: users and the Career Profile (proposal section 5.1 and 5.2).
-- Every person-owned table has user_id and row-level security. The app role
-- (app_user) only ever sees rows whose user_id matches app.user_id, which the
-- server sets per transaction. Partial dates are year + month (both optional)
-- because many people do not know exact days.

CREATE TABLE users (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email        text NOT NULL UNIQUE CHECK (email = lower(email) AND position('@' IN email) > 1),
  display_name text,
  time_zone    text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  deleted_at   timestamptz
);

CREATE TABLE career_profiles (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  current_version integer NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE profile_contact (
  user_id        uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  legal_name     text,
  preferred_name text,
  emails         jsonb NOT NULL DEFAULT '[]'::jsonb,
  phones         jsonb NOT NULL DEFAULT '[]'::jsonb,
  city           text,
  region         text,
  postal_code    text,
  country        text,
  links          jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE employment_records (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  employer           text NOT NULL,
  title              text NOT NULL,
  employment_type    text NOT NULL DEFAULT 'full_time' CHECK (employment_type IN
                       ('full_time','part_time','contract','temporary','internship','self_employed','volunteer')),
  location           text,
  is_remote          boolean NOT NULL DEFAULT false,
  start_year         smallint CHECK (start_year BETWEEN 1900 AND 2200),
  start_month        smallint CHECK (start_month BETWEEN 1 AND 12),
  end_year           smallint CHECK (end_year BETWEEN 1900 AND 2200),
  end_month          smallint CHECK (end_month BETWEEN 1 AND 12),
  is_current         boolean NOT NULL DEFAULT false,
  reason_for_leaving text,
  experience_kind    text NOT NULL DEFAULT 'professional' CHECK (experience_kind IN
                       ('professional','volunteer','academic','personal_project','self_taught')),
  sort_order         integer NOT NULL DEFAULT 0,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (start_month IS NULL OR start_year IS NOT NULL),
  CHECK (end_month IS NULL OR end_year IS NOT NULL),
  CHECK (NOT (is_current AND end_year IS NOT NULL))
);

CREATE TABLE education_records (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  institution      text NOT NULL,
  credential       text,
  field_of_study   text,
  completion_year  smallint CHECK (completion_year BETWEEN 1900 AND 2200),
  completion_month smallint CHECK (completion_month BETWEEN 1 AND 12),
  status           text NOT NULL DEFAULT 'completed' CHECK (status IN ('completed','in_progress','not_completed')),
  coursework       text,
  sort_order       integer NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE skills (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name            text NOT NULL,
  category        text,
  level           smallint CHECK (level BETWEEN 1 AND 5),
  last_used_year  smallint CHECK (last_used_year BETWEEN 1900 AND 2200),
  experience_kind text NOT NULL DEFAULT 'professional' CHECK (experience_kind IN
                    ('professional','volunteer','academic','personal_project','self_taught')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, name)
);

CREATE TABLE projects (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         text NOT NULL,
  description  text,
  role         text,
  technologies jsonb NOT NULL DEFAULT '[]'::jsonb,
  start_year   smallint CHECK (start_year BETWEEN 1900 AND 2200),
  start_month  smallint CHECK (start_month BETWEEN 1 AND 12),
  end_year     smallint CHECK (end_year BETWEEN 1900 AND 2200),
  end_month    smallint CHECK (end_month BETWEEN 1 AND 12),
  links        jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE certifications (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name             text NOT NULL,
  issuer           text,
  issue_year       smallint CHECK (issue_year BETWEEN 1900 AND 2200),
  issue_month      smallint CHECK (issue_month BETWEEN 1 AND 12),
  expiry_year      smallint CHECK (expiry_year BETWEEN 1900 AND 2200),
  expiry_month     smallint CHECK (expiry_month BETWEEN 1 AND 12),
  verification_url text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE work_preferences (
  user_id            uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  titles             jsonb NOT NULL DEFAULT '[]'::jsonb,
  industries         jsonb NOT NULL DEFAULT '[]'::jsonb,
  min_pay_cents      bigint CHECK (min_pay_cents >= 0),
  target_pay_cents   bigint CHECK (target_pay_cents >= 0),
  pay_currency       text NOT NULL DEFAULT 'USD',
  pay_period         text NOT NULL DEFAULT 'year' CHECK (pay_period IN ('hour','year')),
  employment_types   jsonb NOT NULL DEFAULT '[]'::jsonb,
  arrangements       jsonb NOT NULL DEFAULT '[]'::jsonb,
  location           text,
  radius_km          integer CHECK (radius_km >= 0),
  schedule           text,
  travel             text,
  open_to_relocation boolean,
  excluded_employers jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at         timestamptz NOT NULL DEFAULT now()
);

-- One row per statement that could appear on a resume. Only user_confirmed
-- facts may ever be used in a generated document (enforced in code and tested).
CREATE TABLE profile_facts (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  owner_type    text NOT NULL CHECK (owner_type IN ('employment','education','project','skill','certification','general')),
  owner_id      uuid,
  text          text NOT NULL CHECK (length(btrim(text)) > 0),
  status        text NOT NULL DEFAULT 'suggested' CHECK (status IN ('suggested','user_confirmed','rejected')),
  origin        text NOT NULL CHECK (origin IN ('user_typed','extracted_from_upload','ai_suggested')),
  evidence_note text,
  evidence_url  text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CHECK ((owner_type = 'general') = (owner_id IS NULL))
);
CREATE INDEX profile_facts_user_idx ON profile_facts (user_id, owner_type, owner_id);

-- Frozen copies of the whole profile. Documents point at these, never at live rows.
CREATE TABLE profile_snapshots (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  version    integer NOT NULL CHECK (version > 0),
  content    jsonb NOT NULL,
  sha256     text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, version)
);

-- ---------------------------------------------------------------------------
-- Tenant isolation
-- ---------------------------------------------------------------------------
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    CREATE ROLE app_user NOLOGIN;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO app_user;

CREATE FUNCTION app_current_user_id() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;
GRANT EXECUTE ON FUNCTION app_current_user_id() TO app_user;

GRANT SELECT, UPDATE ON users TO app_user;
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
CREATE POLICY users_self ON users USING (id = app_current_user_id()) WITH CHECK (id = app_current_user_id());

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['career_profiles','profile_contact','employment_records','education_records',
                           'skills','projects','certifications','work_preferences','profile_facts']
  LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO app_user', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id())',
                   t || '_owner', t);
  END LOOP;
END $$;

-- Snapshots are append-only for the app: no UPDATE or DELETE grant.
GRANT SELECT, INSERT ON profile_snapshots TO app_user;
ALTER TABLE profile_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE profile_snapshots FORCE ROW LEVEL SECURITY;
CREATE POLICY profile_snapshots_owner ON profile_snapshots
  USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id());
