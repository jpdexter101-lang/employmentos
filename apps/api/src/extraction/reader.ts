import { extractResumeTask, runTask, truthCheck, type ActionLogger, type AiProvider } from "@eos/ai";
import { createUploadRepo, saveResumeReading, schema, withUser, type DatabaseHandle, type SaveResult } from "@eos/db";
import { documentText, sniffDocument, TextError } from "@eos/documents";
import { and, count, eq, gte, inArray } from "drizzle-orm";
import type { FileStore } from "../uploads/store.ts";

export interface ResumeReaderOptions {
  db: DatabaseHandle;
  store: FileStore;
  ai: AiProvider;
  /** Used only when `ai` is not connected. Test Grounds passes the sample-answer provider. */
  fallback?: AiProvider;
  log: ActionLogger;
  now?: () => Date;
}

/** Most AI readings one person can start in an hour. Each one costs real money. */
export const READS_PER_HOUR = 10;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function summary(s: SaveResult, dropped: number, sample: boolean): string {
  const counts: [number, string][] = [
    [s.jobs, plural(s.jobs, "job")],
    [s.facts, plural(s.facts, "achievement")],
    [s.education, plural(s.education, "school or course", "schools or courses")],
    [s.skills, plural(s.skills, "skill")],
    [s.certifications, plural(s.certifications, "certification")],
    [s.projects, plural(s.projects, "project")],
  ];
  const parts = counts.filter(([n]) => n > 0).map(([, t]) => t);
  let text = parts.length
    ? `Found ${parts.join(", ")}. Review them on this page; nothing is used until you confirm it.`
    : "We could not find any jobs, schools or skills in this file. You can type your profile in.";
  if (dropped > 0) {
    text += ` We left out ${plural(dropped, "item")} we could not find in your file.`;
  }
  if (sample) text += " (Sample answer: AI is not connected on this server, so a prepared reading of this sample file was used.)";
  return text;
}

/**
 * Reads uploaded resumes one at a time, in the background. This is a simple
 * in-process queue for Phase 1; the Postgres-backed job queue (proposal
 * section 11) replaces it when the worker process arrives. Uploads left
 * half-done by a restart are picked up again by `recover()`.
 */
export function createResumeReader(opts: ResumeReaderOptions) {
  let chain: Promise<void> = Promise.resolve();

  async function readNow(userId: string, uploadId: string): Promise<void> {
    const repo = createUploadRepo(opts.db, userId);
    const upload = await repo.get(uploadId);
    if (!upload) return;
    await repo.setStatus(uploadId, "reading");
    try {
      const data = await opts.store.get(userId, uploadId);
      const sniff = sniffDocument(data);
      if (!sniff.ok) return await repo.setStatus(uploadId, "failed", sniff.message);
      const text = await documentText(sniff.kind, data);

      const provider = opts.ai.configured ? opts.ai : opts.fallback;
      if (!provider) {
        return await repo.setStatus(
          uploadId,
          "waiting_for_ai",
          "AI is not connected on this server yet, so this file has not been read. It will be read once AI is on. You can type your profile in now.",
        );
      }
      // Counted from the append-only AI log, so deleting files or re-reading cannot get around it.
      const hourAgo = new Date((opts.now?.() ?? new Date()).getTime() - 60 * 60 * 1000);
      const [used] = await withUser(opts.db, userId, (tx) =>
        tx
          .select({ n: count() })
          .from(schema.agentActions)
          .where(and(eq(schema.agentActions.task, extractResumeTask.name), gte(schema.agentActions.createdAt, hourAgo))),
      );
      if ((used?.n ?? 0) >= READS_PER_HOUR) {
        return await repo.setStatus(uploadId, "failed", "You have had a lot of files read in the last hour. Wait a while, then press Read again.");
      }
      const res = await runTask(provider, extractResumeTask, { text }, { userId, log: opts.log });
      if (!res.ok) {
        if (provider === opts.fallback) {
          return await repo.setStatus(
            uploadId,
            "waiting_for_ai",
            "AI is not connected on this server yet. Only the sample resumes on Test Grounds can be read for now. You can type your profile in.",
          );
        }
        return await repo.setStatus(uploadId, "failed", `${res.message} You can try again, or type your profile in.`);
      }
      const checked = truthCheck(text, res.output);
      const saved = await saveResumeReading(opts.db, userId, uploadId, checked.resume, checked.dropped.length);
      await repo.setStatus(uploadId, "done", summary(saved, checked.dropped.length, provider === opts.fallback));
    } catch (err) {
      const message =
        err instanceof TextError ? err.message : "Something went wrong reading this file. Try again, or type your profile in.";
      await repo.setStatus(uploadId, "failed", message);
      // Never log the error itself: database errors can carry the resume's contents.
      if (!(err instanceof TextError)) {
        const e = err as { name?: string; code?: string; cause?: { code?: string } };
        console.error(`resume reader failed: ${e.name ?? "Error"} ${e.code ?? e.cause?.code ?? ""}`.trim());
      }
    }
  }

  return {
    /** Queue a file. Resolves when this file has been read. */
    read(userId: string, uploadId: string): Promise<void> {
      const next = chain.then(() => readNow(userId, uploadId));
      chain = next.catch(() => undefined);
      return next;
    },
    /**
     * After a restart: a file that was mid-read is marked failed rather than
     * retried, so a file that crashes the reader cannot crash it again on every
     * start. Pending files, and files waiting for AI that is now on, are read.
     */
    async recover(): Promise<number> {
      await opts.db.system
        .update(schema.uploads)
        .set({ extractionStatus: "failed", extractionMessage: "Reading was interrupted. Press Read again to try once more.", updatedAt: new Date() })
        .where(eq(schema.uploads.extractionStatus, "reading"));
      const states = opts.ai.configured ? (["pending", "waiting_for_ai"] as const) : (["pending"] as const);
      const rows = await opts.db.system
        .select({ id: schema.uploads.id, userId: schema.uploads.userId })
        .from(schema.uploads)
        .where(inArray(schema.uploads.extractionStatus, [...states]));
      for (const r of rows) void this.read(r.userId, r.id);
      return rows.length;
    },
  };
}

export type ResumeReader = ReturnType<typeof createResumeReader>;
