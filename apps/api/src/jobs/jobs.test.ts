import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClaudeProvider } from "@eos/ai";
import { openDatabase, type DatabaseHandle } from "@eos/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SESSION_COOKIE } from "../auth/routes.ts";
import { createSampleProvider } from "../extraction/samples.ts";
import { buildServer } from "../server.ts";
import { createDiskStore } from "../uploads/store.ts";
import { createSamplePolishProvider } from "../resume/samples.ts";
import { FeedError, type FetchJson } from "./feeds.ts";
import { inUS, requirementLines } from "./match.ts";
import { boardFromUrl, htmlToText, parseAshby, parseGreenhouse, parseLever } from "./sources.ts";

// ---- Invented feeds, shaped like the real ones (checked against the live APIs on 2026-12-14). ----

const ghJob = (id: number, title: string, location: string, body: string) => ({
  id,
  title,
  location: { name: location },
  absolute_url: `https://job-boards.greenhouse.io/examplehealth/jobs/${id}`,
  company_name: "Example Health",
  first_published: new Date(Date.now() - 86400000).toISOString(),
  // Greenhouse escapes its HTML once more.
  content: body.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
});
const GREENHOUSE = {
  jobs: [
    ghJob(
      101,
      "IT Support Technician",
      "Dayton, OH",
      "<p>Keep our clinics running.</p><h3>What you'll need</h3><ul><li>2+ years of help desk or IT support experience</li><li>Windows 11 and Active Directory</li><li>CompTIA A+ or similar</li><li>Comfortable with ticketing systems</li></ul>",
    ),
    ghJob(
      102,
      "Senior IT Support Technician",
      "Remote - US",
      "<h3>Requirements</h3><ul><li>8+ years of IT support experience</li><li>Bachelor's degree in Computer Science required</li><li>Active Directory administration</li></ul>",
    ),
    ghJob(103, "Registered Nurse", "Dayton, OH", "<h3>Requirements</h3><ul><li>Active RN license in Ohio</li><li>2+ years of acute care nursing</li></ul>"),
    ghJob(104, "IT Support Technician", "London, United Kingdom", "<h3>Requirements</h3><ul><li>Windows 11 and Active Directory</li></ul>"),
    ghJob(
      105,
      "Desktop Support Specialist",
      "Columbus, OH",
      "<h3>Qualifications</h3><ul><li>Hardware repair and laptop imaging</li><li>Windows 11</li><li>Customer service skills</li><li>4+ years of desktop support experience</li></ul>",
    ),
  ],
};
const LEVER = [
  {
    id: "aaaa-1111",
    text: "Field Technician",
    categories: { location: "Dayton, OH", commitment: "Full-time" },
    hostedUrl: "https://jobs.lever.co/examplefield/aaaa-1111",
    applyUrl: "https://jobs.lever.co/examplefield/aaaa-1111/apply",
    descriptionPlain: "Install and repair equipment on site.",
    lists: [{ text: "What you bring", content: "<li>Hardware repair experience</li><li>Valid driver's license</li>" }],
    salaryRange: { min: 45000, max: 55000, currency: "USD", interval: "per-year-salary" },
    workplaceType: "onsite",
    createdAt: 1786469891368,
  },
];
const ASHBY = {
  jobs: [
    {
      id: "bbbb-2222",
      title: "IT Help Desk Analyst",
      location: "Remote (US)",
      isRemote: true,
      isListed: true,
      employmentType: "FullTime",
      jobUrl: "https://jobs.ashbyhq.com/exampleremote/bbbb-2222",
      applyUrl: "https://jobs.ashbyhq.com/exampleremote/bbbb-2222/application",
      descriptionPlain: "Requirements\n- 1+ years of help desk experience\n- Active Directory and Windows 11\n- Ticketing systems such as Jira",
      compensation: { scrapeableCompensationSalarySummary: "$50K - $60K" },
      publishedAt: new Date(Date.now() - 2 * 86400000).toISOString(),
    },
    { id: "hidden-1", title: "Unlisted job", isListed: false, jobUrl: "https://jobs.ashbyhq.com/exampleremote/hidden-1" },
  ],
};

