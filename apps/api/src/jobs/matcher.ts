import { schema, withUser, type DatabaseHandle, type UserTx } from "@eos/db";
import { gt, asc, and, eq, ne, inArray, isNull, notInArray, or, sql } from "drizzle-orm";
import { hasEnough, loadConfirmed, yearsOfExperience } from "../resume/build.ts";
import { checkEligibility, stateCode } from "./eligibility.ts";
import { matchJob, profileTerms, titleWeights, words, type MatchInput, type MatchResult, type Preferences } from "./match.ts";

const { jobBoards, jobFollows, jobMatches, jobPostings, workPreferences } = schema;

/** Most matches kept per person per search. The rest are not worth a person's time. */
export const MAX_MATCHES = 200;

export async function loadPreferences(tx: UserTx): Promise<Preferences & { saved: boolean }> {
  const [prefs] = await tx.select().from(workPreferences);
  const [contact] = await tx.select({ region: schema.profileContact.region, city: schema.profileContact.city }).from(schema.profileContact);
  if (prefs) {
    return {
      titles: prefs.titles,
      homeState: prefs.homeState ?? stateCode(contact?.region)?.toUpperCase() ?? null,
      homeCity: contact?.city,
      timeZone: prefs.timeZone,
      excludeIndustries: prefs.excludeIndustries,
      excludeKeywords: prefs.excludeKeywords,
      maxYearsRequired: prefs.maxYearsRequired,
      minHourly: prefs.minHourlyCents === null ? null : prefs.minHourlyCents / 100,
      maxAgeDays: prefs.maxAgeDays,
      location: prefs.location,
      remoteOk: prefs.arrangements.length === 0 || prefs.arrangements.includes("remote"),
      relocate: prefs.openToRelocation === true,
      saved: true,
    };
  }
  // Nothing saved yet: start from the profile, and include remote work.
  const profile = await loadConfirmed(tx);
  const where = [profile.contact.city, profile.contact.region].filter(Boolean).join(", ");
  return { homeState: stateCode(contact?.region)?.toUpperCase(), homeCity: contact?.city, maxAgeDays: 21, titles: profile.jobs.slice(0, 1).map((j) => j.title), location: where || null, remoteOk: true, relocate: false, saved: false };
}

/** Postings a person can see: open jobs from starter boards and boards they follow, plus jobs they pasted. */
function visible(tx: UserTx, userId: string) {
  const boards = tx
    .select({ id: jobBoards.id })
    .from(jobBoards)
    .where(or(eq(jobBoards.starter, true), inArray(jobBoards.id, tx.select({ id: jobFollows.boardId }).from(jobFollows))));
  return and(isNull(jobPostings.closedAt), or(inArray(jobPostings.boardId, boards), eq(jobPostings.ownerId, userId)));
}

function visiblePostings(tx: UserTx, userId: string, after?: string) {
  return tx
    .select({
      id: jobPostings.id,
      title: jobPostings.title,
      company: jobPostings.company,
      location: jobPostings.location,
      remote: jobPostings.remote,
      description: jobPostings.description,
      postedAt: jobPostings.postedAt,
      payText: jobPostings.payText,
    })
    .from(jobPostings)
    .where(and(after ? gt(jobPostings.id, after) : undefined, visible(tx, userId)))
    .orderBy(asc(jobPostings.id)).limit(200);
}

