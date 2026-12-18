import { count, desc, eq, gte } from "drizzle-orm";
import { withUser, type DatabaseHandle, type UserTx } from "./client.ts";
import { uploads, type EXTRACTION_STATUSES, type UPLOAD_MEDIA_TYPES } from "./schema.ts";

export type Upload = typeof uploads.$inferSelect;

/** Uploads for one person. Row-level security applies to every call. */
export function createUploadRepo(db: DatabaseHandle, userId: string) {
  const as = <T>(fn: (tx: UserTx) => Promise<T>) => withUser(db, userId, fn);
  return {
    async findBySha(sha256: string): Promise<Upload | null> {
      const rows = await as((tx) => tx.select().from(uploads).where(eq(uploads.sha256, sha256)));
      return rows[0] ?? null;
    },
    async countSince(since: Date): Promise<number> {
      const rows = await as((tx) => tx.select({ n: count() }).from(uploads).where(gte(uploads.createdAt, since)));
      return rows[0]?.n ?? 0;
    },
    async create(v: {
      id: string;
      originalName: string;
      mediaType: (typeof UPLOAD_MEDIA_TYPES)[number];
      sizeBytes: number;
      sha256: string;
    }): Promise<Upload> {
      const rows = await as((tx) => tx.insert(uploads).values({ ...v, userId }).returning());
      return rows[0]!;
    },
    async list(): Promise<Upload[]> {
      return as((tx) => tx.select().from(uploads).orderBy(desc(uploads.createdAt)));
    },
    async get(id: string): Promise<Upload | null> {
      const rows = await as((tx) => tx.select().from(uploads).where(eq(uploads.id, id)));
      return rows[0] ?? null;
    },
    async setStatus(id: string, status: (typeof EXTRACTION_STATUSES)[number], message: string | null = null) {
      await as((tx) =>
        tx
          .update(uploads)
          .set({ extractionStatus: status, extractionMessage: message, updatedAt: new Date() })
          .where(eq(uploads.id, id)),
      );
    },
    async remove(id: string): Promise<boolean> {
      const rows = await as((tx) => tx.delete(uploads).where(eq(uploads.id, id)).returning({ id: uploads.id }));
      return rows.length > 0;
    },
  };
}
