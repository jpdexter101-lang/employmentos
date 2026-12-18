import { schema, withUser, type DatabaseHandle, type UserTx } from "@eos/db";
import { resumeDocx, resumeFileName, resumePdf, type ResumeDoc } from "@eos/documents";
import { desc, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { createLimiter, HOUR, TOO_MANY } from "../limits.ts";
import { docSha } from "../resume/build.ts";
import type { KitMaker } from "./kit.ts";

const { applications, jobMatches, jobPostings, profileContact, resumeVersions } = schema;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (reply: FastifyReply, status: number, code: string, message: string) => reply.code(status).send({ error: code, message });

const startBody = z.object({ postingId: z.string().regex(UUID_RE) }).strict();
const letterBody = z.object({ paragraphs: z.array(z.string().trim().min(1).max(2000)).min(1).max(10) }).strict();

type App = typeof applications.$inferSelect;

async function details(tx: UserTx, app: App) {
  const [posting] = await tx
    .select({
      id: jobPostings.id,
      title: jobPostings.title,
      company: jobPostings.company,
      location: jobPostings.location,
      remote: jobPostings.remote,
      payText: jobPostings.payText,
      url: jobPostings.url,
      applyUrl: jobPostings.applyUrl,
      closed: jobPostings.closedAt,
    })
    .from(jobPostings)
    .where(eq(jobPostings.id, app.postingId));
  const [match] = await tx.select({ tier: jobMatches.tier, reasons: jobMatches.reasons, gaps: jobMatches.gaps }).from(jobMatches).where(eq(jobMatches.postingId, app.postingId));
  return {
    id: app.id,
    status: app.status,
    message: app.message,
    resumeVersionId: app.resumeVersionId,
    letter: app.letter,
    answers: app.answers,
    appliedAt: app.appliedAt,
    createdAt: app.createdAt,
    posting: posting ? { ...posting, closed: posting.closed !== null } : null,
    match: match ?? null,
  };
}

/** The letter as a document: name and contact at the top, greeting, paragraphs, sign-off. */
async function letterDoc(tx: UserTx, app: App, company: string): Promise<ResumeDoc> {
  const [c] = await tx.select().from(profileContact);
  const name = c?.preferredName || c?.legalName || "Your name";
  const contact = [[c?.city, c?.region].filter(Boolean).join(", "), c?.emails[0], c?.phones[0]].filter((x): x is string => !!x);
  const date = new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  return {
    name,
    contact,
    headline: null,
    summary: null,
    sections: [{ kind: "lines", title: "", spaced: true, lines: [date, `Dear ${company} hiring team,`, ...(app.letter?.paragraphs ?? []), "Sincerely,", name] }],
  };
}

export async function registerApplications(app: FastifyInstance, opts: { db: DatabaseHandle; kits: KitMaker }) {
  const as = <T>(userId: string, fn: (tx: UserTx) => Promise<T>) => withUser(opts.db, userId, fn);
  // Each preparation makes a resume version and can call the AI twice: limit how often, and one at a time.
  const starts = createLimiter(20, HOUR);
  const busy = (tx: UserTx) => tx.select({ id: applications.id }).from(applications).where(eq(applications.status, "preparing")).then((r) => r.length > 0);
  const getApp = (tx: UserTx, id: string) =>
    UUID_RE.test(id) ? tx.select().from(applications).where(eq(applications.id, id)).then((r) => r[0] ?? null) : Promise.resolve(null);

  // Start (or reopen) the application for one job. Preparing runs in the background; poll the application.
  app.post("/api/applications", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    const parsed = startBody.safeParse(req.body);
    if (!parsed.success) return fail(reply, 400, "invalid", "Choose a job first.");
    const userId = req.user.id;
    const r = await as(userId, async (tx) => {
      const [posting] = await tx.select({ id: jobPostings.id }).from(jobPostings).where(eq(jobPostings.id, parsed.data.postingId));
      if (!posting) return null; // not found, or someone else's pasted job (row-level security hides it)
      const [existing] = await tx.select().from(applications).where(eq(applications.postingId, posting.id));
      if (existing && existing.status !== "failed") return { id: existing.id, start: false };
      if (await busy(tx)) return { busy: true as const };
      if (!starts.take(userId)) return { limited: true as const };
      if (existing) return { id: existing.id, start: true };
      const [row] = await tx.insert(applications).values({ userId, postingId: posting.id }).returning({ id: applications.id });
      return { id: row!.id, start: true };
    });
    if (!r) return fail(reply, 404, "not_found", "That job was not found.");
    if ("busy" in r) return fail(reply, 429, "busy", "Another application is being prepared. Wait for it to finish, then try again.");
    if ("limited" in r) return fail(reply, 429, "too_many", TOO_MANY);
    if (r.start) void opts.kits.prepare(userId, r.id);
    return reply.code(202).send({ id: r.id });
  });

  // Find the application for a job without starting one (opening a link must never start work by itself).
  app.get<{ Params: { postingId: string } }>("/api/applications/for-job/:postingId", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    if (!UUID_RE.test(req.params.postingId)) return fail(reply, 404, "not_found", "That job was not found.");
    const r = await as(req.user.id, async (tx) => {
      const [posting] = await tx.select({ id: jobPostings.id, title: jobPostings.title, company: jobPostings.company, location: jobPostings.location, payText: jobPostings.payText }).from(jobPostings).where(eq(jobPostings.id, req.params.postingId));
      if (!posting) return null;
      const [a] = await tx.select({ id: applications.id }).from(applications).where(eq(applications.postingId, posting.id));
      return { posting, applicationId: a?.id ?? null };
    });
    return r ?? fail(reply, 404, "not_found", "That job was not found.");
  });

  app.get("/api/applications", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    const rows = await as(req.user.id, (tx) =>
      tx
        .select({ id: applications.id, status: applications.status, appliedAt: applications.appliedAt, createdAt: applications.createdAt, title: jobPostings.title, company: jobPostings.company, postingId: jobPostings.id })
        .from(applications)
        .innerJoin(jobPostings, eq(jobPostings.id, applications.postingId))
        .orderBy(desc(applications.createdAt)),
    );
    return { applications: rows };
  });

  app.get<{ Params: { id: string } }>("/api/applications/:id", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    const r = await as(req.user.id, async (tx) => {
      const a = await getApp(tx, req.params.id);
      return a ? details(tx, a) : null;
    });
    return r ? { application: r } : fail(reply, 404, "not_found", "That application was not found.");
  });

  // Make the resume and letter again (only before applying).
  app.post<{ Params: { id: string } }>("/api/applications/:id/remake", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    const userId = req.user.id;
    const a = await as(userId, (tx) => getApp(tx, req.params.id));
    if (!a) return fail(reply, 404, "not_found", "That application was not found.");
    if (a.status === "applied") return fail(reply, 409, "applied", "You already applied, so this application is kept as it was sent.");
    if (a.status === "preparing") return { ok: true };
    if (await as(userId, busy)) return fail(reply, 429, "busy", "Another application is being prepared. Wait for it to finish, then try again.");
    if (!starts.take(userId)) return fail(reply, 429, "too_many", TOO_MANY);
    await as(userId, (tx) => tx.update(applications).set({ status: "preparing", updatedAt: new Date() }).where(eq(applications.id, a.id)));
    void opts.kits.prepare(userId, a.id);
    return { ok: true };
  });

  app.put<{ Params: { id: string } }>("/api/applications/:id/letter", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    const parsed = letterBody.safeParse(req.body);
    if (!parsed.success) return fail(reply, 400, "invalid", "The letter is empty or too long.");
    const r = await as(req.user.id, async (tx) => {
      const a = await getApp(tx, req.params.id);
      if (!a) return 404;
      if (a.status !== "ready") return 409;
      await tx
        .update(applications)
        .set({ letter: { paragraphs: parsed.data.paragraphs, source: a.letter?.source ?? "template", dropped: a.letter?.dropped ?? 0, editedByPerson: true }, updatedAt: new Date() })
        .where(eq(applications.id, a.id));
      return 200;
    });
    if (r === 404) return fail(reply, 404, "not_found", "That application was not found.");
    if (r === 409) return fail(reply, 409, "locked", "This letter can no longer be changed.");
    return { ok: true };
  });

  app.get<{ Params: { id: string }; Querystring: { format?: string } }>("/api/applications/:id/letter", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    const format = req.query.format === "pdf" ? "pdf" : req.query.format === "docx" ? "docx" : null;
    if (!format) return fail(reply, 400, "invalid", "Choose Word or PDF.");
    const r = await as(req.user.id, async (tx) => {
      const a = await getApp(tx, req.params.id);
      if (!a?.letter) return null;
      const [p] = await tx.select({ company: jobPostings.company }).from(jobPostings).where(eq(jobPostings.id, a.postingId));
      return letterDoc(tx, a, p?.company ?? "");
    });
    if (!r) return fail(reply, 404, "not_found", "That letter was not found.");
    const file = format === "pdf" ? resumePdf(r) : resumeDocx(r);
    const name = resumeFileName(r, format, "Cover letter");
    return reply
      .header("content-type", format === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
      .header("content-disposition", `attachment; filename="${name.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "")}"; filename*=UTF-8''${encodeURIComponent(name)}`)
      .header("cache-control", "private, no-store")
      .header("x-content-type-options", "nosniff")
      .send(file);
  });

  // The person says they submitted it on the employer's site. The resume they sent is frozen, so
  // there is always a record of exactly what went out.
  app.post<{ Params: { id: string } }>("/api/applications/:id/applied", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    const r = await as(req.user.id, async (tx) => {
      const a = await getApp(tx, req.params.id);
      if (!a) return 404;
      if (a.status === "applied") return 200;
      if (a.status !== "ready") return 409;
      if (a.resumeVersionId) {
        const [v] = await tx.select().from(resumeVersions).where(eq(resumeVersions.id, a.resumeVersionId));
        if (v && v.status === "draft") {
          await tx.update(resumeVersions).set({ status: "approved", approvedAt: new Date(), sha256: docSha(v.content as ResumeDoc), updatedAt: new Date() }).where(eq(resumeVersions.id, v.id));
        }
      }
      await tx.update(applications).set({ status: "applied", appliedAt: new Date(), updatedAt: new Date() }).where(eq(applications.id, a.id));
      return 200;
    });
    if (r === 404) return fail(reply, 404, "not_found", "That application was not found.");
    if (r === 409) return fail(reply, 409, "not_ready", "This application is not ready yet.");
    return { ok: true };
  });
}
