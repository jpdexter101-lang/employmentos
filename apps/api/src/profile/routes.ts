import {
  schema,
  withUser,
  type DatabaseHandle,

  type UserTx,
} from "@eos/db";
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";

const {
  certifications,
  educationRecords,
  employmentRecords,
  profileContact,
  profileFacts,
  projects,
  skills,
  EDUCATION_STATUSES,
  EMPLOYMENT_TYPES,
  EXPERIENCE_KINDS,
} = schema;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(reply: FastifyReply, status: number, code: string, message: string) {
  return reply.code(status).send({ error: code, message });
}

// ---- What a person may type, per kind of item. Unknown is always allowed. ----

const text = (max: number) => z.string().trim().min(1).max(max);
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => (v ? v : null));
const year = z.number().int().min(1940).max(2100).nullable();
const month = z.number().int().min(1).max(12).nullable();

const employmentFields = z
  .object({
    title: text(200),
    employer: text(200),
    location: optText(200),
    employmentType: z.enum(EMPLOYMENT_TYPES).nullable(),
    experienceKind: z.enum(EXPERIENCE_KINDS),
    startYear: year,
    startMonth: month,
    endYear: year,
    endMonth: month,
    isCurrent: z.boolean(),
  })
  .strict()
  .refine((v) => !(v.isCurrent && v.endYear !== null), { message: "A current job cannot have an end year." })
  .refine((v) => v.startMonth === null || v.startYear !== null, { message: "Add the start year too." })
  .refine((v) => v.endMonth === null || v.endYear !== null, { message: "Add the end year too." })
  .refine((v) => v.startYear === null || v.endYear === null || v.endYear >= v.startYear, {
    message: "The end year is before the start year.",
  });

const educationFields = z
  .object({
    institution: text(200),
    credential: optText(200),
    fieldOfStudy: optText(200),
    status: z.enum(EDUCATION_STATUSES),
    completionYear: year,
    completionMonth: month,
  })
  .strict()
  .refine((v) => v.completionMonth === null || v.completionYear !== null, { message: "Add the year too." });

const skillFields = z.object({ name: text(100) }).strict();
const certificationFields = z
  .object({ name: text(200), issuer: optText(200), issueYear: year, expiryYear: year })
  .strict();
const projectFields = z.object({ name: text(200), description: optText(1000) }).strict();
const factFields = z.object({ text: text(500) }).strict();

const KINDS = {
  employment: { table: employmentRecords, fields: employmentFields },
  education: { table: educationRecords, fields: educationFields },
  skill: { table: skills, fields: skillFields },
  certification: { table: certifications, fields: certificationFields },
  project: { table: projects, fields: projectFields },
} as const;
type Kind = keyof typeof KINDS;
const isKind = (k: string): k is Kind => k in KINDS;

// "suggested" lets Undo put a removed suggestion back exactly as it was.
const reviewBody = z.object({ status: z.enum(["user_confirmed", "rejected", "suggested"]) }).strict();
const newFactBody = z
  .object({ ownerType: z.enum(["employment", "general"]), ownerId: z.string().regex(UUID_RE).nullable(), text: text(500) })
  .strict()
  .refine((v) => (v.ownerType === "general") === (v.ownerId === null), { message: "Pick the job this belongs to." });

const contactBody = z
  .object({
    legalName: optText(200),
    preferredName: optText(200),
    email: optText(320),
    phone: optText(50),
    city: optText(100),
    region: optText(100),
    country: optText(100),
  })
  .strict();

/** Field names as a person would say them. */
const FIELD_NAMES: Record<string, string> = {
  title: "the job title",
  employer: "the employer",
  institution: "the school or training provider",
  name: "the name",
  text: "the text",
  legalName: "your name",
  email: "the email",
  phone: "the phone number",
};

/** The first readable problem from a validation failure. */
function problem(err: z.ZodError): string {
  const issue = err.issues[0];
  if (!issue) return "Check the details and try again.";
  if (issue.code === "custom") return issue.message;
  const key = String(issue.path[0] ?? "");
  const field = FIELD_NAMES[key] ?? (key ? `the ${key.replace(/([A-Z])/g, " $1").toLowerCase()}` : "the details");
  if (issue.code === "too_small") return `Fill in ${field}.`;
  if (issue.code === "too_big") return `That is too long for ${field}.`;
  return `Check ${field} and try again.`;
}

// ---- Reading the whole profile for the review screen ----

