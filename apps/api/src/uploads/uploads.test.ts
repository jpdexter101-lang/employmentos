import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase, type DatabaseHandle } from "@eos/db";
import { makeDocx, makePdf } from "@eos/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SESSION_COOKIE } from "../auth/routes.ts";
import { buildServer } from "../server.ts";
import { createDiskStore } from "./store.ts";

const ORIGIN = "http://127.0.0.1:7815";
const HOST = "127.0.0.1:7815";
let db: DatabaseHandle;
let dir: string;
let app: Awaited<ReturnType<typeof buildServer>>;

beforeAll(async () => {
  db = await openDatabase();
  dir = await mkdtemp(join(tmpdir(), "eos-uploads-"));
  app = await buildServer({ db, devTools: true, baseUrl: ORIGIN, store: createDiskStore(dir) });
});
afterAll(async () => {
  await app?.close();
  await db?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

async function signIn(email: string): Promise<string> {
  const headers = { "content-type": "application/json", host: HOST, origin: ORIGIN };
  await app.inject({ method: "POST", url: "/api/auth/email-link", headers, payload: JSON.stringify({ email }) });
  const out = (await app.inject({ method: "GET", url: "/api/dev/outbox" })).json() as {
    emails: { toAddress: string; link: string }[];
  };
  const token = new URL(out.emails.find((e) => e.toAddress === email)!.link).hash.replace("#token=", "");
  const res = await app.inject({ method: "POST", url: "/api/auth/verify", headers, payload: JSON.stringify({ token }) });
  return res.cookies.find((c) => c.name === SESSION_COOKIE)!.value;
}

const upload = (cookie: string | null, data: Buffer, name = "resume.pdf", extra: Record<string, string> = {}) =>
  app.inject({
    method: "POST",
    url: "/api/uploads",
    headers: {
      "content-type": "application/octet-stream",
      "x-eos-upload": "1",
      "x-file-name": encodeURIComponent(name),
      host: HOST,
      origin: ORIGIN,
      ...extra,
    },
    payload: data,
    ...(cookie ? { cookies: { [SESSION_COOKIE]: cookie } } : {}),
  });
const get = (url: string, cookie: string) => app.inject({ method: "GET", url, cookies: { [SESSION_COOKIE]: cookie } });
const del = (url: string, cookie: string) =>
  app.inject({ method: "DELETE", url, headers: { host: HOST, origin: ORIGIN }, cookies: { [SESSION_COOKIE]: cookie } });

async function storedFiles(): Promise<string[]> {
  const out: string[] = [];
  for (const user of await readdir(dir).catch(() => [])) {
    for (const f of await readdir(join(dir, user))) out.push(join(dir, user, f));
  }
  return out;
}

describe("[T06] resume upload", () => {
  it("stores a PDF and a Word file privately, byte for byte, with their hash", async () => {
    const me = await signIn("uploader@example.test");
    const pdf = makePdf(["Pat Example", "Support Technician, Example Co, 2021 to 2024"]);
    const docx = makeDocx(["Pat Example", "Support Technician"]);

    const a = await upload(me, pdf, "Pat resume.pdf");
    const b = await upload(me, docx, "Pat resume.docx");
    expect(a.statusCode).toBe(201);
    expect(b.statusCode).toBe(201);
    expect(a.json()).toMatchObject({ upload: { name: "Pat resume.pdf", mediaType: "application/pdf", sizeBytes: pdf.length } });

    const list = (await get("/api/uploads", me)).json() as { uploads: { id: string; name: string }[] };
    expect(list.uploads.map((u) => u.name).sort()).toEqual(["Pat resume.docx", "Pat resume.pdf"]);

    const files = await storedFiles();
    const hashes = await Promise.all(files.map(async (f) => createHash("sha256").update(await readFile(f)).digest("hex")));
    expect(hashes).toContain(createHash("sha256").update(pdf).digest("hex"));
    expect(hashes).toContain(createHash("sha256").update(docx).digest("hex"));
    expect(files.every((f) => f.endsWith(".bin"))).toBe(true); // the person's file name is never a path
  });

  it("rejects a renamed program and keeps nothing", async () => {
    const me = await signIn("renamer@example.test");
    const before = (await storedFiles()).length;
    const res = await upload(me, Buffer.concat([Buffer.from("MZ"), Buffer.alloc(500, 7)]), "resume.pdf");
    expect(res.statusCode).toBe(422);
    expect((res.json() as { message: string }).message).toMatch(/not a PDF or Word/);
    expect((await storedFiles()).length).toBe(before);
  });

  it("explains a file over 10 MB in plain words", async () => {
    const me = await signIn("big@example.test");
    const res = await upload(me, Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(10 * 1024 * 1024)]));
    expect(res.statusCode).toBe(413);
    expect((res.json() as { message: string }).message).toMatch(/over 10 MB/);
  });

  it("the same file twice is kept once", async () => {
    const me = await signIn("twice@example.test");
    const pdf = makePdf(["Twice Example"]);
    const first = await upload(me, pdf);
    const second = await upload(me, pdf);
    expect(second.statusCode).toBe(200);
    expect(second.json()).toMatchObject({ duplicate: true, upload: { id: (first.json() as { upload: { id: string } }).upload.id } });
  });

  it("nobody else can see, download or delete your file", async () => {
    const owner = await signIn("owner@example.test");
    const other = await signIn("other@example.test");
    const id = ((await upload(owner, makePdf(["Owner Example"]))).json() as { upload: { id: string } }).upload.id;

    expect(((await get("/api/uploads", other)).json() as { uploads: unknown[] }).uploads).toHaveLength(0);
    expect((await get(`/api/uploads/${id}/file`, other)).statusCode).toBe(404);
    expect((await del(`/api/uploads/${id}`, other)).statusCode).toBe(404);
    expect((await get(`/api/uploads/${id}/file`, owner)).statusCode).toBe(200);
  });

  it("signed out, or from another website, or without the upload header, is refused", async () => {
    const me = await signIn("guarded@example.test");
    expect((await upload(null, makePdf(["x"]))).statusCode).toBe(401);
    expect((await upload(me, makePdf(["x"]), "r.pdf", { origin: "https://evil.example" })).statusCode).toBe(403);
    expect((await upload(me, makePdf(["x"]), "r.pdf", { "x-eos-upload": "0" })).statusCode).toBe(415);
  });

  it("downloads only as an attachment, with a cleaned-up name", async () => {
    const me = await signIn("download@example.test");
    const pdf = makePdf(["Download Example"]);
    const id = ((await upload(me, pdf, "../../secret/évaluation.pdf")).json() as { upload: { id: string; name: string } }).upload;
    expect(id.name).toBe("évaluation.pdf");
    const res = await get(`/api/uploads/${id.id}/file`, me);
    expect(res.headers["content-disposition"]).toMatch(/^attachment;/);
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["content-type"]).toBe("application/pdf");
    expect(Buffer.compare(res.rawPayload, pdf)).toBe(0);
  });

  it("deleting a file removes it from storage too", async () => {
    const me = await signIn("deleter@example.test");
    const pdf = makePdf(["Delete Example"]);
    const id = ((await upload(me, pdf)).json() as { upload: { id: string } }).upload.id;
    const before = (await storedFiles()).length;
    expect((await del(`/api/uploads/${id}`, me)).statusCode).toBe(200);
    expect((await storedFiles()).length).toBe(before - 1);
    expect((await get(`/api/uploads/${id}/file`, me)).statusCode).toBe(404);
  });
});
