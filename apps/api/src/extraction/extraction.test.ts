import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClaudeProvider, type ParseClient } from "@eos/ai";
import { listAgentActions, openDatabase, type DatabaseHandle } from "@eos/db";
import { makePdf, SAMPLE_RESUMES } from "@eos/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SESSION_COOKIE } from "../auth/routes.ts";
import { buildServer } from "../server.ts";
import { createDiskStore } from "../uploads/store.ts";
import { READS_PER_HOUR } from "./reader.ts";
import { createSampleProvider, sampleFiles } from "./samples.ts";

const ORIGIN = "http://127.0.0.1:7815";
const HOST = "127.0.0.1:7815";
let db: DatabaseHandle;
let dir: string;
const apps: Awaited<ReturnType<typeof buildServer>>[] = [];

beforeAll(async () => {
  db = await openDatabase();
  dir = await mkdtemp(join(tmpdir(), "eos-extract-"));
});
afterAll(async () => {
  for (const a of apps) await a.close();
  await db?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

type App = Awaited<ReturnType<typeof buildServer>>;
async function server(extra: Partial<Parameters<typeof buildServer>[0]> = {}): Promise<App> {
  const app = await buildServer({ db, devTools: true, baseUrl: ORIGIN, store: createDiskStore(dir), ...extra });
  await app.ready();
  apps.push(app);
  return app;
}

async function signIn(app: App, email: string): Promise<string> {
  const headers = { "content-type": "application/json", host: HOST, origin: ORIGIN };
  await app.inject({ method: "POST", url: "/api/auth/email-link", headers, payload: JSON.stringify({ email }) });
  const out = (await app.inject({ method: "GET", url: "/api/dev/outbox" })).json() as { emails: { toAddress: string; link: string }[] };
  const token = new URL(out.emails.find((e) => e.toAddress === email)!.link).hash.replace("#token=", "");
  const res = await app.inject({ method: "POST", url: "/api/auth/verify", headers, payload: JSON.stringify({ token }) });
  return res.cookies.find((c) => c.name === SESSION_COOKIE)!.value;
}

interface UploadView {
  id: string;
  extractionStatus: string;
  extractionMessage: string | null;
  droppedCount: number;
}
async function uploadAndWait(app: App, cookie: string, data: Buffer, name = "resume.pdf"): Promise<UploadView> {
  const res = await app.inject({
    method: "POST",
    url: "/api/uploads",
    headers: { "content-type": "application/octet-stream", "x-eos-upload": "1", "x-file-name": name, host: HOST, origin: ORIGIN },
    payload: data,
    cookies: { [SESSION_COOKIE]: cookie },
  });
  const id = (res.json() as { upload: { id: string } }).upload.id;
  return waitFor(app, cookie, id);
}
async function waitFor(app: App, cookie: string, id: string): Promise<UploadView> {
  for (let i = 0; i < 200; i++) {
    const list = (await app.inject({ method: "GET", url: "/api/uploads", cookies: { [SESSION_COOKIE]: cookie } })).json() as {
      uploads: UploadView[];
    };
    const u = list.uploads.find((x) => x.id === id)!;
    if (u.extractionStatus !== "pending" && u.extractionStatus !== "reading") return u;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("reading never finished");
}
const userIdOf = async (email: string) =>
  (await db.pg.query<{ id: string }>("SELECT id FROM users WHERE email = $1", [email])).rows[0]!.id;
const rows = async (table: string, userId: string) =>
  (await db.pg.query<Record<string, unknown>>(`SELECT * FROM ${table} WHERE user_id = $1`, [userId])).rows;

/** A stand-in for Claude that returns a fixed answer, so we can test what happens to a bad one. */
function claudeAnswering(output: unknown) {
  const client = {
    messages: {
      parse: async (req: { model: string }) => ({
        model: req.model,
        stop_reason: "end_turn",
        usage: { input_tokens: 2000, output_tokens: 600, cache_read_input_tokens: 0, cache_creation_input_tokens: 1500 },
        parsed_output: output,
      }),
    },
  } as unknown as ParseClient;
  return createClaudeProvider({ client, env: {} });
}

describe("[T07] read my resume", () => {
  it("turns an uploaded resume into suggestions only; nothing is confirmed for you", async () => {
    const app = await server({ ai: createClaudeProvider({ env: {} }), aiFallback: await createSampleProvider() });
    const email = "reader@example.test";
    const cookie = await signIn(app, email);
    const sample = sampleFiles().find((f) => f.id === "jordan")!;
    const done = await uploadAndWait(app, cookie, sample.data, sample.fileName);

    expect(done.extractionStatus).toBe("done");
    expect(done.extractionMessage).toMatch(/Found 2 jobs, 4 achievements, 5 skills, 1 certification\./);
    expect(done.extractionMessage).toMatch(/Sample answer/);

    const me = await userIdOf(email);
    const jobs = await rows("employment_records", me);
    expect(jobs.map((j) => j.employer).sort()).toEqual(["Example Freight", "Example Health Partners"]);
    for (const table of ["employment_records", "skills", "certifications"]) {
      for (const r of await rows(table, me)) {
        expect(r).toMatchObject({ review_status: "suggested", origin: "extracted_from_upload", source_upload_id: done.id });
      }
    }
    const facts = await rows("profile_facts", me);
    expect(facts).toHaveLength(4);
    expect(facts.every((f) => f.status === "suggested" && f.owner_type === "employment")).toBe(true);
    const contact = (await rows("profile_contact", me))[0]!;
    expect(contact.legal_name).toBeNull(); // waits as a suggestion, not written into the profile
    expect(contact.suggested).toMatchObject({ fullName: "Jordan Rivera", email: "jordan.rivera@example.test" });
    expect((await listAgentActions(db, me))[0]).toMatchObject({ task: "extract_resume", provider: "fixture", status: "ok" });
  });

  it("when the AI invents an employer or a number, it never reaches the profile and the person is told", async () => {
    const lee = SAMPLE_RESUMES.find((r) => r.id === "lee")!;
    const invented = {
      contact: { fullName: "Lee Andersen", email: null, phone: null, city: null, region: null, country: null, links: [] },
      jobs: [
        {
          employer: "Example Industrial Supply",
          title: "Regional Sales Manager",
          location: null,
          employmentType: null,
          kind: "professional",
          startYear: 2017,
          startMonth: null,
          endYear: null,
          endMonth: null,
          isCurrent: true,
          bullets: ["Grew regional revenue from $8.2M to $15M over four years", "Manage 14 account representatives across 4 states"],
        },
        {
          employer: "Globex Corporation",
          title: "Chief Revenue Officer",
          location: null,
          employmentType: null,
          kind: "professional",
          startYear: 2009,
          startMonth: null,
          endYear: 2012,
          endMonth: null,
          isCurrent: false,
          bullets: [],
        },
      ],
      education: [],
      skills: [],
      certifications: [],
      projects: [],
    };
    const app = await server({ ai: claudeAnswering(invented) });
    const email = "lee@example.test";
    const cookie = await signIn(app, email);
    const done = await uploadAndWait(app, cookie, makePdf(lee.lines));

    expect(done.extractionStatus).toBe("done");
    expect(done.droppedCount).toBe(2);
    expect(done.extractionMessage).toMatch(/left out 2 items we could not find in your file/);
    const me = await userIdOf(email);
    const dump = JSON.stringify([await rows("employment_records", me), await rows("profile_facts", me)]);
    expect(dump).not.toContain("Globex");
    expect(dump).not.toContain("$15M");
    expect(dump).toContain("Manage 14 account representatives");
    const log = (await listAgentActions(db, me))[0]!;
    expect(log).toMatchObject({ provider: "claude", model: "claude-sonnet-5-5", status: "ok" });
    expect(log.costMicroUsd).toBeGreaterThan(0);
  });

  it("with no AI connected, a file waits and says so plainly", async () => {
    const app = await server({ ai: createClaudeProvider({ env: {} }), aiFallback: await createSampleProvider() });
    const cookie = await signIn(app, "waiting@example.test");
    const done = await uploadAndWait(app, cookie, makePdf(SAMPLE_RESUMES[4]!.lines));
    expect(done.extractionStatus).toBe("waiting_for_ai");
    expect(done.extractionMessage).toMatch(/AI is not connected/);
  });

  it("a PDF with no text (like a scan) fails with advice, not a crash", async () => {
    const app = await server({ ai: claudeAnswering({}) });
    const cookie = await signIn(app, "scan@example.test");
    const done = await uploadAndWait(app, cookie, makePdf([]));
    expect(done.extractionStatus).toBe("failed");
    expect(done.extractionMessage).toMatch(/scanned picture/);
  });

  it("reading again replaces old suggestions but keeps what you confirmed; deleting the file keeps them too", async () => {
    const app = await server({ ai: createClaudeProvider({ env: {} }), aiFallback: await createSampleProvider() });
    const email = "again@example.test";
    const cookie = await signIn(app, email);
    const sample = sampleFiles().find((f) => f.id === "sam")!;
    const first = await uploadAndWait(app, cookie, sample.data, sample.fileName);
    const me = await userIdOf(email);
    await db.pg.query(
      "UPDATE employment_records SET review_status = 'user_confirmed' WHERE user_id = $1 AND employer = 'Example Bakery Co.'",
      [me],
    );

    await app.inject({
      method: "POST",
      url: `/api/uploads/${first.id}/read`,
      headers: { "content-type": "application/json", host: HOST, origin: ORIGIN },
      payload: "{}",
      cookies: { [SESSION_COOKIE]: cookie },
    });
    await waitFor(app, cookie, first.id);
    const jobs = await rows("employment_records", me);
    expect(jobs.filter((j) => j.employer === "Example Bakery Co.")).toHaveLength(2); // the confirmed one plus a fresh suggestion
    expect(jobs.filter((j) => j.review_status === "user_confirmed")).toHaveLength(1);
    expect(jobs).toHaveLength(4);

    await app.inject({
      method: "DELETE",
      url: `/api/uploads/${first.id}`,
      headers: { host: HOST, origin: ORIGIN },
      cookies: { [SESSION_COOKIE]: cookie },
    });
    const after = await rows("employment_records", me);
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ employer: "Example Bakery Co.", review_status: "user_confirmed", source_upload_id: null });
    expect(await rows("skills", me)).toHaveLength(0);
    expect((await rows("profile_contact", me))[0]!.suggested).toBeNull();
  });

  it("limits how many AI readings one person can start in an hour, even by deleting and re-reading", async () => {
    const app = await server({ ai: claudeAnswering({ contact: { fullName: null, email: null, phone: null, city: null, region: null, country: null, links: [] }, jobs: [], education: [], skills: [], certifications: [], projects: [] }) });
    const email = "limit@example.test";
    const cookie = await signIn(app, email);
    const me = await userIdOf(email);
    await db.pg.query(
      `INSERT INTO agent_actions (user_id, task, prompt_version, provider, model, status)
         SELECT $1, 'extract_resume', 'v1', 'claude', 'claude-sonnet-5-5', 'ok' FROM generate_series(1, ${READS_PER_HOUR})`,
      [me],
    );
    const done = await uploadAndWait(app, cookie, makePdf(SAMPLE_RESUMES[7]!.lines));
    expect(done.extractionStatus).toBe("failed");
    expect(done.extractionMessage).toMatch(/a lot of files read in the last hour/);
  });

  it("after a restart, a file that was mid-read is marked failed instead of being retried forever", async () => {
    const app = await server({ ai: claudeAnswering({}) });
    const email = "restart@example.test";
    const cookie = await signIn(app, email);
    const stuck = await uploadAndWait(app, cookie, makePdf([]));
    await db.pg.query("UPDATE uploads SET extraction_status = 'reading' WHERE id = $1", [stuck.id]);
    await server({ ai: claudeAnswering({}) }); // a fresh start runs recovery
    const after = await waitFor(app, cookie, stuck.id);
    expect(after.extractionStatus).toBe("failed");
    expect(after.extractionMessage).toMatch(/interrupted/);
  });
});