let calls: string[] = [];
let greenhouse: unknown = GREENHOUSE;
const fakeFetch: FetchJson = async (url) => {
  calls.push(url);
  if (url.includes("boards-api.greenhouse.io/v1/boards/examplehealth/")) return greenhouse;
  if (url.includes("api.lever.co/v0/postings/examplefield")) return LEVER;
  if (url.includes("api.ashbyhq.com/posting-api/job-board/exampleremote")) return ASHBY;
  throw new FeedError("not_found", "The job board answered 404.");
};

describe("[T16] job feeds are read safely", () => {
  it("reads Greenhouse, Lever and Ashby into one shape, as plain text", () => {
    const gh = parseGreenhouse(GREENHOUSE, "x");
    expect(gh[0]).toMatchObject({ externalId: "101", title: "IT Support Technician", company: "Example Health", location: "Dayton, OH", remote: false });
    expect(gh[0]!.description).toContain("- Windows 11 and Active Directory");
    expect(gh[0]!.description).not.toMatch(/<|&lt;/);
    expect(gh[1]!.remote).toBe(true);
    const lv = parseLever(LEVER, "Example Field");
    expect(lv[0]).toMatchObject({ title: "Field Technician", employmentType: "Full-time", payText: "USD 45,000 - 55,000 per year salary" });
    expect(lv[0]!.description).toContain("- Valid driver's license");
    const ab = parseAshby(ASHBY, "Example Remote");
    expect(ab).toHaveLength(1); // the unlisted job is skipped
    expect(ab[0]).toMatchObject({ remote: true, payText: "$50K - $60K", employmentType: "full-time" });
  });

  it("strips scripts and markup, and keeps only https links", () => {
    expect(htmlToText(`<p>Hi</p><script>alert(1)</script><img src=x onerror=alert(1)>there &amp; <b>you</b>`)).toBe("Hi\nthere & you");
    const bad = parseGreenhouse({ jobs: [{ ...ghJob(9, "X", "Y", "z"), absolute_url: "javascript:alert(1)" }] }, "c");
    expect(bad[0]!.url).toBeNull();
  });

  it("only understands links to the three job sites, and never fetches a pasted link as given", () => {
    expect(boardFromUrl("https://job-boards.greenhouse.io/examplehealth/jobs/101")).toEqual({ ats: "greenhouse", token: "examplehealth", jobId: "101" });
    expect(boardFromUrl("https://boards.greenhouse.io/embed/job_board?for=examplehealth&token=101")).toEqual({ ats: "greenhouse", token: "examplehealth", jobId: "101" });
    expect(boardFromUrl("https://jobs.lever.co/examplefield")).toEqual({ ats: "lever", token: "examplefield", jobId: null });
    expect(boardFromUrl("https://jobs.ashbyhq.com/exampleremote/bbbb-2222/application")).toEqual({ ats: "ashby", token: "exampleremote", jobId: "bbbb-2222" });
    for (const u of ["https://www.indeed.com/viewjob?jk=1", "http://127.0.0.1:7815/api/me", "https://jobs.lever.co.evil.test/x", "https://jobs.lever.co/%2e%2e%2fadmin", "file:///etc/passwd", "not a link"]) {
      expect(boardFromUrl(u)).toBeNull();
    }
  });

  it("finds the requirements list and tells US places from others", () => {
    expect(requirementLines("About us\nWe are nice.\nWhat you'll need\n- 2+ years of help desk work\n- Windows 11 and Active Directory\nPerks\n- Free lunch on Fridays")).toEqual([
      "2+ years of help desk work",
      "Windows 11 and Active Directory",
    ]);
    expect(inUS("Dayton, OH")).toBe(true);
    expect(inUS("Remote - US")).toBe(true);
    expect(inUS("London, United Kingdom")).toBe(false);
    expect(inUS("Ontario - Remote")).toBe(false);
    expect(inUS("Somewhere")).toBeNull();
  });
});

// ---- The job finder end to end, through the API ----

const ORIGIN = "http://127.0.0.1:7815";
const HOST = "127.0.0.1:7815";
let db: DatabaseHandle;
let dir: string;
let app: Awaited<ReturnType<typeof buildServer>>;
const json = { "content-type": "application/json", host: HOST, origin: ORIGIN };

