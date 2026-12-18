import { stateCode, timeZone } from "./eligibility.ts";
import industries from "./industries.json" with { type: "json" };
import { schema, withUser, type DatabaseHandle, type UserTx } from "@eos/db";
import { and, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { createLimiter, HOUR, TOO_MANY } from "../limits.ts";
import type { JobFeeds } from "./feeds.ts";
import { loadPreferences, type JobMatcher } from "./matcher.ts";
import { boardFromUrl, MAX_DESCRIPTION } from "./sources.ts";

const { jobBoards, jobFollows, jobMatches, jobPostings, workPreferences } = schema;
/** Most employers one person can follow. Each one is fetched for everyone every few hours. */
export const MAX_FOLLOWS = 50;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (reply: FastifyReply, status: number, code: string, message: string) => reply.code(status).send({ error: code, message });

const prefsBody = z
  .object({
    titles: z.array(z.string().trim().min(1).max(100)).max(10),
    location: z.string().trim().max(200).nullable(),
    remoteOk: z.boolean(),
    relocate: z.boolean(),
    homeState: z.string().trim().refine(s => Boolean(stateCode(s))).nullable().optional(),
    timeZone: z.string().trim().refine(s => Boolean(timeZone(s))).nullable().optional(),
    excludeIndustries: z.array(z.string().refine(s => Object.hasOwn(industries, s))).max(5).optional(),
    excludeKeywords: z.array(z.string().trim().min(1).max(100)).max(50).optional(),
    maxYearsRequired: z.number().int().min(0).max(99).nullable().optional(),
    minHourly: z.number().min(0).max(1000000).nullable().optional(),
    maxAgeDays: z.number().int().min(1).max(3650).optional(),
  })
  .strict();
const urlBody = z.object({ url: z.string().trim().min(8).max(2000) }).strict();
const pasteBody = z.union([
  z.object({ url: z.string().trim().min(8).max(2000) }).strict(),
  z
    .object({
      title: z.string().trim().min(2).max(300),
      company: z.string().trim().min(1).max(200),
      location: z.string().trim().max(300).nullable().optional(),
      text: z.string().trim().min(40).max(MAX_DESCRIPTION),
      url: z.string().trim().max(2000).nullable().optional(),
    })
    .strict(),
]);
const statusBody = z.object({ status: z.enum(["new", "saved", "hidden"]) }).strict();

const httpsOrNull = (s: string | null | undefined) => {
  if (!s) return null;
  try {
    return new URL(s).protocol === "https:" ? s : null;
  } catch {
    return null;
  }
};

/** Boards a person searches: the starter directory and the ones they added. */
const myBoards = (tx: UserTx) =>
  tx
    .select({ id: jobBoards.id, name: jobBoards.name, category: jobBoards.category, starter: jobBoards.starter, jobCount: jobBoards.jobCount, lastFetchedAt: jobBoards.lastFetchedAt, lastStatus: jobBoards.lastStatus })
    .from(jobBoards)
    .where(or(eq(jobBoards.starter, true), inArray(jobBoards.id, tx.select({ id: jobFollows.boardId }).from(jobFollows))))
    .orderBy(jobBoards.name);

export async function registerJobs(app: FastifyInstance, opts: { db: DatabaseHandle; feeds: JobFeeds; matcher: JobMatcher }) {
  const as = <T>(userId: string, fn: (tx: UserTx) => Promise<T>) => withUser(opts.db, userId, fn);
  const searches = createLimiter(30, HOUR);
  const pastes = createLimiter(30, HOUR);
  const follows = createLimiter(20, HOUR);

  app.get("/api/jobs/overview", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    return as(req.user.id, async (tx) => {
      const boards = await myBoards(tx);
      const counts = await tx
        .select({ tier: jobMatches.tier, n: sql<number>`count(*)::int` })
        .from(jobMatches)
        .where(and(ne(jobMatches.status, "hidden"), eq(jobMatches.filtered, false)))
        .groupBy(jobMatches.tier);
      const [hidden] = await tx.select({ n: sql<number>`count(*)::int` }).from(jobMatches)
        .where(and(eq(jobMatches.filtered, true), ne(jobMatches.status, "hidden")));
      const fetched = boards.map((b) => b.lastFetchedAt).filter((d): d is Date => !!d);
      return {
        filteredCount: hidden?.n ?? 0,
        employers: boards.length,
        openJobs: boards.reduce((s, b) => s + b.jobCount, 0),
        lastChecked: fetched.length ? new Date(Math.min(...fetched.map((d) => d.getTime()))) : null,
        checking: opts.feeds.isRunning(),
        counts: Object.fromEntries(counts.map((c) => [c.tier, c.n])),
        preferences: await loadPreferences(tx),
      };
    });
  });

  app.put("/api/jobs/preferences", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    const parsed = prefsBody.safeParse(req.body);
    if (!parsed.success) return fail(reply, 400, "invalid", "Check your search filters. Use a US state and up to 50 keywords.");
    const p = parsed.data;
    const values = {
      titles: [...new Set(p.titles)],
      location: p.location || null,
      arrangements: p.remoteOk ? ["remote", "hybrid", "onsite"] : ["hybrid", "onsite"],
      openToRelocation: p.relocate,
      homeState: p.homeState ? stateCode(p.homeState)?.toUpperCase() : p.homeState,
      timeZone: p.timeZone ? timeZone(p.timeZone) : p.timeZone,
      excludeIndustries: p.excludeIndustries,
      excludeKeywords: p.excludeKeywords,
      maxYearsRequired: p.maxYearsRequired,
      minHourlyCents: p.minHourly == null ? p.minHourly : Math.round(p.minHourly * 100),
      maxAgeDays: p.maxAgeDays,
      updatedAt: new Date(),
    };
    const userId = req.user.id;
    await as(userId, (tx) => tx.insert(workPreferences).values({ userId, ...values }).onConflictDoUpdate({ target: workPreferences.userId, set: values }));
    return { ok: true };
  });

  // Find jobs: bring the job lists up to date if they are old, then score them all for this person.
  app.post("/api/jobs/search", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    if (!searches.take(req.user.id)) return fail(reply, 429, "too_many", TOO_MANY);
    const neverFetched = await opts.db.system.select({ id: jobBoards.id }).from(jobBoards).where(and(eq(jobBoards.starter, true), isNull(jobBoards.lastFetchedAt))).limit(1);
    if (neverFetched.length) {
      // First run on this server: the lists are still being collected. Say so rather than show an empty result.
      void opts.feeds.refreshStale();
      return { ok: true, checking: true, message: "We are collecting today's job lists for the first time. This takes a minute or two. We will search as soon as it is done." };
    }
    void opts.feeds.refreshStale(); // older than 12 hours: refreshed in the background for next time
    const r = await opts.matcher.run(req.user.id);
    if (!r.ok) return fail(reply, 409, "no_profile", r.message);
    return { checking: false, ...r };
  });

  app.get<{ Querystring: { tier?: string; saved?: string; filtered?: string; offset?: string } }>("/api/jobs", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    const tier = ["qualified", "close", "stretch"].includes(req.query.tier ?? "") ? (req.query.tier as "qualified" | "close" | "stretch") : null;
    const rows = await as(req.user.id, (tx) =>
      tx
        .select({
          id: jobMatches.id,
          postingId: jobPostings.id,
          filtered: jobMatches.filtered,
          hourlyPay: jobMatches.hourlyPay,
          tier: jobMatches.tier,
          score: jobMatches.score,
          reasons: jobMatches.reasons,
          gaps: jobMatches.gaps,
          status: jobMatches.status,
          title: jobPostings.title,
          company: jobPostings.company,
          location: jobPostings.location,
          remote: jobPostings.remote,
          payText: jobPostings.payText,
          url: jobPostings.url,
          postedAt: jobPostings.postedAt,
          pasted: sql<boolean>`${jobPostings.ownerId} IS NOT NULL`,
          closed: sql<boolean>`${jobPostings.closedAt} IS NOT NULL`,
        })
        .from(jobMatches)
        .innerJoin(jobPostings, eq(jobPostings.id, jobMatches.postingId))
        .where(
          and(
            eq(jobMatches.filtered, req.query.filtered === "1"),
            req.query.saved === "1" ? inArray(jobMatches.status, ["saved", "preparing"]) : ne(jobMatches.status, "hidden"),
            tier ? eq(jobMatches.tier, tier) : sql`true`,
          ),
        )
        .orderBy(desc(jobMatches.score), jobMatches.id)
        .limit(100).offset(Math.min(1000000, Math.max(0, parseInt(req.query.offset ?? "0", 10) || 0))),
    );
    return { jobs: rows };
  });

  app.get<{ Params: { id: string } }>("/api/jobs/postings/:id", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    if (!UUID_RE.test(req.params.id)) return fail(reply, 404, "not_found", "That job was not found.");
    const r = await as(req.user.id, async (tx) => {
      const [p] = await tx.select().from(jobPostings).where(eq(jobPostings.id, req.params.id));
      if (!p) return null;
      const [m] = await tx.select().from(jobMatches).where(eq(jobMatches.postingId, p.id));
      return { posting: { ...p, ownerId: undefined, pasted: p.ownerId !== null }, match: m ?? null };
    });
    return r ?? fail(reply, 404, "not_found", "That job was not found.");
  });

  app.post<{ Params: { id: string } }>("/api/jobs/matches/:id/status", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    const parsed = statusBody.safeParse(req.body);
    if (!parsed.success || !UUID_RE.test(req.params.id)) return fail(reply, 400, "invalid", "Choose save or hide.");
    const rows = await as(req.user.id, (tx) =>
      tx.update(jobMatches).set({ status: parsed.data.status }).where(eq(jobMatches.id, req.params.id)).returning({ id: jobMatches.id }),
    );
    return rows.length ? { ok: true } : fail(reply, 404, "not_found", "That job was not found.");
  });

  app.get("/api/jobs/employers", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    return { employers: await as(req.user.id, myBoards) };
  });

  // Follow another employer by pasting its careers link. Only Greenhouse, Lever and Ashby boards can be read.
  app.post("/api/jobs/employers", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    const parsed = urlBody.safeParse(req.body);
    if (!parsed.success) return fail(reply, 400, "invalid", "Paste the employer's careers link.");
    const board = boardFromUrl(parsed.data.url);
    if (!follows.take(req.user.id)) return fail(reply, 429, "too_many", TOO_MANY);
    if ((await as(req.user.id, (tx) => tx.select({ id: jobFollows.boardId }).from(jobFollows))).length >= MAX_FOLLOWS) {
      return fail(reply, 409, "too_many_follows", `You follow ${MAX_FOLLOWS} employers, the most for now. Paste single jobs instead.`);
    }
    if (!board) {
      return fail(reply, 422, "unsupported", "We can follow employers whose jobs are on Greenhouse, Lever or Ashby (links with greenhouse.io, lever.co or ashbyhq.com). For other sites, paste a job's text instead.");
    }
    const added = await opts.feeds.addBoard(board.ats, board.token);
    if (!added.ok) return fail(reply, 422, "unreadable", added.message);
    const userId = req.user.id;
    await as(userId, (tx) => tx.insert(jobFollows).values({ userId, boardId: added.boardId }).onConflictDoNothing());
    return { ok: true, name: added.name };
  });

  // Bring your own job: a Greenhouse, Lever or Ashby job link, or any job's text.
  app.post("/api/jobs/paste", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    const parsed = pasteBody.safeParse(req.body);
    if (!parsed.success) return fail(reply, 400, "invalid", "Paste a job link, or the job title, employer and the full job text.");
    const userId = req.user.id;
    if (!pastes.take(userId)) return fail(reply, 429, "too_many", TOO_MANY);
    let postingId: string;
    if ("text" in parsed.data) {
      const d = parsed.data;
      const [row] = await as(userId, (tx) =>
        tx
          .insert(jobPostings)
          .values({
            ownerId: userId,
            title: d.title,
            company: d.company,
            location: d.location || null,
            remote: /\bremote\b/i.test(`${d.location ?? ""}`),
            url: httpsOrNull(d.url),
            applyUrl: httpsOrNull(d.url),
            description: d.text.replace(/\r\n?/g, "\n"),
          })
          .returning({ id: jobPostings.id }),
      );
      postingId = row!.id;
    } else {
      const board = boardFromUrl(parsed.data.url);
      if (!board || !board.jobId) {
        return fail(reply, 422, "unsupported", "We can read job links from Greenhouse, Lever and Ashby. For any other site, paste the job title, employer and text instead.");
      }
      const followed = await as(userId, (tx) => tx.select({ id: jobFollows.boardId }).from(jobFollows));
      if (followed.length >= MAX_FOLLOWS) return fail(reply, 409, "too_many_follows", "You follow the most employers allowed for now. Paste the job text instead.");
      const added = await opts.feeds.addBoard(board.ats, board.token);
      if (!added.ok) return fail(reply, 422, "unreadable", added.message);
      await as(userId, (tx) => tx.insert(jobFollows).values({ userId, boardId: added.boardId }).onConflictDoNothing());
      const [p] = await opts.db.system
        .select({ id: jobPostings.id })
        .from(jobPostings)
        .where(and(eq(jobPostings.boardId, added.boardId), eq(jobPostings.externalId, board.jobId)));
      if (!p) return fail(reply, 404, "not_found", "That job is not listed any more. It may have closed. You can paste its text instead.");
      postingId = p.id;
    }
    const filtered = await opts.matcher.one(userId, postingId);
    return reply.code(201).send({ postingId, filtered });
  });

  // Remove a job you pasted (public jobs can only be hidden).
  app.delete<{ Params: { id: string } }>("/api/jobs/postings/:id", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    if (!UUID_RE.test(req.params.id)) return fail(reply, 404, "not_found", "That job was not found.");
    try {
      const rows = await as(req.user.id, (tx) => tx.delete(jobPostings).where(eq(jobPostings.id, req.params.id)).returning({ id: jobPostings.id }));
      return rows.length ? { ok: true } : fail(reply, 404, "not_found", "That job was not found, or it is a public job (you can hide it instead).");
    } catch {
      return fail(reply, 409, "in_use", "This job has resumes made for it, so it is kept as a record.");
    }
  });
}
