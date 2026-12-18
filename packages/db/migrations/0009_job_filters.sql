ALTER TABLE work_preferences
  ADD COLUMN home_state text,
  ADD COLUMN time_zone text,
  ADD COLUMN exclude_industries jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN exclude_keywords jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN max_years_required integer CHECK (max_years_required >= 0),
  ADD COLUMN min_hourly_cents integer CHECK (min_hourly_cents >= 0),
  ADD COLUMN max_age_days integer NOT NULL DEFAULT 21 CHECK (max_age_days > 0);

-- Filtering can be reversed without changing a person's saved or dismissed status.
ALTER TABLE job_matches
  ADD COLUMN filtered boolean NOT NULL DEFAULT false,
  ADD COLUMN hourly_pay text;