type Dated = { isCurrent: boolean; startYear: number | null; endYear: number | null; sortOrder: number };
/** Current roles first, then by when they ended (or started). Undated last. */
export function newestFirst(a: Dated, b: Dated): number {
  if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
  const ka = a.endYear ?? a.startYear ?? -1;
  const kb = b.endYear ?? b.startYear ?? -1;
  return kb - ka || (b.startYear ?? -1) - (a.startYear ?? -1) || a.sortOrder - b.sortOrder;
}

async function loadProfile(tx: UserTx) {
  const notRejected = <T extends typeof employmentRecords | typeof educationRecords | typeof skills | typeof certifications | typeof projects>(t: T) =>
    ne(t.reviewStatus, "rejected");
  const [contact] = await tx.select().from(profileContact);
  const jobs = await tx
    .select()
    .from(employmentRecords)
    .where(notRejected(employmentRecords))
    .orderBy(asc(employmentRecords.sortOrder), asc(employmentRecords.createdAt));
  const facts = await tx
    .select()
    .from(profileFacts)
    .where(ne(profileFacts.status, "rejected"))
    .orderBy(asc(profileFacts.createdAt));
  const view = <T extends { userId: string; createdAt: Date; updatedAt: Date }>(r: T) => {
    const { userId: _u, createdAt: _c, updatedAt: _d, ...rest } = r;
    return rest;
  };
  return {
    contact: contact
      ? {
          legalName: contact.legalName,
          preferredName: contact.preferredName,
          email: contact.emails[0] ?? null,
          phone: contact.phones[0] ?? null,
          city: contact.city,
          region: contact.region,
          country: contact.country,
          suggested: contact.suggested,
        }
      : null,
    // Newest first: current roles, then by when they ended (or started). Undated last.
    jobs: [...jobs].sort(newestFirst).map((j) => ({
      ...view(j),
      facts: facts.filter((f) => f.ownerType === "employment" && f.ownerId === j.id).map(view),
    })),
    generalFacts: facts.filter((f) => f.ownerType === "general").map(view),
    education: (await tx.select().from(educationRecords).where(notRejected(educationRecords)).orderBy(asc(educationRecords.sortOrder))).map(view),
    skills: (await tx.select().from(skills).where(notRejected(skills)).orderBy(asc(skills.createdAt))).map(view),
    certifications: (await tx.select().from(certifications).where(notRejected(certifications)).orderBy(asc(certifications.createdAt))).map(view),
    projects: (await tx.select().from(projects).where(notRejected(projects)).orderBy(asc(projects.createdAt))).map(view),
  };
}

