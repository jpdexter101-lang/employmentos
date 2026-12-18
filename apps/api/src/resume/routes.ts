import { schema, withUser, type DatabaseHandle, type UserTx } from "@eos/db";
import { resumeDocx, resumeFileName, resumePdf, type ResumeDoc } from "@eos/documents";
import { desc, eq, inArray, and } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { docSha, type ResumeLine } from "./build.ts";
import type { ResumeMaker } from "./maker.ts";

const { certifications, educationRecords, employmentRecords, profileContact, profileFacts, projects, resumeVersions, skills } = schema;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (reply: FastifyReply, status: number, code: string, message: string) => reply.code(status).send({ error: code, message });

const startBody = z.object({ target: z.string().trim().max(200).nullable().optional() }).strict();
const editBody = z
  .object({
    headline: z.string().trim().max(200).optional(),
    summary: z.string().trim().max(800).optional(),
  })
  .strict();
const lineBody = z.union([
  z.object({ text: z.string().trim().min(1).max(500) }).strict(),
  z.object({ revert: z.literal(true) }).strict(),
]);

type Version = typeof resumeVersions.$inferSelect;
const view = (v: Version) => ({
  id: v.id,
  kind: v.kind,
  jobId: v.jobId,
  status: v.status,
  message: v.message,
  target: v.target,
  doc: v.content as ResumeDoc | null,
  lines: v.changes as (ResumeLine & { edited?: boolean })[],
  questions: v.questions,
  droppedCount: v.droppedCount,
  aiSource: v.aiSource,
  approvedAt: v.approvedAt,
  createdAt: v.createdAt,
});

