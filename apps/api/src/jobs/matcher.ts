import { schema, withUser, type DatabaseHandle, type UserTx } from "@eos/db";
import { and, eq, inArray, isNull, notInArray, or, sql } from "drizzle-orm";
import { hasEnough, loadConfirmed, yearsOfExperience } from "../resume/build.ts";
import { matchJob, profileTerms, titleWeights, words, type MatchResult, type Preferences } from "./match.ts";

const { jobBoards, jobFollows, jobMatches, jobPostings, workPreferences } = schema;

/** Most matches kept per person per search. The rest are not worth a person's time. */
export const MAX_MATCHES = 200;

export async function loadPreferences(tx: UserTx): Promise<Preferences & { saved: boolean }> {
  const [prefs] = await tx.select().from(workPreferences);
  if (prefs) {
    return {
      titles: prefs.titles,
      location: prefs.location,
      remoteOk: prefs.arrangements.length === 0 || prefs.arrangements.includes("remote"),
      relocate: prefs.openToRelocation === true,
      saved: true,
    };
  }
  // Nothing saved yet: start from the profile, and include remote work.
  const profile = await loadConfirmed(tx);
  const where = [profile.contact.city, profile.contact.region].filter(Boolean).join(", ");
  return { titles: profile.jobs.slice(0, 1).map((j) => j.title), location: where || null, remoteOk: true, relocate: false, saved: false };
}

/** Postings a person can see: open jobs from starter boards and boards they follow, plus jobs they pasted. */
function visiblePostings(tx: UserTx, userId: string) {
  const boards = tx
    .select({ id: jobBoards.id })
    .from(jobBoards)
    .where(or(eq(jobBoards.starter, true), inArray(jobBoards.id, tx.select({ id: jobFollows.boardId }).from(jobFollows))));
  return tx
    .select({
      id: jobPostings.id,
      title: jobPostings.title,
      company: jobPostings.company,
      location: jobPostings.location,
      remote: jobPostings.remote,
      // Only the start of each description: enough to find what they ask for, and it keeps memory bounded.
      description: sql<string>`left(${jobPostings.description}, 8000)`,
    })
    .from(jobPostings)
    .where(and(isNull(jobPostings.closedAt), or(inArray(jobPostings.boardId, boards), eq(jobPostings.ownerId, userId))));
}

export function createJobMatcher(opts: { db: DatabaseHandle }) {
  /** Score every visible open job for one person and keep the best. Saved and hidden choices are kept. */
  async function run(userId: string): Promise<{ ok: true; qualified: number; close: number; stretch: number; scanned: number } | { ok: false; message: string }> {
    return withUser(opts.db, userId, async (tx) => {
      const profile = await loadConfirmed(tx);
      if (!hasEnough(profile)) return { ok: false as const, message: "Confirm at least one job or school on My profile first, so we know what to look for." };
      const prefs = await loadPreferences(tx);
      const terms = profileTerms(profile, prefs, yearsOfExperience(profile));
      const posts = await visiblePostings(tx, userId);
      const weight = titleWeights(posts.map((p) => p.title));
      const results: { postingId: string; m: MatchResult }[] = [];
      for (const p of posts) {
        const m = matchJob(p, terms, prefs, weight);
        if (m) results.push({ postingId: p.id, m });
      }
      results.sort((a, b) => b.m.score - a.m.score);
      const keep = results.slice(0, MAX_MATCHES);
      const now = new Date();
      for (let i = 0; i < keep.length; i += 200) {
        await tx
          .insert(jobMatches)
          .values(keep.slice(i, i + 200).map((r) => ({ userId, postingId: r.postingId, ...r.m, checkedBy: "code" as const, computedAt: now })))
          .onConflictDoUpdate({
            target: [jobMatches.userId, jobMatches.postingId],
            set: {
              tier: sql`excluded.tier`,
              score: sql`excluded.score`,
              reasons: sql`excluded.reasons`,
              gaps: sql`excluded.gaps`,
              checkedBy: sql`excluded.checked_by`,
              computedAt: now,
            },
          });
      }
      // Old suggestions that no longer fit go away; anything the person saved or is applying to stays.
      const kept = keep.map((r) => r.postingId);
      await tx
        .delete(jobMatches)
        .where(and(eq(jobMatches.status, "new"), kept.length ? notInArray(jobMatches.postingId, kept) : sql`true`));
      const count = (t: string) => keep.filter((r) => r.m.tier === t).length;
      return { ok: true as const, qualified: count("qualified"), close: count("close"), stretch: count("stretch"), scanned: posts.length };
    });
  }

  /**
   * Score one job the person brought themselves (pasted or linked). They asked
   * about this job, so it is always shown, with an honest note when the fit is weak.
   */
  async function one(userId: string, postingId: string): Promise<void> {
    await withUser(opts.db, userId, async (tx) => {
      const [p] = await tx
        .select({ id: jobPostings.id, title: jobPostings.title, company: jobPostings.company, location: jobPostings.location, remote: jobPostings.remote, description: jobPostings.description })
        .from(jobPostings)
        .where(eq(jobPostings.id, postingId));
      if (!p) return;
      const profile = await loadConfirmed(tx);
      const prefs = await loadPreferences(tx);
      const terms = profileTerms(profile, { ...prefs, remoteOk: true, relocate: true }, yearsOfExperience(profile));
      const m: MatchResult = matchJob(p, terms, { ...prefs, remoteOk: true, relocate: true }) ?? {
        tier: "stretch",
        score: 0,
        reasons: [],
        gaps: [{ kind: "other", text: words(p.description).length ? "Little of what they ask for shows up in your profile yet" : "The post has no details to compare with" }],
      };
      await tx
        .insert(jobMatches)
        .values({ userId, postingId, ...m, status: "saved", checkedBy: "code" })
        .onConflictDoUpdate({ target: [jobMatches.userId, jobMatches.postingId], set: { tier: m.tier, score: m.score, reasons: m.reasons, gaps: m.gaps, status: "saved", computedAt: new Date() } });
    });
  }

  return { run, one };
}

export type JobMatcher = ReturnType<typeof createJobMatcher>;