export async function registerProfile(app: FastifyInstance, opts: { db: DatabaseHandle }) {
  const as = <T>(userId: string, fn: (tx: UserTx) => Promise<T>) => withUser(opts.db, userId, fn);

  app.get("/api/profile", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    return { profile: await as(req.user.id, loadProfile) };
  });

  // Add an item the person typed. Typed items are confirmed: they are the person's own words.
  app.post<{ Params: { kind: string } }>("/api/profile/:kind", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    const userId = req.user.id;
    if (req.params.kind === "fact") {
      const parsed = newFactBody.safeParse(req.body);
      if (!parsed.success) return fail(reply, 400, "invalid", problem(parsed.error));
      const row = await as(userId, async (tx) => {
        if (parsed.data.ownerId) {
          const [job] = await tx.select({ id: employmentRecords.id }).from(employmentRecords).where(eq(employmentRecords.id, parsed.data.ownerId));
          if (!job) return null;
        }
        const [r] = await tx
          .insert(profileFacts)
          .values({ userId, ...parsed.data, status: "user_confirmed", origin: "user_typed" })
          .returning({ id: profileFacts.id });
        return r!;
      });
      if (!row) return fail(reply, 404, "not_found", "That job was not found.");
      return reply.code(201).send({ id: row.id });
    }
    if (!isKind(req.params.kind)) return fail(reply, 404, "not_found", "Unknown kind of item.");
    const { table, fields } = KINDS[req.params.kind];
    const parsed = fields.safeParse(req.body);
    if (!parsed.success) return fail(reply, 400, "invalid", problem(parsed.error));
    const row = await as(userId, async (tx) => {
      const [r] = await tx
        .insert(table)
        .values({ ...(parsed.data as object), userId, reviewStatus: "user_confirmed", origin: "user_typed" } as never)
        .returning({ id: table.id });
      return r!;
    });
    return reply.code(201).send({ id: row.id });
  });

  // Edit an item. Saving your own edit confirms it: you have now checked it.
  app.patch<{ Params: { kind: string; id: string } }>("/api/profile/:kind/:id", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    if (!UUID_RE.test(req.params.id)) return fail(reply, 404, "not_found", "That item was not found.");
    const now = new Date();
    if (req.params.kind === "fact") {
      const parsed = factFields.safeParse(req.body);
      if (!parsed.success) return fail(reply, 400, "invalid", problem(parsed.error));
      const rows = await as(req.user.id, (tx) =>
        tx
          .update(profileFacts)
          .set({ text: parsed.data.text, status: "user_confirmed", updatedAt: now })
          .where(eq(profileFacts.id, req.params.id))
          .returning({ id: profileFacts.id }),
      );
      return rows.length ? { ok: true } : fail(reply, 404, "not_found", "That item was not found.");
    }
    if (!isKind(req.params.kind)) return fail(reply, 404, "not_found", "Unknown kind of item.");
    const { table, fields } = KINDS[req.params.kind];
    const parsed = fields.safeParse(req.body);
    if (!parsed.success) return fail(reply, 400, "invalid", problem(parsed.error));
    const rows = await as(req.user.id, (tx) =>
      tx
        .update(table)
        .set({ ...(parsed.data as object), reviewStatus: "user_confirmed", updatedAt: now } as never)
        .where(eq(table.id, req.params.id))
        .returning({ id: table.id }),
    );
    return rows.length ? { ok: true } : fail(reply, 404, "not_found", "That item was not found.");
  });

  // Confirm or remove. Removing a job removes its unconfirmed achievements with it;
  // confirming a job with `andFacts` confirms its suggested achievements too.
  app.post<{ Params: { kind: string; id: string }; Querystring: { andFacts?: string } }>(
    "/api/profile/:kind/:id/review",
    async (req, reply) => {
      if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
      if (!UUID_RE.test(req.params.id)) return fail(reply, 404, "not_found", "That item was not found.");
      const parsed = reviewBody.safeParse(req.body);
      if (!parsed.success) return fail(reply, 400, "invalid", "Choose confirm or remove.");
      const status = parsed.data.status;
      const now = new Date();
      const id = req.params.id;
      const found = await as(req.user.id, async (tx) => {
        if (req.params.kind === "fact") {
          const r = await tx.update(profileFacts).set({ status, updatedAt: now }).where(eq(profileFacts.id, id)).returning({ id: profileFacts.id });
          return r.length > 0;
        }
        if (!isKind(req.params.kind)) return false;
        const { table } = KINDS[req.params.kind];
        const r = await tx
          .update(table)
          .set({ reviewStatus: status, updatedAt: now } as never)
          .where(eq(table.id, id))
          .returning({ id: table.id });
        if (r.length === 0) return false;
        if (req.params.kind === "employment") {
          const owned = and(eq(profileFacts.ownerType, "employment"), eq(profileFacts.ownerId, id));
          if (status === "rejected") {
            await tx.update(profileFacts).set({ status: "rejected", updatedAt: now }).where(and(owned, eq(profileFacts.status, "suggested")));
          } else if (req.query.andFacts === "1") {
            await tx.update(profileFacts).set({ status: "user_confirmed", updatedAt: now }).where(and(owned, eq(profileFacts.status, "suggested")));
          }
        }
        return true;
      });
      return found ? { ok: true } : fail(reply, 404, "not_found", "That item was not found.");
    },
  );

  // Contact details: typed by the person, or accepted from a suggestion.
  app.put("/api/profile/contact", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    const parsed = contactBody.safeParse(req.body);
    if (!parsed.success) return fail(reply, 400, "invalid", problem(parsed.error));
    const c = parsed.data;
    const values = {
      legalName: c.legalName,
      preferredName: c.preferredName,
      emails: c.email ? [c.email] : [],
      phones: c.phone ? [c.phone] : [],
      city: c.city,
      region: c.region,
      country: c.country,
      suggested: null as schema.SuggestedContact | null,
      updatedAt: new Date(),
    };
    await as(req.user.id, (tx) =>
      tx
        .insert(profileContact)
        .values({ userId: req.user!.id, ...values })
        .onConflictDoUpdate({ target: profileContact.userId, set: values }),
    );
    return { ok: true };
  });

  app.post("/api/profile/contact/dismiss", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    await as(req.user.id, (tx) => tx.update(profileContact).set({ suggested: null, updatedAt: new Date() }));
    return { ok: true };
  });

  // How much is left to review, for the page header and later the hints (task 9).
  app.get("/api/profile/pending", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    const n = await as(req.user.id, async (tx) => {
      let total = 0;
      for (const t of [employmentRecords, educationRecords, skills, certifications, projects]) {
        total += (await tx.select({ id: t.id }).from(t).where(eq(t.reviewStatus, "suggested"))).length;
      }
      total += (await tx.select({ id: profileFacts.id }).from(profileFacts).where(inArray(profileFacts.status, ["suggested"]))).length;
      return total;
    });
    return { pending: n };
  });
}