export function createJobMatcher(opts: { db: DatabaseHandle }) {
  /** Score every visible open job for one person and keep the best. Saved and hidden choices are kept. */
  async function run(userId: string): Promise<{ ok: true; qualified: number; close: number; stretch: number; scanned: number } | { ok: false; message: string }> {
    return withUser(opts.db, userId, async (tx) => {
      const profile = await loadConfirmed(tx);
      if (!hasEnough(profile)) return { ok: false as const, message: "Confirm at least one job or school on My profile first, so we know what to look for." };
      const prefs = await loadPreferences(tx);
      const terms = profileTerms(profile, prefs, yearsOfExperience(profile));
      // Read long descriptions in batches. The title weights need only the titles.
      const titles = await tx.select({ title: jobPostings.title }).from(jobPostings)
        .where(visible(tx, userId));
      const weight = titleWeights(titles.map(p => p.title));
      const history = await tx.select({ id: jobMatches.postingId, status: jobMatches.status }).from(jobMatches)
        .where(ne(jobMatches.status, "new"));
      const statuses = new Map(history.map(row => [row.id, row.status]));
      const results: { postingId: string; m: MatchResult }[] = [];
      const retained: typeof results = [];
      const now = new Date();
      let scanned = 0;
      let after: string | undefined;
      while (true) {
        const posts = await visiblePostings(tx, userId, after);
        scanned += posts.length;
        for (const p of posts) {
          const status = statuses.get(p.id);
          if (status === "hidden") continue;
          const m = evaluate(p, terms, prefs, weight, Boolean(status), now.getTime());
          if (!m) continue;
          if (m.filtered || status) retained.push({ postingId: p.id, m });
          else results.push({ postingId: p.id, m });
        }
        if (posts.length < 200) break;
        after = posts.at(-1)!.id;
      }
      results.sort((a, b) => b.m.score - a.m.score);
      const keep = [...results.slice(0, MAX_MATCHES), ...retained];
      for (let i = 0; i < keep.length; i += 200) {
        await tx
          .insert(jobMatches)
          .values(keep.slice(i, i + 200).map((r) => ({ userId, postingId: r.postingId, ...r.m, checkedBy: "code" as const, computedAt: now })))
          .onConflictDoUpdate({
            target: [jobMatches.userId, jobMatches.postingId],
            set: {
              filtered: sql`excluded.filtered`,
              hourlyPay: sql`excluded.hourly_pay`,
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
      const count = (t: string) => keep.filter((r) => !r.m.filtered && r.m.tier === t).length;
      return { ok: true as const, qualified: count("qualified"), close: count("close"), stretch: count("stretch"), scanned };
    });
  }

  /**
   * Score one job the person brought themselves (pasted or linked). They asked
   * about this job, so retain the save even if it belongs in the filtered view.
   */
  async function one(userId: string, postingId: string): Promise<boolean> {
    return withUser(opts.db, userId, async (tx) => {
      const [p] = await tx
        .select({ id: jobPostings.id, title: jobPostings.title, company: jobPostings.company, location: jobPostings.location, remote: jobPostings.remote, payText: jobPostings.payText, postedAt: jobPostings.postedAt, description: jobPostings.description })
        .from(jobPostings)
        .where(eq(jobPostings.id, postingId));
      if (!p) return false;
      const profile = await loadConfirmed(tx);
      const prefs = await loadPreferences(tx);
      const terms = profileTerms(profile, { ...prefs, remoteOk: true, relocate: true }, yearsOfExperience(profile));
      const m = evaluate(p, terms, prefs, undefined, true, Date.now())!;
      await tx
        .insert(jobMatches)
        .values({ userId, postingId, ...m, status: "saved", checkedBy: "code" })
        .onConflictDoUpdate({ target: [jobMatches.userId, jobMatches.postingId], set: { ...m, status: "saved", computedAt: new Date() } });
      return m.filtered;
    });
  }

  return { run, one };
}

export type JobMatcher = ReturnType<typeof createJobMatcher>;

function evaluate(p: MatchInput, terms: ReturnType<typeof profileTerms>, prefs: Preferences,
  weight: ReturnType<typeof titleWeights> | undefined, saved: boolean, now: number): MatchResult | null {
  const check = checkEligibility(p, prefs, now);
  const match = matchJob(p, terms, prefs, weight, check);
  if (match || (!check.drop && !saved)) return match;
  // Keep the evidence out of normal tiers. No score is calculated for a hard exclusion.
  return {
    filtered: check.drop, hourlyPay: check.hourlyPay, tier: "stretch", score: 0, reasons: check.reasons,
    gaps: check.drop ? check.gaps : [...check.gaps, { kind: "other", text: words(p.description).length
      ? "Little of what they ask for shows up in your profile yet" : "The post has no details to compare with" }],
  };
}
