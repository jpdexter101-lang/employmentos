import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClaudeProvider } from "@eos/ai";
import { openDatabase, type DatabaseHandle } from "@eos/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SESSION_COOKIE } from "../auth/routes.ts";
import { createSampleProvider, sampleFiles } from "../extraction/samples.ts";
import { buildServer } from "../server.ts";
import { createDiskStore } from "../uploads/store.ts";

const ORIGIN = "http://127.0.0.1:7815";
const HOST = "127.0.0.1:7815";
let db: DatabaseHandle;
let dir: string;
let app: Awaited<ReturnType<typeof buildServer>>;

beforeAll(async () => {
  db = await openDatabase();
  dir = await mkdtemp(join(tmpdir(), "eos-profile-"));
  app = await buildServer({
    db,
    devTools: true,
    baseUrl: ORIGIN,
    store: createDiskStore(dir),
    ai: createClaudeProvider({ env: {} }),
    aiFallback: await createSampleProvider(),
  });
  await app.ready();
});
afterAll(async () => {
  await app?.close();
  await db?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

async function signIn(email: string): Promise<string> {
  const headers = { "content-type": "application/json", host: HOST, origin: ORIGIN };
  await app.inject({ method: "POST", url: "/api/auth/email-link", headers, payload: JSON.stringify({ email }) });
  const out = (await app.inject({ method: "GET", url: "/api/dev/outbox" })).json() as { emails: { toAddress: string; link: string }[] };
  const token = new URL(out.emails.find((e) => e.toAddress === email)!.link).hash.replace("#token=", "");
  const res = await app.inject({ method: "POST", url: "/api/auth/verify", headers, payload: JSON.stringify({ token }) });
  return res.cookies.find((c) => c.name === SESSION_COOKIE)!.value;
}

const send = (method: "POST" | "PATCH" | "PUT", url: string, cookie: string, body: unknown) =>
  app.inject({
    method,
    url,
    headers: { "content-type": "application/json", host: HOST, origin: ORIGIN },
    payload: JSON.stringify(body),
    cookies: { [SESSION_COOKIE]: cookie },
  });

interface Item {
  id: string;
  reviewStatus?: string;
  status?: string;
  employer?: string;
  title?: string;
  text?: string;
  name?: string;
  facts?: Item[];
}
interface Profile {
  contact: { legalName: string | null; email: string | null; suggested: { fullName: string } | null } | null;
  jobs: Item[];
  skills: Item[];
  certifications: Item[];
  education: Item[];
}
const profile = async (cookie: string) =>
  ((await app.inject({ method: "GET", url: "/api/profile", cookies: { [SESSION_COOKIE]: cookie } })).json() as { profile: Profile }).profile;
const pending = async (cookie: string) =>
  ((await app.inject({ method: "GET", url: "/api/profile/pending", cookies: { [SESSION_COOKIE]: cookie } })).json() as { pending: number }).pending;

/** Sign in and load the Jordan sample, so there are suggestions to review. */
async function withSuggestions(email: string): Promise<string> {
  const cookie = await signIn(email);
  const f = sampleFiles().find((x) => x.id === "jordan")!;
  const res = await app.inject({
    method: "POST",
    url: "/api/uploads",
    headers: { "content-type": "application/octet-stream", "x-eos-upload": "1", "x-file-name": "j.pdf", host: HOST, origin: ORIGIN },
    payload: f.data,
    cookies: { [SESSION_COOKIE]: cookie },
  });
  expect(res.statusCode).toBe(201);
  for (let i = 0; i < 200 && (await pending(cookie)) === 0; i++) await new Promise((r) => setTimeout(r, 20));
  return cookie;
}

describe("[T08] review my profile", () => {
  it("shows every suggestion waiting for review, grouped under its job", async () => {
    const me = await withSuggestions("review1@example.test");
    const p = await profile(me);
    expect(p.jobs.map((j) => j.employer)).toEqual(["Example Health Partners", "Example Freight"]);
    expect(p.jobs[0]!.facts).toHaveLength(2);
    expect(p.jobs.every((j) => j.reviewStatus === "suggested")).toBe(true);
    expect(p.contact?.suggested?.fullName).toBe("Jordan Rivera");
    expect(await pending(me)).toBe(2 + 4 + 5 + 1);
  });

  it("confirm a job with its achievements, or one achievement at a time", async () => {
    const me = await withSuggestions("review2@example.test");
    const [current, old] = (await profile(me)).jobs;
    await send("POST", `/api/profile/employment/${current!.id}/review?andFacts=1`, me, { status: "user_confirmed" });
    await send("POST", `/api/profile/fact/${old!.facts![0]!.id}/review`, me, { status: "user_confirmed" });

    const p = await profile(me);
    expect(p.jobs[0]!.reviewStatus).toBe("user_confirmed");
    expect(p.jobs[0]!.facts!.every((f) => f.status === "user_confirmed")).toBe(true);
    expect(p.jobs[1]!.reviewStatus).toBe("suggested");
    expect(p.jobs[1]!.facts!.map((f) => f.status)).toEqual(["user_confirmed", "suggested"]);
  });

  it("removing a job removes its unconfirmed achievements, never the ones you confirmed", async () => {
    const me = await withSuggestions("review3@example.test");
    const job = (await profile(me)).jobs[1]!;
    await send("POST", `/api/profile/fact/${job.facts![0]!.id}/review`, me, { status: "user_confirmed" });
    await send("POST", `/api/profile/employment/${job.id}/review`, me, { status: "rejected" });

    const p = await profile(me);
    expect(p.jobs.map((j) => j.employer)).toEqual(["Example Health Partners"]);
    const facts = (await db.pg.query<{ status: string }>("SELECT status FROM profile_facts WHERE owner_id = $1 ORDER BY created_at", [job.id])).rows;
    expect(facts.map((f) => f.status)).toEqual(["user_confirmed", "rejected"]);
  });

  it("editing a suggestion saves your words and counts as confirming it", async () => {
    const me = await withSuggestions("review4@example.test");
    const job = (await profile(me)).jobs[1]!;
    const res = await send("PATCH", `/api/profile/employment/${job.id}`, me, {
      employer: "Example Freight",
      title: "Warehouse Associate II",
      location: "Vandalia, OH",
      employmentType: "full_time",
      experienceKind: "professional",
      startYear: 2018,
      startMonth: 6,
      endYear: 2023,
      endMonth: 2,
      isCurrent: false,
    });
    expect(res.statusCode).toBe(200);
    const after = (await profile(me)).jobs[1]!;
    expect(after).toMatchObject({ title: "Warehouse Associate II", reviewStatus: "user_confirmed" });
    await send("PATCH", `/api/profile/fact/${after.facts![1]!.id}`, me, { text: "Kept 40 handheld scanners working" });
    expect((await profile(me)).jobs[1]!.facts![1]).toMatchObject({ text: "Kept 40 handheld scanners working", status: "user_confirmed" });
  });

  it("things you type yourself are confirmed straight away", async () => {
    const me = await signIn("typer@example.test");
    const job = await send("POST", "/api/profile/employment", me, {
      employer: "Example Garage",
      title: "Mechanic",
      location: null,
      employmentType: null,
      experienceKind: "professional",
      startYear: 2015,
      startMonth: null,
      endYear: null,
      endMonth: null,
      isCurrent: true,
    });
    expect(job.statusCode).toBe(201);
    const jobId = (job.json() as { id: string }).id;
    expect((await send("POST", "/api/profile/fact", me, { ownerType: "employment", ownerId: jobId, text: "Rebuilt engines" })).statusCode).toBe(201);
    expect((await send("POST", "/api/profile/skill", me, { name: "Diagnostics" })).statusCode).toBe(201);
    const p = await profile(me);
    expect(p.jobs[0]).toMatchObject({ employer: "Example Garage", reviewStatus: "user_confirmed" });
    expect(p.jobs[0]!.facts![0]).toMatchObject({ text: "Rebuilt engines", status: "user_confirmed" });
    expect(p.skills[0]).toMatchObject({ name: "Diagnostics", reviewStatus: "user_confirmed" });
    expect(await pending(me)).toBe(0);
  });

  it("explains impossible dates and missing names in plain words", async () => {
    const me = await signIn("dates@example.test");
    const base = { employer: "Example Co", title: "Clerk", location: null, employmentType: null, experienceKind: "professional", startMonth: null, endMonth: null };
    const bad = async (over: object) => ((await send("POST", "/api/profile/employment", me, { ...base, ...over })).json() as { message: string }).message;
    expect(await bad({ startYear: 2020, endYear: 2021, isCurrent: true })).toBe("A current job cannot have an end year.");
    expect(await bad({ startYear: 2020, endYear: 2019, isCurrent: false })).toBe("The end year is before the start year.");
    expect(await bad({ employer: "", startYear: null, endYear: null, isCurrent: false })).toBe("Fill in the employer.");
    expect(
      (await send("POST", "/api/profile/employment", me, { ...base, startYear: null, endYear: null, isCurrent: false, userId: "x" })).statusCode,
    ).toBe(400); // unknown fields such as userId are refused, not ignored
  });

  it("nobody else can confirm, edit, remove or add to your profile", async () => {
    const owner = await withSuggestions("owner-p@example.test");
    const other = await signIn("other-p@example.test");
    const job = (await profile(owner)).jobs[0]!;
    expect((await send("POST", `/api/profile/employment/${job.id}/review`, other, { status: "rejected" })).statusCode).toBe(404);
    expect((await send("PATCH", `/api/profile/skill/${(await profile(owner)).skills[0]!.id}`, other, { name: "Hacked" })).statusCode).toBe(404);
    expect((await send("POST", `/api/profile/fact/${job.facts![0]!.id}/review`, other, { status: "user_confirmed" })).statusCode).toBe(404);
    expect((await send("POST", "/api/profile/fact", other, { ownerType: "employment", ownerId: job.id, text: "Planted" })).statusCode).toBe(404);
    expect((await profile(other)).jobs).toHaveLength(0);
    const p = await profile(owner);
    expect(p.jobs[0]!.reviewStatus).toBe("suggested");
    expect(JSON.stringify(p)).not.toContain("Hacked");
  });

  it("accepting contact details writes them to the profile and clears the suggestion", async () => {
    const me = await withSuggestions("contact@example.test");
    const res = await send("PUT", "/api/profile/contact", me, {
      legalName: "Jordan Rivera",
      preferredName: null,
      email: "jordan.rivera@example.test",
      phone: "(555) 010-2233",
      city: "Dayton",
      region: "OH",
      country: null,
    });
    expect(res.statusCode).toBe(200);
    expect((await profile(me)).contact).toMatchObject({ legalName: "Jordan Rivera", email: "jordan.rivera@example.test", suggested: null });
  });
});