export async function registerResumes(app: FastifyInstance, opts: { db: DatabaseHandle; maker: ResumeMaker }) {
  const as = <T>(userId: string, fn: (tx: UserTx) => Promise<T>) => withUser(opts.db, userId, fn);
  const getVersion = (tx: UserTx, id: string) =>
    UUID_RE.test(id) ? tx.select().from(resumeVersions).where(eq(resumeVersions.id, id)).then((r) => r[0] ?? null) : Promise.resolve(null);

  // "Looks right": confirm every suggestion still waiting, in one go. Contact details read from
  // the file are used only when the person has not saved any of their own.
  app.post("/api/profile/confirm-all", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    const now = new Date();
    const n = await as(req.user.id, async (tx) => {
      let total = 0;
      const [contact] = await tx.select().from(profileContact);
      const s = contact?.suggested;
      if (contact && s && !contact.legalName && contact.emails.length === 0 && contact.phones.length === 0) {
        await tx
          .update(profileContact)
          .set({
            legalName: s.fullName,
            emails: s.email ? [s.email] : [],
            phones: s.phone ? [s.phone] : [],
            city: s.city,
            region: s.region,
            country: s.country,
            suggested: null,
            updatedAt: now,
          });
        total += 1;
      }
      for (const t of [employmentRecords, educationRecords, skills, certifications, projects]) {
        total += (await tx.update(t).set({ reviewStatus: "user_confirmed", updatedAt: now } as never).where(eq(t.reviewStatus, "suggested")).returning({ id: t.id })).length;
      }
      total += (
        await tx
          .update(profileFacts)
          .set({ status: "user_confirmed", updatedAt: now })
          .where(inArray(profileFacts.status, ["suggested"]))
          .returning({ id: profileFacts.id })
      ).length;
      return total;
    });
    return { confirmed: n };
  });

  app.get("/api/resumes", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    const rows = await as(req.user.id, (tx) => tx.select().from(resumeVersions).orderBy(desc(resumeVersions.createdAt)).limit(50));
    return { resumes: rows.map((v) => ({ id: v.id, kind: v.kind, jobId: v.jobId, status: v.status, message: v.message, target: v.target, approvedAt: v.approvedAt, createdAt: v.createdAt })) };
  });

  // Make a new base resume (the makeover). It is made in the background; poll the version.
  app.post("/api/resumes", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    const parsed = startBody.safeParse(req.body ?? {});
    if (!parsed.success) return fail(reply, 400, "invalid", "The target role is too long.");
    const userId = req.user.id;
    const row = await as(userId, async (tx) => {
      const busy = await tx.select({ id: resumeVersions.id }).from(resumeVersions).where(eq(resumeVersions.status, "making"));
      if (busy.length) return busy[0]!;
      const [r] = await tx
        .insert(resumeVersions)
        .values({ userId, kind: "base", target: parsed.data.target || null })
        .returning({ id: resumeVersions.id });
      return r!;
    });
    void opts.maker.make({ userId, versionId: row.id });
    return reply.code(202).send({ id: row.id });
  });

  app.get<{ Params: { id: string } }>("/api/resumes/:id", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    const v = await as(req.user.id, (tx) => getVersion(tx, req.params.id));
    return v ? { resume: view(v) } : fail(reply, 404, "not_found", "That resume was not found.");
  });

  /** Change a draft. Approved versions are frozen (the database refuses too). */
  async function editDraft(userId: string, id: string, change: (v: Version) => Partial<Version> | string) {
    return as(userId, async (tx) => {
      const v = await getVersion(tx, id);
      if (!v) return { status: 404, message: "That resume was not found." };
      if (v.status !== "draft") return { status: 409, message: v.status === "approved" ? "This version is approved and cannot be changed. Make a new one instead." : "This resume is not ready to edit." };
      const result = change(v);
      if (typeof result === "string") return { status: 400, message: result };
      await tx.update(resumeVersions).set({ ...result, updatedAt: new Date() }).where(eq(resumeVersions.id, v.id));
      return { status: 200, message: "ok" };
    });
  }

  app.patch<{ Params: { id: string } }>("/api/resumes/:id", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    const parsed = editBody.safeParse(req.body);
    if (!parsed.success) return fail(reply, 400, "invalid", "That is too long.");
    const r = await editDraft(req.user.id, req.params.id, (v) => {
      const doc = structuredClone(v.content as ResumeDoc);
      if (parsed.data.headline !== undefined) doc.headline = parsed.data.headline || null;
      if (parsed.data.summary !== undefined) doc.summary = parsed.data.summary || null;
      return { content: doc };
    });
    return r.status === 200 ? { ok: true } : fail(reply, r.status, "refused", r.message);
  });

  // Edit one bullet in your own words, or go back to your original wording.
  app.patch<{ Params: { id: string; n: string } }>("/api/resumes/:id/lines/:n", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    const parsed = lineBody.safeParse(req.body);
    if (!parsed.success) return fail(reply, 400, "invalid", "Write the line, or choose to keep your original.");
    const n = Number(req.params.n);
    const r = await editDraft(req.user.id, req.params.id, (v) => {
      const lines = structuredClone(v.changes as (ResumeLine & { edited?: boolean })[]);
      const line = Number.isInteger(n) ? lines[n] : undefined;
      if (!line) return "That line was not found.";
      const doc = structuredClone(v.content as ResumeDoc);
      const section = doc.sections[line.section];
      if (!section || section.kind !== "entries") return "That line was not found.";
      const entry = section.entries[line.entry];
      if (!entry || entry.bullets[line.bullet] === undefined) return "That line was not found.";
      const text = "revert" in parsed.data ? line.original : parsed.data.text;
      entry.bullets[line.bullet] = text;
      line.text = text;
      line.rewritten = text !== line.original;
      line.edited = !("revert" in parsed.data);
      return { content: doc, changes: lines };
    });
    return r.status === 200 ? { ok: true } : fail(reply, r.status, "refused", r.message);
  });

  // Approve: the version is frozen for good, with a fingerprint of exactly what was approved.
  app.post<{ Params: { id: string } }>("/api/resumes/:id/approve", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    const r = await editDraft(req.user.id, req.params.id, (v) => ({
      status: "approved" as const,
      approvedAt: new Date(),
      sha256: docSha(v.content as ResumeDoc),
    }));
    return r.status === 200 ? { ok: true } : fail(reply, r.status, "refused", r.message);
  });

  app.delete<{ Params: { id: string } }>("/api/resumes/:id", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    const r = await as(req.user.id, async (tx) => {
      const v = await getVersion(tx, req.params.id);
      if (!v) return 404;
      if (v.status === "approved") return 409;
      await tx.delete(resumeVersions).where(and(eq(resumeVersions.id, v.id)));
      return 200;
    });
    if (r === 404) return fail(reply, 404, "not_found", "That resume was not found.");
    if (r === 409) return fail(reply, 409, "refused", "Approved versions are kept as a record and cannot be deleted.");
    return { ok: true };
  });

  app.get<{ Params: { id: string }; Querystring: { format?: string } }>("/api/resumes/:id/download", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    const format = req.query.format === "pdf" ? "pdf" : req.query.format === "docx" ? "docx" : null;
    if (!format) return fail(reply, 400, "invalid", "Choose Word or PDF.");
    const v = await as(req.user.id, (tx) => getVersion(tx, req.params.id));
    if (!v || !v.content) return fail(reply, 404, "not_found", "That resume was not found.");
    const doc = v.content as ResumeDoc;
    const file = format === "pdf" ? resumePdf(doc) : resumeDocx(doc);
    const name = resumeFileName(doc, format, v.status === "approved" ? "Resume" : "Resume draft");
    return reply
      .header("content-type", format === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
      .header("content-disposition", `attachment; filename="${name.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "")}"; filename*=UTF-8''${encodeURIComponent(name)}`)
      .header("cache-control", "private, no-store")
      .header("x-content-type-options", "nosniff")
      .send(file);
  });
}
