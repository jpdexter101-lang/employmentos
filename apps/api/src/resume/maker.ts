import { checkPolish, polishResumeTask, runTask, type ActionLogger, type AiProvider, type PolishedResume, type PolishInput } from "@eos/ai";
import { schema, withUser, type DatabaseHandle } from "@eos/db";
import { and, count, eq, gte } from "drizzle-orm";
import { buildResume, hasEnough, loadConfirmed, polishInput, snapshot } from "./build.ts";

const { agentActions, resumeVersions } = schema;

/** Most makeovers and tailored resumes one person can start in an hour. Each costs real money. */
export const MAKEOVERS_PER_HOUR = 10;

export interface ResumeMakerOptions {
  db: DatabaseHandle;
  ai: AiProvider;
  /** Used only when `ai` is not connected (Test Grounds sample makeovers). */
  fallback?: AiProvider;
  log: ActionLogger;
  now?: () => Date;
}

const EMPTY: PolishedResume = { headline: "", summary: "", jobs: [], skillGroups: [], questions: [] };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export interface MakeRequest {
  userId: string;
  versionId: string;
  /** For a tailored resume: the job post to aim at. */
  jobPost?: PolishInput["jobPost"];
}

/**
 * Makes resumes one at a time in the background, like the resume reader: an
 * in-process queue for now (decision D6). Without AI the person still gets a
 * clean, well-ordered resume in their own words.
 */
export function createResumeMaker(opts: ResumeMakerOptions) {
  let chain: Promise<void> = Promise.resolve();
  const set = (userId: string, id: string, values: Partial<typeof resumeVersions.$inferInsert>) =>
    withUser(opts.db, userId, (tx) =>
      tx
        .update(resumeVersions)
        .set({ ...values, updatedAt: new Date() })
        .where(and(eq(resumeVersions.id, id), eq(resumeVersions.status, "making"))),
    );

  async function makeNow(req: MakeRequest): Promise<void> {
    const { userId, versionId } = req;
    try {
      const prepared = await withUser(opts.db, userId, async (tx) => {
        const [v] = await tx.select().from(resumeVersions).where(eq(resumeVersions.id, versionId));
        if (!v || v.status !== "making") return null;
        const profile = await loadConfirmed(tx);
        const snapshotId = await snapshot(tx, userId, profile);
        const hourAgo = new Date((opts.now?.() ?? new Date()).getTime() - 60 * 60 * 1000);
        const [used] = await tx
          .select({ n: count() })
          .from(agentActions)
          .where(and(eq(agentActions.task, polishResumeTask.name), gte(agentActions.createdAt, hourAgo)));
        return { v, profile, snapshotId, used: used?.n ?? 0 };
      });
      if (!prepared) return;
      const { v, profile, snapshotId } = prepared;
      if (!hasEnough(profile)) {
        return void (await set(userId, versionId, {
          status: "failed",
          message: "There is nothing confirmed in your profile yet. Confirm your jobs on My profile first.",
        }));
      }
      const { input, refs } = polishInput(profile, v.kind === "tailored" ? null : v.target, req.jobPost ?? null);

      let answer: PolishedResume = EMPTY;
      let source: "ai" | "sample" | "none" = "none";
      const provider = opts.ai.configured ? opts.ai : opts.fallback;
      if (provider && prepared.used >= MAKEOVERS_PER_HOUR) {
        return void (await set(userId, versionId, {
          status: "failed",
          message: "You have made a lot of resumes in the last hour. Wait a while, then try again.",
        }));
      }
      if (provider) {
        const res = await runTask(provider, polishResumeTask, input, { userId, log: opts.log });
        if (res.ok) {
          answer = res.output;
          source = provider === opts.ai ? "ai" : "sample";
        } else if (provider === opts.ai) {
          return void (await set(userId, versionId, { status: "failed", message: `${res.message} Try again in a minute.` }));
        }
      }
      const checked = checkPolish(input, answer);
      const built = buildResume(profile, input, refs, checked);
      const rewritten = built.lines.filter((l) => l.rewritten).length;
      if (source === "sample" && rewritten === 0 && !checked.summary) source = "none";

      let message: string;
      if (source === "none") {
        message = "AI is not connected on this server yet, so every line is in your own words. The layout, order and headings are done.";
      } else {
        const kept = built.lines.length - rewritten;
        message = `Ready. We rewrote ${plural(rewritten, "line")}${kept ? ` and kept ${plural(kept, "line")} as you wrote ${kept === 1 ? "it" : "them"}` : ""}.`;
        if (rewritten) message += " Check every change before you use it.";
        if (checked.dropped.length) {
          message += ` We threw out ${plural(checked.dropped.length, "suggestion")} that added things your profile does not say.`;
        }
        if (source === "sample") message += " (Sample makeover: AI is not connected on this server, so prepared rewrites for this sample person were used.)";
      }
      await set(userId, versionId, {
        status: "draft",
        snapshotId,
        content: built.doc,
        changes: built.lines,
        questions: built.questions,
        droppedCount: checked.dropped.length,
        aiSource: source,
        message,
      });
    } catch (err) {
      await set(userId, versionId, { status: "failed", message: "Something went wrong making this resume. Try again." }).catch(() => undefined);
      // Never log the error itself: it can carry profile text.
      const e = err as { name?: string; code?: string; cause?: { code?: string } };
      console.error(`resume maker failed: ${e.name ?? "Error"} ${e.code ?? e.cause?.code ?? ""}`.trim());
    }
  }

  return {
    /** Queue a version. Resolves when it is made. */
    make(req: MakeRequest): Promise<void> {
      const next = chain.then(() => makeNow(req));
      chain = next.catch(() => undefined);
      return next;
    },
    /** After a restart, anything caught mid-way is marked failed so the person can try again. */
    async recover(): Promise<void> {
      await opts.db.system
        .update(resumeVersions)
        .set({ status: "failed", message: "This was interrupted. Make it again.", updatedAt: new Date() })
        .where(eq(resumeVersions.status, "making"));
    },
  };
}

export type ResumeMaker = ReturnType<typeof createResumeMaker>;
