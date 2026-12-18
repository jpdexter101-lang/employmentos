// Typed view of the tables created by migrations/*.sql. The SQL files are the
// source of truth; schema.test.ts fails if this file and the database disagree.
import {
  bigint,
  boolean,
  integer,
  jsonb,
  pgTable,
  real,
  smallint,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const FACT_OWNER_TYPES = [
  "employment",
  "education",
  "project",
  "skill",
  "certification",
  "general",
] as const;
export const FACT_STATUSES = ["suggested", "user_confirmed", "rejected"] as const;
export const FACT_ORIGINS = ["user_typed", "extracted_from_upload", "ai_suggested"] as const;

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  displayName: text("display_name"),
  timeZone: text("time_zone"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  deletedAt: ts("deleted_at"),
});

export const careerProfiles = pgTable("career_profiles", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().unique(),
  currentVersion: integer("current_version").notNull().default(0),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const profileContact = pgTable("profile_contact", {
  userId: uuid("user_id").primaryKey(),
  legalName: text("legal_name"),
  preferredName: text("preferred_name"),
  emails: jsonb("emails").$type<string[]>().notNull().default([]),
  phones: jsonb("phones").$type<string[]>().notNull().default([]),
  city: text("city"),
  region: text("region"),
  postalCode: text("postal_code"),
  country: text("country"),
  links: jsonb("links").$type<{ label: string; url: string }[]>().notNull().default([]),
  /** Contact details read from an upload, waiting for the person to accept them. */
  suggested: jsonb("suggested").$type<SuggestedContact | null>(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export interface SuggestedContact {
  fullName: string | null;
  email: string | null;
  phone: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  links: string[];
  sourceUploadId: string;
}

export const EMPLOYMENT_TYPES = [
  "full_time",
  "part_time",
  "contract",
  "temporary",
  "internship",
  "self_employed",
  "volunteer",
] as const;
export const EXPERIENCE_KINDS = [
  "professional",
  "volunteer",
  "academic",
  "personal_project",
  "self_taught",
] as const;

export const employmentRecords = pgTable("employment_records", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  employer: text("employer").notNull(),
  title: text("title").notNull(),
  /** Null when not stated. */
  employmentType: text("employment_type", { enum: EMPLOYMENT_TYPES }),
  location: text("location"),
  isRemote: boolean("is_remote").notNull().default(false),
  startYear: smallint("start_year"),
  startMonth: smallint("start_month"),
  endYear: smallint("end_year"),
  endMonth: smallint("end_month"),
  isCurrent: boolean("is_current").notNull().default(false),
  reasonForLeaving: text("reason_for_leaving"),
  experienceKind: text("experience_kind", { enum: EXPERIENCE_KINDS }).notNull().default("professional"),
  sortOrder: integer("sort_order").notNull().default(0),
  reviewStatus: text("review_status", { enum: FACT_STATUSES }).notNull().default("user_confirmed"),
  origin: text("origin", { enum: FACT_ORIGINS }).notNull().default("user_typed"),
  sourceUploadId: uuid("source_upload_id"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const EDUCATION_STATUSES = ["completed", "in_progress", "not_completed", "not_stated"] as const;

export const educationRecords = pgTable("education_records", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  institution: text("institution").notNull(),
  credential: text("credential"),
  fieldOfStudy: text("field_of_study"),
  completionYear: smallint("completion_year"),
  completionMonth: smallint("completion_month"),
  status: text("status", { enum: EDUCATION_STATUSES })
    .notNull()
    .default("completed"),
  coursework: text("coursework"),
  sortOrder: integer("sort_order").notNull().default(0),
  reviewStatus: text("review_status", { enum: FACT_STATUSES }).notNull().default("user_confirmed"),
  origin: text("origin", { enum: FACT_ORIGINS }).notNull().default("user_typed"),
  sourceUploadId: uuid("source_upload_id"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const skills = pgTable("skills", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  name: text("name").notNull(),
  category: text("category"),
  level: smallint("level"),
  lastUsedYear: smallint("last_used_year"),
  experienceKind: text("experience_kind", { enum: EXPERIENCE_KINDS }).notNull().default("professional"),
  reviewStatus: text("review_status", { enum: FACT_STATUSES }).notNull().default("user_confirmed"),
  origin: text("origin", { enum: FACT_ORIGINS }).notNull().default("user_typed"),
  sourceUploadId: uuid("source_upload_id"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const projects = pgTable("projects", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  name: text("name").notNull(),
  description: text("description"),
  role: text("role"),
  technologies: jsonb("technologies").$type<string[]>().notNull().default([]),
  startYear: smallint("start_year"),
  startMonth: smallint("start_month"),
  endYear: smallint("end_year"),
  endMonth: smallint("end_month"),
  links: jsonb("links").$type<{ label: string; url: string }[]>().notNull().default([]),
  reviewStatus: text("review_status", { enum: FACT_STATUSES }).notNull().default("user_confirmed"),
  origin: text("origin", { enum: FACT_ORIGINS }).notNull().default("user_typed"),
  sourceUploadId: uuid("source_upload_id"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const certifications = pgTable("certifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  name: text("name").notNull(),
  issuer: text("issuer"),
  issueYear: smallint("issue_year"),
  issueMonth: smallint("issue_month"),
  expiryYear: smallint("expiry_year"),
  expiryMonth: smallint("expiry_month"),
  verificationUrl: text("verification_url"),
  reviewStatus: text("review_status", { enum: FACT_STATUSES }).notNull().default("user_confirmed"),
  origin: text("origin", { enum: FACT_ORIGINS }).notNull().default("user_typed"),
  sourceUploadId: uuid("source_upload_id"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const workPreferences = pgTable("work_preferences", {
  userId: uuid("user_id").primaryKey(),
  titles: jsonb("titles").$type<string[]>().notNull().default([]),
  industries: jsonb("industries").$type<string[]>().notNull().default([]),
  minPayCents: bigint("min_pay_cents", { mode: "number" }),
  targetPayCents: bigint("target_pay_cents", { mode: "number" }),
  payCurrency: text("pay_currency").notNull().default("USD"),
  payPeriod: text("pay_period", { enum: ["hour", "year"] }).notNull().default("year"),
  employmentTypes: jsonb("employment_types").$type<string[]>().notNull().default([]),
  arrangements: jsonb("arrangements").$type<string[]>().notNull().default([]),
  location: text("location"),
  radiusKm: integer("radius_km"),
  homeState: text("home_state"),
  timeZone: text("time_zone"),
  excludeIndustries: jsonb("exclude_industries").$type<string[]>().notNull().default([]),
  excludeKeywords: jsonb("exclude_keywords").$type<string[]>().notNull().default([]),
  maxYearsRequired: integer("max_years_required"),
  minHourlyCents: integer("min_hourly_cents"),
  maxAgeDays: integer("max_age_days").notNull().default(21),
  schedule: text("schedule"),
  travel: text("travel"),
  openToRelocation: boolean("open_to_relocation"),
  excludedEmployers: jsonb("excluded_employers").$type<string[]>().notNull().default([]),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});


export const profileFacts = pgTable("profile_facts", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  ownerType: text("owner_type", { enum: FACT_OWNER_TYPES }).notNull(),
  ownerId: uuid("owner_id"),
  text: text("text").notNull(),
  status: text("status", { enum: FACT_STATUSES }).notNull().default("suggested"),
  origin: text("origin", { enum: FACT_ORIGINS }).notNull(),
  evidenceNote: text("evidence_note"),
  evidenceUrl: text("evidence_url"),
  sourceUploadId: uuid("source_upload_id"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const profileSnapshots = pgTable("profile_snapshots", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  version: integer("version").notNull(),
  content: jsonb("content").notNull(),
  sha256: text("sha256").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

// ---- AI call log (0003). Counts and cost only, never content. Append-only for the app. ----

export const AGENT_ACTION_STATUSES = ["ok", "refused", "invalid_output", "truncated", "error"] as const;

export const agentActions = pgTable("agent_actions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  task: text("task").notNull(),
  promptVersion: text("prompt_version").notNull(),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  status: text("status", { enum: AGENT_ACTION_STATUSES }).notNull(),
  inputTokens: integer("input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
  cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
  costMicroUsd: bigint("cost_micro_usd", { mode: "number" }).notNull().default(0),
  durationMs: integer("duration_ms").notNull().default(0),
  createdAt: ts("created_at").notNull().defaultNow(),
});

// ---- Uploaded resumes (0004). The file lives in private storage; this row describes it. ----

export const UPLOAD_MEDIA_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
] as const;
export const EXTRACTION_STATUSES = ["pending", "reading", "done", "failed", "waiting_for_ai"] as const;

export const uploads = pgTable("uploads", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  originalName: text("original_name").notNull(),
  mediaType: text("media_type", { enum: UPLOAD_MEDIA_TYPES }).notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  sha256: text("sha256").notNull(),
  extractionStatus: text("extraction_status", { enum: EXTRACTION_STATUSES }).notNull().default("pending"),
  extractionMessage: text("extraction_message"),
  droppedCount: integer("dropped_count").notNull().default(0),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

// ---- Resume versions (0006). Approved versions are frozen by a database trigger. ----

export const RESUME_KINDS = ["base", "tailored"] as const;
export const RESUME_STATUSES = ["making", "draft", "approved", "failed"] as const;

export const resumeVersions = pgTable("resume_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  kind: text("kind", { enum: RESUME_KINDS }).notNull(),
  jobId: uuid("job_id"),
  snapshotId: uuid("snapshot_id"),
  status: text("status", { enum: RESUME_STATUSES }).notNull().default("making"),
  message: text("message"),
  target: text("target"),
  content: jsonb("content"),
  changes: jsonb("changes").notNull().default([]),
  questions: jsonb("questions").notNull().default([]),
  droppedCount: integer("dropped_count").notNull().default(0),
  aiSource: text("ai_source", { enum: ["ai", "sample", "none"] }),
  sha256: text("sha256"),
  approvedAt: ts("approved_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

// ---- Job discovery (0007). Boards and their postings are public; matches are private. ----

export const JOB_ATS = ["greenhouse", "lever", "ashby"] as const;
export const MATCH_TIERS = ["qualified", "close", "stretch"] as const;
export const MATCH_STATUSES = ["new", "saved", "hidden", "preparing"] as const;

export const jobBoards = pgTable("job_boards", {
  id: uuid("id").primaryKey().defaultRandom(),
  ats: text("ats", { enum: JOB_ATS }).notNull(),
  token: text("token").notNull(),
  name: text("name").notNull(),
  category: text("category"),
  starter: boolean("starter").notNull().default(false),
  lastFetchedAt: ts("last_fetched_at"),
  lastStatus: text("last_status"),
  jobCount: integer("job_count").notNull().default(0),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const jobPostings = pgTable("job_postings", {
  id: uuid("id").primaryKey().defaultRandom(),
  boardId: uuid("board_id"),
  ownerId: uuid("owner_id"),
  externalId: text("external_id"),
  title: text("title").notNull(),
  company: text("company").notNull(),
  location: text("location"),
  remote: boolean("remote").notNull().default(false),
  employmentType: text("employment_type"),
  payText: text("pay_text"),
  url: text("url"),
  applyUrl: text("apply_url"),
  description: text("description").notNull().default(""),
  postedAt: ts("posted_at"),
  firstSeenAt: ts("first_seen_at").notNull().defaultNow(),
  lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
  closedAt: ts("closed_at"),
});

export const jobFollows = pgTable("job_follows", {
  userId: uuid("user_id").notNull(),
  boardId: uuid("board_id").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export interface MatchNote {
  decision?: "keep" | "flag" | "drop";
  quote?: string;
  text: string;
  kind: "title" | "skill" | "experience" | "education" | "location" | "pay" | "other";
}

export const jobMatches = pgTable("job_matches", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  postingId: uuid("posting_id").notNull(),
  filtered: boolean("filtered").notNull().default(false),
  hourlyPay: text("hourly_pay"),
  tier: text("tier", { enum: MATCH_TIERS }).notNull(),
  score: real("score").notNull(),
  reasons: jsonb("reasons").$type<MatchNote[]>().notNull().default([]),
  gaps: jsonb("gaps").$type<MatchNote[]>().notNull().default([]),
  status: text("status", { enum: MATCH_STATUSES }).notNull().default("new"),
  checkedBy: text("checked_by", { enum: ["code", "ai", "sample"] }).notNull().default("code"),
  computedAt: ts("computed_at").notNull().defaultNow(),
});

// ---- Applications (0008). We prepare; the person submits on the employer's site. ----

export const APPLICATION_STATUSES = ["preparing", "ready", "applied", "failed"] as const;

export interface Letter {
  paragraphs: string[];
  source: "ai" | "template";
  dropped: number;
  editedByPerson?: boolean;
}
export interface PreparedAnswer {
  question: string;
  answer: string | null;
  kind: "factual" | "narrative" | "sensitive";
  note?: string;
}

export const applications = pgTable("applications", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  postingId: uuid("posting_id").notNull(),
  status: text("status", { enum: APPLICATION_STATUSES }).notNull().default("preparing"),
  message: text("message"),
  resumeVersionId: uuid("resume_version_id"),
  letter: jsonb("letter").$type<Letter | null>(),
  answers: jsonb("answers").$type<PreparedAnswer[]>().notNull().default([]),
  appliedAt: ts("applied_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

// ---- System-only tables (0002). The app_user role cannot touch these. ----

export const authEmailTokens = pgTable("auth_email_tokens", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: ts("created_at").notNull().defaultNow(),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
});

export const authSessions = pgTable("auth_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  userAgent: text("user_agent"),
  createdAt: ts("created_at").notNull().defaultNow(),
  lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
  expiresAt: ts("expires_at").notNull(),
  revokedAt: ts("revoked_at"),
});

export const devOutbox = pgTable("dev_outbox", {
  id: uuid("id").primaryKey().defaultRandom(),
  toAddress: text("to_address").notNull(),
  subject: text("subject").notNull(),
  bodyText: text("body_text").notNull(),
  link: text("link"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/** Every table that belongs to one person. Used by the isolation tests. */
export const PERSON_TABLES = {
  career_profiles: careerProfiles,
  profile_contact: profileContact,
  employment_records: employmentRecords,
  education_records: educationRecords,
  skills,
  projects,
  certifications,
  work_preferences: workPreferences,
  profile_facts: profileFacts,
  profile_snapshots: profileSnapshots,
  agent_actions: agentActions,
  uploads,
  resume_versions: resumeVersions,
  job_follows: jobFollows,
  job_matches: jobMatches,
  applications,
} as const;

/** Public job data, readable by everyone, written only by the server (pasted jobs excepted). */
export const PUBLIC_TABLES = {
  job_boards: jobBoards,
  job_postings: jobPostings,
} as const;

export const SYSTEM_TABLES = {
  auth_email_tokens: authEmailTokens,
  auth_sessions: authSessions,
  dev_outbox: devOutbox,
} as const;

export const ALL_TABLES = { users, ...PERSON_TABLES, ...PUBLIC_TABLES, ...SYSTEM_TABLES } as const;
