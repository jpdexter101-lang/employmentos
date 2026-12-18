import { createHash, randomUUID } from "node:crypto";
import { MAX_UPLOAD_BYTES, sniffDocument } from "@eos/documents";
import { createUploadRepo, discardSuggestionsFrom, type DatabaseHandle, type Upload } from "@eos/db";
import type { FastifyInstance, FastifyReply } from "fastify";
import type { FileStore } from "./store.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const UPLOAD_HEADER = "x-eos-upload";
export const UPLOADS_PER_HOUR = 20;

function fail(reply: FastifyReply, status: number, code: string, message: string) {
  return reply.code(status).send({ error: code, message });
}

/** Keep a readable name for display only. It is never used as a path. */
export function cleanName(raw: string | undefined): string {
  let name = "resume";
  if (raw) {
    try {
      name = decodeURIComponent(raw);
    } catch {
      name = raw;
    }
  }
  name = name.replace(/^.*[\\/]/, "").replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "").trim();
  return (name || "resume").slice(0, 200);
}

const publicUpload = (u: Upload) => ({
  id: u.id,
  name: u.originalName,
  mediaType: u.mediaType,
  sizeBytes: u.sizeBytes,
  extractionStatus: u.extractionStatus,
  extractionMessage: u.extractionMessage,
  droppedCount: u.droppedCount,
  createdAt: u.createdAt,
});

export interface UploadHooks {
  /** Called after a new file is stored (task 7 starts reading it here). */
  onStored?: (userId: string, upload: Upload, data: Buffer) => void;
}

export async function registerUploads(
  app: FastifyInstance,
  opts: { db: DatabaseHandle; store: FileStore; now: () => Date; hooks?: UploadHooks },
) {
  // Raw file bytes, only on the upload route (the guard enforces that).
  app.addContentTypeParser(
    "application/octet-stream",
    { parseAs: "buffer", bodyLimit: MAX_UPLOAD_BYTES },
    (_req, body, done) => done(null, body),
  );

  app.post("/api/uploads", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    const body = req.body;
    if (!Buffer.isBuffer(body)) return fail(reply, 400, "no_file", "Choose a file to upload.");
    const repo = createUploadRepo(opts.db, req.user.id);

    const sniff = sniffDocument(body);
    if (!sniff.ok) return fail(reply, 422, sniff.code, sniff.message);
    const mediaType = sniff.mediaType as Upload["mediaType"];

    const sha256 = createHash("sha256").update(body).digest("hex");
    const existing = await repo.findBySha(sha256);
    if (existing) return { upload: publicUpload(existing), duplicate: true };

    const hourAgo = new Date(opts.now().getTime() - 60 * 60 * 1000);
    if ((await repo.countSince(hourAgo)) >= UPLOADS_PER_HOUR) {
      return fail(reply, 429, "too_many_uploads", "That is a lot of uploads in one hour. Wait a little and try again.");
    }

    const id = randomUUID();
    await opts.store.put(req.user.id, id, body);
    let upload: Upload;
    try {
      upload = await repo.create({
        id,
        originalName: cleanName(req.headers["x-file-name"] as string | undefined),
        mediaType,
        sizeBytes: body.length,
        sha256,
      });
    } catch (err) {
      await opts.store.remove(req.user.id, id);
      throw err;
    }
    opts.hooks?.onStored?.(req.user.id, upload, body);
    return reply.code(201).send({ upload: publicUpload(upload), duplicate: false });
  });

  app.get("/api/uploads", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    return { uploads: (await createUploadRepo(opts.db, req.user.id).list()).map(publicUpload) };
  });

  app.get<{ Params: { id: string } }>("/api/uploads/:id/file", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    const upload = UUID_RE.test(req.params.id) ? await createUploadRepo(opts.db, req.user.id).get(req.params.id) : null;
    if (!upload) return fail(reply, 404, "not_found", "That file was not found.");
    const data = await opts.store.get(req.user.id, upload.id);
    const ascii = upload.originalName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
    return reply
      .header("content-type", upload.mediaType)
      .header("content-disposition", `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(upload.originalName)}`)
      .header("x-content-type-options", "nosniff")
      .header("cache-control", "private, no-store")
      .send(data);
  });

  app.delete<{ Params: { id: string } }>("/api/uploads/:id", async (req, reply) => {
    if (!req.user) return fail(reply, 401, "signed_out", "You are signed out.");
    if (UUID_RE.test(req.params.id)) await discardSuggestionsFrom(opts.db, req.user.id, req.params.id);
    if (!UUID_RE.test(req.params.id) || !(await createUploadRepo(opts.db, req.user.id).remove(req.params.id))) {
      return fail(reply, 404, "not_found", "That file was not found.");
    }
    await opts.store.remove(req.user.id, req.params.id);
    return { ok: true };
  });
}