beforeAll(async () => {
  db = await openDatabase();
  dir = await mkdtemp(join(tmpdir(), "eos-jobs-"));
  app = await buildServer({
    db,
    devTools: true,
    baseUrl: ORIGIN,
    store: createDiskStore(dir),
    ai: createClaudeProvider({ env: {} }),
    aiFallback: await createSampleProvider(),
    polishFallback: createSamplePolishProvider(),
    jobFetch: fakeFetch,
  });
  await app.ready();
  // Stand-in for the starter directory: our invented boards only.
  await db.pg.exec(`UPDATE job_boards SET starter = false`);
  await db.pg.exec(`INSERT INTO job_boards (ats, token, name, starter) VALUES ('greenhouse','examplehealth','Example Health', true), ('ashby','exampleremote','Example Remote', true)`);
});
afterAll(async () => {
  await app?.close();
  await db?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

async function signIn(email: string): Promise<string> {
  await app.inject({ method: "POST", url: "/api/auth/email-link", headers: json, payload: JSON.stringify({ email }) });
  const out = (await app.inject({ method: "GET", url: "/api/dev/outbox" })).json() as { emails: { toAddress: string; link: string }[] };
  const token = new URL(out.emails.find((e) => e.toAddress === email)!.link).hash.replace("#token=", "");
  const res = await app.inject({ method: "POST", url: "/api/auth/verify", headers: json, payload: JSON.stringify({ token }) });
  return res.cookies.find((c) => c.name === SESSION_COOKIE)!.value;
}
const call = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, cookie: string, body?: unknown) =>
  app.inject({
    method,
    url,
    headers: method === "GET" || method === "DELETE" ? { host: HOST, origin: ORIGIN } : json,
    cookies: { [SESSION_COOKIE]: cookie },
    ...(method === "GET" || method === "DELETE" ? {} : { payload: JSON.stringify(body ?? {}) }),
  });

/** A person with Jordan's confirmed history, typed in by hand. */
async function jordan(email: string): Promise<string> {
  const me = await signIn(email);
  const job = (
    await call("POST", "/api/profile/employment", me, {
      employer: "Example Health Partners", title: "IT Support Technician", location: "Dayton, OH", employmentType: null, experienceKind: "professional",
      startYear: 2019, startMonth: null, endYear: null, endMonth: null, isCurrent: true,
    })
  ).json() as { id: string };
  await call("POST", "/api/profile/fact", me, { ownerType: "employment", ownerId: job.id, text: "Resolve about 25 help desk tickets a day for 3 clinics" });
  for (const name of ["Windows 11", "Active Directory", "ticketing systems", "hardware repair"]) await call("POST", "/api/profile/skill", me, { name });
  await call("POST", "/api/profile/certification", me, { name: "CompTIA A+", issuer: null, issueYear: 2022, expiryYear: null });
  await call("PUT", "/api/jobs/preferences", me, { titles: ["IT Support Technician"], location: "Dayton, OH", remoteOk: true, relocate: false });
  return me;
}

interface Job {
  id: string;
  postingId: string;
  tier: string;
  title: string;
  company: string;
  status: string;
  reasons: { text: string }[];
  gaps: { text: string }[];
}
const jobs = async (me: string, q = "") => ((await call("GET", `/api/jobs${q}`, me)).json() as { jobs: Job[] }).jobs;

describe("[T16] finding jobs", () => {
  it("the first search collects the job lists, then sorts jobs into qualified, close and stretch with reasons", async () => {
    const me = await jordan("finder@example.test");
    const first = (await call("POST", "/api/jobs/search", me)).json() as { checking: boolean };
    expect(first.checking).toBe(true);
    for (let i = 0; i < 100 && ((await call("GET", "/api/jobs/overview", me)).json() as { checking: boolean }).checking; i++) await new Promise((r) => setTimeout(r, 20));
    const r = (await call("POST", "/api/jobs/search", me)).json() as { checking: boolean; qualified: number; scanned: number };
    expect(r.checking).toBe(false);
    expect(r.scanned).toBe(6);

    const found = await jobs(me);
    const byTitle = Object.fromEntries(found.map((j) => [`${j.title}|${j.company}`, j]));
    expect(byTitle["IT Support Technician|Example Health"]!.tier).toBe("qualified");
    expect(byTitle["IT Support Technician|Example Health"]!.reasons.map((x) => x.text).join(" / ")).toMatch(/Close to your title.*Windows 11/);
    expect(byTitle["IT Help Desk Analyst|Example Remote"]).toBeDefined();
    const senior = byTitle["Senior IT Support Technician|Example Health"]!;
    expect(senior.gaps.map((g) => g.text)).toEqual(
      expect.arrayContaining(["They ask for a degree; your profile does not list one", "A more senior title than you have held"]),
    );
    // Not shown: a job you have nothing for, and a job abroad.
    expect(byTitle["Registered Nurse|Example Health"]).toBeUndefined();
    expect(found.filter((j) => j.title === "IT Support Technician")).toHaveLength(1); // the London one is left out
  });

  it("hide and save are kept when you search again; a closed job is not offered again", async () => {
    const me = await jordan("keep@example.test");
    await call("POST", "/api/jobs/search", me);
    const [a, b] = await jobs(me);
    await call("POST", `/api/jobs/matches/${a!.id}/status`, me, { status: "hidden" });
    await call("POST", `/api/jobs/matches/${b!.id}/status`, me, { status: "saved" });
    await call("POST", "/api/jobs/search", me);
    const after = await jobs(me);
    expect(after.map((j) => j.id)).not.toContain(a!.id);
    expect(after.find((j) => j.id === b!.id)?.status).toBe("saved");

    // The employer takes the desktop support job down: it closes, and is not suggested again.
    greenhouse = { jobs: GREENHOUSE.jobs.filter((j) => j.id !== 105) };
    const [board] = (await db.pg.query<{ id: string }>("SELECT id FROM job_boards WHERE token = 'examplehealth'")).rows;
    await db.pg.query("UPDATE job_boards SET last_fetched_at = now() - interval '2 days' WHERE id = $1", [board!.id]);
    await call("POST", "/api/jobs/search", me);
    for (let i = 0; i < 100 && ((await call("GET", "/api/jobs/overview", me)).json() as { checking: boolean }).checking; i++) await new Promise((r) => setTimeout(r, 20));
    await call("POST", "/api/jobs/search", me);
    expect((await db.pg.query("SELECT closed_at FROM job_postings WHERE external_id = '105'")).rows[0]).toMatchObject({ closed_at: expect.any(Date) });
    expect((await jobs(me)).some((j) => j.title === "Desktop Support Specialist" && j.status === "new")).toBe(false);
    greenhouse = GREENHOUSE;
  });

  it("[T11] paste any job's text, or a Greenhouse, Lever or Ashby job link; other links are refused without being fetched", async () => {
    const me = await jordan("paste@example.test");
    const text = await call("POST", "/api/jobs/paste", me, {
      title: "Help Desk Technician",
      company: "Example County Library",
      location: "Dayton, OH",
      text: "Requirements\n- 1+ years of help desk experience\n- Windows 11\n- Friendly with the public",
      url: "https://example.test/jobs/1",
    });
    expect(text.statusCode).toBe(201);
    const { postingId } = text.json() as { postingId: string };
    const saved = await jobs(me, "?saved=1");
    expect(saved.find((j) => j.postingId === postingId)).toMatchObject({ company: "Example County Library", status: "saved" });

    calls = [];
    const link = await call("POST", "/api/jobs/paste", me, { url: "https://jobs.lever.co/examplefield/aaaa-1111" });
    expect(link.statusCode).toBe(201);
    expect(calls.every((u) => u.startsWith("https://api.lever.co/v0/postings/examplefield"))).toBe(true);

    calls = [];
    const other = await call("POST", "/api/jobs/paste", me, { url: "http://169.254.169.254/latest/meta-data" });
    expect(other.statusCode).toBe(422);
    expect(calls).toEqual([]);
  });

  it("a pasted job is private: nobody else can see, find or delete it", async () => {
    const owner = await jordan("private-owner@example.test");
    const { postingId } = (
      await call("POST", "/api/jobs/paste", owner, { title: "Secret Job", company: "Example Private", text: "Requirements\n- Windows 11 and Active Directory experience" })
    ).json() as { postingId: string };
    const other = await jordan("private-other@example.test");
    expect((await call("GET", `/api/jobs/postings/${postingId}`, other)).statusCode).toBe(404);
    expect((await call("DELETE", `/api/jobs/postings/${postingId}`, other)).statusCode).toBe(404);
    await call("POST", "/api/jobs/search", other);
    expect((await jobs(other)).some((j) => j.title === "Secret Job")).toBe(false);
    expect((await call("DELETE", `/api/jobs/postings/${postingId}`, owner)).statusCode).toBe(200);
  });

  it("follow an employer by pasting its careers link; a board that does not exist is refused", async () => {
    const me = await jordan("follow@example.test");
    const ok = await call("POST", "/api/jobs/employers", me, { url: "https://jobs.lever.co/examplefield" });
    expect(ok.statusCode).toBe(200);
    const list = ((await call("GET", "/api/jobs/employers", me)).json() as { employers: { name: string }[] }).employers;
    expect(list.map((e) => e.name)).toContain("Examplefield");
    const missing = await call("POST", "/api/jobs/employers", me, { url: "https://jobs.lever.co/nosuchboard" });
    expect(missing.statusCode).toBe(422);
    expect((await call("POST", "/api/jobs/employers", me, { url: "https://www.indeed.com/cmp/Example" })).statusCode).toBe(422);
    // Someone else does not see the employer this person added.
    const other = await signIn("follow-other@example.test");
    expect(((await call("GET", "/api/jobs/employers", other)).json() as { employers: { name: string }[] }).employers.map((e) => e.name)).not.toContain("Examplefield");
  });

  it("without a confirmed profile, search explains what to do first", async () => {
    const me = await signIn("empty-jobs@example.test");
    const r = await call("POST", "/api/jobs/search", me);
    expect(r.statusCode).toBe(409);
    expect((r.json() as { message: string }).message).toMatch(/Confirm at least one job/);
  });
});

describe("Private search filters", () => {
  it("persists exclusions, shows exact evidence and restores a saved job when filters change", async () => {
    const me = await jordan("filters@example.test");
    const other = await signIn("other-filter@example.test");
    const base = { titles: ["IT Support Technician"], location: "Fableville, CA", remoteOk: true, relocate: false };
    const filters = {
      ...base, homeState: "California", timeZone: "Pacific", minHourly: 24.25,
      maxAgeDays: 14, maxYearsRequired: 2, excludeIndustries: ["government"], excludeKeywords: ["overnight"],
    };
    expect((await call("PUT", "/api/jobs/preferences", me, filters)).statusCode).toBe(200);
    // A legacy client editing just titles and location must not clear advanced preferences.
    await call("PUT", "/api/jobs/preferences", me, base);
    const overview = async () => (await call("GET", "/api/jobs/overview", me)).json();
    expect((await overview()).preferences).toMatchObject({ ...filters, homeState: "CA" });
    const quote = "We are unable to work with candidates from the states of California and Alaska.";
    const pasted = await call("POST", "/api/jobs/paste", me, {
      title: "IT Support Technician", company: "Fictional Widgets", location: "Remote, United States",
      text: "Answer calls. ".repeat(650) + quote + " Pay is $52,000 - $68,000.",
    });
    expect(pasted.statusCode).toBe(201);
    const { postingId } = pasted.json();
    const search = async () => {
      const response = await call("POST", "/api/jobs/search", me);
      expect(response.statusCode).toBe(200);
    };
    await search();
    expect((await jobs(me)).some(j => j.postingId === postingId)).toBe(false);
    expect((await jobs(me, "?saved=1")).some(j => j.postingId === postingId)).toBe(false);
    const filtered = await jobs(me, "?filtered=1");
    expect((await overview()).filteredCount).toBe(filtered.length);
    const hidden = filtered.find(j => j.postingId === postingId);
    expect(hidden).toMatchObject({ filtered: true, hourlyPay: "$25.00 to $32.69/hr" });
    expect(hidden?.gaps.some(g => g.text.includes(quote))).toBe(true);
    expect(await jobs(other, "?filtered=1")).toEqual([]);
    await call("PUT", "/api/jobs/preferences", me, { ...filters, homeState: "NY" });
    await search();
    expect((await jobs(me, "?saved=1")).find(j => j.postingId === postingId)).toMatchObject({ filtered: false });
  });

  it("rejects invalid filter values", async () => {
    const me = await signIn("bounds@example.test");
    const base = { titles: [], location: null, remoteOk: true, relocate: false };
    for (const fields of [{ maxAgeDays: 0 }, { minHourly: -1 }, { maxYearsRequired: -2 }, { timeZone: "fake" }, { excludeIndustries: ["unknown"] }]) {
      expect((await call("PUT", "/api/jobs/preferences", me, { ...base, ...fields })).statusCode).toBe(400);
    }
  });
});
