import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClaudeProvider, polishResumeTask, type AiProvider } from "@eos/ai";
import { openDatabase, type DatabaseHandle } from "@eos/db";
import { documentText } from "@eos/documents";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SESSION_COOKIE } from "../auth/routes.ts";
import { createSampleProvider, sampleFiles } from "../extraction/samples.ts";
import { buildServer } from "../server.ts";
import { createDiskStore } from "../uploads/store.ts";
import { yearsOfExperience, type ConfirmedProfile } from "./build.ts";
import { createSamplePolishProvider } from "./samples.ts";

const ORIGIN = "http://127.0.0.1:7815";
const HOST = "127.0.0.1:7815";
let db: DatabaseHandle;
let dir: string;
let app: Awaited<ReturnType<typeof buildServer>>;

async function server(ai: AiProvider) {
  const a = await buildServer({
    db,
    devTools: true,
    baseUrl: ORIGIN,
    store: createDiskStore(dir),
    ai,
    aiFallback: await createSampleProvider(),
    polishFallback: createSamplePolishProvider(),
  });
  await a.ready();
  return a;
}

beforeAll(async () => {
  db = await openDatabase();
  dir = await mkdtemp(join(tmpdir(), "eos-resume-"));
  app = await server(createClaudeProvider({ env: {} }));
});
afterAll(async () => {
  await app?.close();
  await db?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

const json = { "content-type": "application/json", host: HOST, origin: ORIGIN };

async function signIn(a: typeof app, email: string): Promise<string> {
  await a.inject({ method: "POST", url: "/api/auth/email-link", headers: json, payload: JSON.stringify({ email }) });
  const out = (await a.inject({ method: "GET", url: "/api/dev/outbox" })).json() as { emails: { toAddress: string; link: string }[] };
  const token = new URL(out.emails.find((e) => e.toAddress === email)!.link).hash.replace("#token=", "");
  const res = await a.inject({ method: "POST", url: "/api/auth/verify", headers: json, payload: JSON.stringify({ token }) });
  return res.cookies.find((c) => c.name === SESSION_COOKIE)!.value;
}

const call = (a: typeof app, method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, cookie: string, body?: unknown) =>
  a.inject({
    method,
    url,
    // Like the web app: actions with nothing to send still send {} as JSON (the same-site guard requires JSON).
    headers: method === "GET" || method === "DELETE" ? { host: HOST, origin: ORIGIN } : json,
    cookies: { [SESSION_COOKIE]: cookie },
    ...(method === "GET" || method === "DELETE" ? {} : { payload: JSON.stringify(body ?? {}) }),
  });

/** Upload a sample, wait until it is read, and confirm everything. */
async function sampleProfile(a: typeof app, email: string, sample = "jordan"): Promise<string> {
  const me = await signIn(a, email);
  const f = sampleFiles().find((x) => x.id === sample)!;
  await a.inject({
    method: "POST",
    url: "/api/uploads",
    headers: { "content-type": "application/octet-stream", "x-eos-upload": "1", "x-file-name": f.fileName, host: HOST, origin: ORIGIN },
    payload: f.data,
    cookies: { [SESSION_COOKIE]: me },
  });
  for (let i = 0; i < 200; i++) {
    const p = (await call(a, "GET", "/api/profile/pending", me)).json() as { pending: number };
    if (p.pending > 0) break;
    await new Promise((r) => setTimeout(r, 20));
  }
  return me;
}

interface Resume {
  id: string;
  status: string;
  message: string;
  aiSource: string;
  doc: { name: string; headline: string; summary: string | null; sections: { title: string; entries?: { heading: string; bullets: string[] }[] }[] };
  lines: { original: string; text: string; rewritten: boolean; edited?: boolean }[];
  questions: { question: string; about: string }[];
}

async function make(a: typeof app, me: string, body: object = {}): Promise<Resume> {
  const res = await call(a, "POST", "/api/resumes", me, body);
  expect(res.statusCode).toBe(202);
  const { id } = res.json() as { id: string };
  for (let i = 0; i < 300; i++) {
    const r = (await call(a, "GET", `/api/resumes/${id}`, me)).json() as { resume: Resume };
    if (r.resume.status !== "making") return r.resume;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("resume never finished");
}

describe("[T15] resume makeover", () => {
  it("only confirmed items reach the resume; 'confirm all' confirms what is waiting", async () => {
    const me = await sampleProfile(app, "makeover1@example.test");
    const before = await make(app, me);
    expect(before.status).toBe("failed");
    expect(before.message).toMatch(/Confirm your jobs/);

    const n = (await call(app, "POST", "/api/profile/confirm-all", me)).json() as { confirmed: number };
    expect(n.confirmed).toBe(13); // 12 items plus the contact details read from the file
    expect(((await call(app, "GET", "/api/profile", me)).json() as { profile: { contact: { legalName: string } } }).profile.contact.legalName).toBe("Jordan Rivera");
    const r = await make(app, me);
    expect(r.status).toBe("draft");
    expect(r.doc.sections.map((s) => s.title)).toEqual(["Experience", "Skills", "Certifications"]);
  });

  it("without AI: a sample person gets the labelled sample makeover, with before and after for every line", async () => {
    const me = await sampleProfile(app, "makeover2@example.test");
    await call(app, "POST", "/api/profile/confirm-all", me);
    const r = await make(app, me);
    expect(r.aiSource).toBe("sample");
    expect(r.message).toMatch(/Sample makeover/);
    expect(r.doc.headline).toBe("IT Support Technician");
    expect(r.doc.summary).toMatch(/CompTIA A\+/);
    const line = r.lines.find((l) => l.original === "Resolve about 25 help desk tickets a day for 3 clinics")!;
    expect(line).toMatchObject({ text: "Resolve about 25 help desk tickets a day across 3 clinics", rewritten: true });
    expect(r.questions[0]!.about).toBe("Resolve about 25 help desk tickets a day for 3 clinics");
  });

  it("without AI: anyone else keeps their own words, laid out cleanly, and is told so", async () => {
    const me = await signIn(app, "own-words@example.test");
    const job = (
      await call(app, "POST", "/api/profile/employment", me, {
        employer: "Example Diner", title: "Line Cook", location: null, employmentType: null, experienceKind: "professional",
        startYear: 2020, startMonth: null, endYear: null, endMonth: null, isCurrent: true,
      })
    ).json() as { id: string };
    await call(app, "POST", "/api/profile/fact", me, { ownerType: "employment", ownerId: job.id, text: "cooked for 200 covers a night" });
    const r = await make(app, me);
    expect(r.aiSource).toBe("none");
    expect(r.message).toMatch(/own words/);
    expect(r.lines).toEqual([expect.objectContaining({ text: "cooked for 200 covers a night", rewritten: false })]);
  });

  it("an AI answer that invents is cleaned up before anyone sees it", async () => {
    const reading = await createSampleProvider();
    const a = await server({ name: "claude", configured: true, complete: async (task, input) => {
      if (task.name !== polishResumeTask.name) return reading.complete(task, input);
      const out = createSamplePolishProvider();
      const res = await out.complete(task, input);
      const o = res.output as { summary: string; jobs: { bullets: { text: string }[] }[] };
      o.summary = "Senior IT leader with a master's degree.";
      o.jobs[0]!.bullets[0]!.text = "Resolve about 90 help desk tickets a day across 3 clinics";
      return { ...res, model: "claude-sonnet-5-5" };
    } });
    try {
      const me = await sampleProfile(a, "liar@example.test");
      await call(a, "POST", "/api/profile/confirm-all", me);
      const r = await make(a, me);
      expect(r.aiSource).toBe("ai");
      expect(r.doc.summary).toBeNull();
      expect(JSON.stringify(r.doc)).not.toContain("90");
      expect(r.doc.sections[0]!.entries![0]!.bullets).toContain("Resolve about 25 help desk tickets a day for 3 clinics");
      expect(r.message).toMatch(/threw out 2 suggestions/);
    } finally {
      await a.close();
    }
  });
});

describe("[T15] editing, approving and downloading", () => {
  it("[T14] edit a line in your words, or go back to your original; approved versions are frozen", async () => {
    const me = await sampleProfile(app, "edit@example.test");
    await call(app, "POST", "/api/profile/confirm-all", me);
    const r = await make(app, me);
    expect((await call(app, "PATCH", `/api/resumes/${r.id}/lines/0`, me, { text: "Close about 25 help desk tickets a day" })).statusCode).toBe(200);
    expect((await call(app, "PATCH", `/api/resumes/${r.id}/lines/1`, me, { revert: true })).statusCode).toBe(200);
    expect((await call(app, "PATCH", `/api/resumes/${r.id}`, me, { summary: "My own summary." })).statusCode).toBe(200);
    let v = ((await call(app, "GET", `/api/resumes/${r.id}`, me)).json() as { resume: Resume }).resume;
    expect(v.lines[0]).toMatchObject({ text: "Close about 25 help desk tickets a day", edited: true });
    expect(v.lines[1]).toMatchObject({ text: v.lines[1]!.original, rewritten: false });
    expect(v.doc.summary).toBe("My own summary.");

    expect((await call(app, "POST", `/api/resumes/${r.id}/approve`, me)).statusCode).toBe(200);
    const edit = await call(app, "PATCH", `/api/resumes/${r.id}`, me, { summary: "Sneaky change" });
    expect(edit.statusCode).toBe(409);
    expect((await call(app, "DELETE", `/api/resumes/${r.id}`, me)).statusCode).toBe(409);
    v = ((await call(app, "GET", `/api/resumes/${r.id}`, me)).json() as { resume: Resume }).resume;
    expect(v.status).toBe("approved");
    expect(v.doc.summary).toBe("My own summary.");
  });

  it("[T13] downloads as Word and PDF that read back with the approved text", async () => {
    const me = await sampleProfile(app, "download@example.test", "sam");
    await call(app, "POST", "/api/profile/confirm-all", me);
    await call(app, "PUT", "/api/profile/contact", me, {
      legalName: "Sam Okafor", preferredName: null, email: "sam.okafor@example.test", phone: null, city: "Columbus", region: "OH", country: null,
    });
    const r = await make(app, me);
    for (const format of ["docx", "pdf"] as const) {
      const res = await call(app, "GET", `/api/resumes/${r.id}/download?format=${format}`, me);
      expect(res.statusCode).toBe(200);
      expect(res.headers["content-disposition"]).toContain("Sam Okafor Resume draft");
      const text = await documentText(format, res.rawPayload);
      expect(text).toContain("Sam Okafor");
      expect(text).toContain("Run monthly payroll for 9 staff and process vendor invoices in QuickBooks");
      expect(text).toContain("Volunteer experience".toUpperCase());
    }
  });

  it("nobody else can see, edit, approve or download your resume", async () => {
    const owner = await sampleProfile(app, "owner-r@example.test");
    await call(app, "POST", "/api/profile/confirm-all", owner);
    const r = await make(app, owner);
    const other = await signIn(app, "other-r@example.test");
    expect((await call(app, "GET", `/api/resumes/${r.id}`, other)).statusCode).toBe(404);
    expect((await call(app, "PATCH", `/api/resumes/${r.id}`, other, { summary: "x" })).statusCode).toBe(404);
    expect((await call(app, "POST", `/api/resumes/${r.id}/approve`, other)).statusCode).toBe(404);
    expect((await call(app, "GET", `/api/resumes/${r.id}/download?format=pdf`, other)).statusCode).toBe(404);
    expect((await call(app, "DELETE", `/api/resumes/${r.id}`, other)).statusCode).toBe(404);
    expect(((await call(app, "GET", "/api/resumes", other)).json() as { resumes: unknown[] }).resumes).toHaveLength(0);
  });
});

describe("[T10] profile versions", () => {
  it("each resume records the frozen copy of the profile it was made from, and an unchanged profile is not copied twice", async () => {
    const me = await sampleProfile(app, "snap@example.test");
    await call(app, "POST", "/api/profile/confirm-all", me);
    const a = await make(app, me);
    const b = await make(app, me);
    const rows = (await db.pg.query<{ snapshot_id: string }>("SELECT snapshot_id FROM resume_versions WHERE id = ANY($1)", [[a.id, b.id]])).rows;
    expect(rows).toHaveLength(2);
    expect(rows[0]!.snapshot_id).toBeTruthy();
    expect(rows[0]!.snapshot_id).toBe(rows[1]!.snapshot_id);
  });
});

describe("[T15] years of experience are counted by code", () => {
  const base = { id: "x", employer: "E", title: "T", location: null, startMonth: null, endMonth: null, facts: [] };
  const p = (jobs: Partial<ConfirmedProfile["jobs"][number]>[]): ConfirmedProfile => ({
    contact: { name: null, email: null, phone: null, city: null, region: null, links: [] },
    jobs: jobs.map((j) => ({ ...base, experienceKind: "professional", startYear: null, endYear: null, isCurrent: false, ...j })) as ConfirmedProfile["jobs"],
    generalFacts: [],
    education: [],
    skills: [],
    certifications: [],
    projects: [],
  });
  it("counts overlapping jobs once and ignores volunteer work", () => {
    const now = new Date(2026, 11, 1);
    expect(yearsOfExperience(p([{ startYear: 2018, endYear: 2023 }, { startYear: 2020, endYear: 2022 }]), now)).toBe(5);
    expect(yearsOfExperience(p([{ startYear: 2010, endYear: 2020, experienceKind: "volunteer" }]), now)).toBeNull();
    expect(yearsOfExperience(p([{ startYear: 2023, startMonth: 3, isCurrent: true }]), now)).toBe(3);
  });
});
