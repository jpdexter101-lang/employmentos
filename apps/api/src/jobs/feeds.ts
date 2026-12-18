import { schema, type DatabaseHandle } from "@eos/db";
import { and, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { feedUrl, parseFeed, type Ats } from "./sources.ts";
import { STARTER_BOARDS } from "./starter.ts";

const { jobBoards, jobFollows, jobPostings } = schema;

export type FetchJson = (url: string) => Promise<unknown>;

const MAX_FEED_BYTES = 15 * 1024 * 1024;
/** Most jobs kept from one board. The largest real board checked had about 1,500. */
export const MAX_POSTINGS_PER_BOARD = 3000;

/**
 * Fetch JSON from one of the three job-board APIs. No redirects (so a feed
 * cannot send us somewhere else), a time limit, and a size limit. The request
 * carries a generic name only, nothing about the person.
 */
export function httpFetchJson(opts: { timeoutMs?: number } = {}): FetchJson {
  return async (url) => {
    const host = new URL(url).hostname;
    if (!["boards-api.greenhouse.io", "api.lever.co", "api.ashbyhq.com"].includes(host)) throw new Error("not a job-board API");
    const res = await fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000),
      headers: { accept: "application/json", "user-agent": "EmploymentOS/0.1 (job discovery)" },
    });
    if (!res.ok) throw new FeedError(res.status === 404 ? "not_found" : "http", `The job board answered ${res.status}.`);
    const reader = res.body?.getReader();
    if (!reader) throw new FeedError("http", "The job board sent nothing.");
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_FEED_BYTES) {
        await reader.cancel();
        throw new FeedError("too_large", "The job board sent too much data.");
      }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  };
}

export class FeedError extends Error {
  constructor(
    readonly code: "not_found" | "http" | "too_large" | "bad_feed",
    message: string,
  ) {
    super(message);
  }
}

export interface JobFeedsOptions {
  db: DatabaseHandle;
  fetchJson: FetchJson;
  now?: () => Date;
  /** Boards checked at the same time. Kept low to be polite to the job sites. */
  concurrency?: number;
}

export function createJobFeeds(opts: JobFeedsOptions) {
  const db = opts.db.system;
  const now = opts.now ?? (() => new Date());
  let running: Promise<{ boards: number; failed: number }> | null = null;

  async function seedStarter(): Promise<void> {
    for (const b of STARTER_BOARDS) {
      await db
        .insert(jobBoards)
        .values({ ...b, starter: true })
        .onConflictDoUpdate({ target: [jobBoards.ats, jobBoards.token], set: { name: b.name, category: b.category, starter: true } });
    }
  }

  /** Fetch one board and bring its postings up to date. Postings no longer listed are marked closed, never deleted. */
  async function refreshBoard(boardId: string): Promise<{ ok: boolean; count: number; message: string }> {
    const [board] = await db.select().from(jobBoards).where(eq(jobBoards.id, boardId));
    if (!board) return { ok: false, count: 0, message: "Unknown board." };
    const started = now();
    try {
      const postings = parseFeed(board.ats, await opts.fetchJson(feedUrl(board.ats, board.token)), board.name).slice(0, MAX_POSTINGS_PER_BOARD);
      for (let i = 0; i < postings.length; i += 200) {
        const batch = postings.slice(i, i + 200).map((p) => ({ ...p, boardId: board.id, lastSeenAt: started, closedAt: null }));
        await db
          .insert(jobPostings)
          .values(batch)
          .onConflictDoUpdate({
            target: [jobPostings.boardId, jobPostings.externalId],
            set: {
              title: sql`excluded.title`,
              company: sql`excluded.company`,
              location: sql`excluded.location`,
              remote: sql`excluded.remote`,
              employmentType: sql`excluded.employment_type`,
              payText: sql`excluded.pay_text`,
              url: sql`excluded.url`,
              applyUrl: sql`excluded.apply_url`,
              description: sql`excluded.description`,
              postedAt: sql`excluded.posted_at`,
              lastSeenAt: started,
              closedAt: null,
            },
          });
      }
      await db
        .update(jobPostings)
        .set({ closedAt: started })
        .where(and(eq(jobPostings.boardId, board.id), isNull(jobPostings.closedAt), lt(jobPostings.lastSeenAt, started)));
      await db.update(jobBoards).set({ lastFetchedAt: started, lastStatus: "ok", jobCount: postings.length }).where(eq(jobBoards.id, board.id));
      return { ok: true, count: postings.length, message: `${postings.length} open jobs` };
    } catch (err) {
      const message = err instanceof FeedError ? err.message : err instanceof SyntaxError ? "The job board sent something we could not read." : "Could not reach the job board.";
      await db.update(jobBoards).set({ lastFetchedAt: started, lastStatus: message }).where(eq(jobBoards.id, board.id));
      return { ok: false, count: 0, message };
    }
  }

  /** Refresh every board anyone uses that is older than `maxAgeMs`. Only one run at a time. */
  function refreshStale(maxAgeMs = 12 * 60 * 60 * 1000): Promise<{ boards: number; failed: number }> {
    if (running) return running;
    running = (async () => {
      const cutoff = new Date(now().getTime() - maxAgeMs);
      const followed = db.select({ id: jobFollows.boardId }).from(jobFollows);
      const boards = await db
        .select({ id: jobBoards.id })
        .from(jobBoards)
        .where(and(or(eq(jobBoards.starter, true), inArray(jobBoards.id, followed)), or(isNull(jobBoards.lastFetchedAt), lt(jobBoards.lastFetchedAt, cutoff))));
      let failed = 0;
      const queue = [...boards];
      const worker = async () => {
        for (let b = queue.shift(); b; b = queue.shift()) if (!(await refreshBoard(b.id)).ok) failed++;
      };
      await Promise.all(Array.from({ length: opts.concurrency ?? 3 }, worker));
      return { boards: boards.length, failed };
    })().finally(() => {
      running = null;
    });
    return running;
  }

  /** Add an employer by its board. The board is fetched first, so a typo is caught before it is saved. */
  async function addBoard(ats: Ats, token: string): Promise<{ ok: true; boardId: string; name: string } | { ok: false; message: string }> {
    const [existing] = await db.select().from(jobBoards).where(and(eq(jobBoards.ats, ats), eq(jobBoards.token, token)));
    if (existing) {
      if (!existing.lastFetchedAt) await refreshBoard(existing.id);
      return { ok: true, boardId: existing.id, name: existing.name };
    }
    let name = token;
    try {
      const posts = parseFeed(ats, await opts.fetchJson(feedUrl(ats, token)), token);
      if (posts[0]?.company && posts[0].company !== token) name = posts[0].company;
    } catch (err) {
      return {
        ok: false,
        message: err instanceof FeedError && err.code === "not_found" ? "We could not find that employer's job board. Check the link." : "We could not read that job board right now. Try again later.",
      };
    }
    const [row] = await db
      .insert(jobBoards)
      .values({ ats, token, name: name.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 200) })
      .onConflictDoNothing()
      .returning({ id: jobBoards.id, name: jobBoards.name });
    const board = row ?? (await db.select().from(jobBoards).where(and(eq(jobBoards.ats, ats), eq(jobBoards.token, token))))[0]!;
    await refreshBoard(board.id);
    return { ok: true, boardId: board.id, name: board.name };
  }

  return { seedStarter, refreshBoard, refreshStale, addBoard, isRunning: () => running !== null };
}

export type JobFeeds = ReturnType<typeof createJobFeeds>;
