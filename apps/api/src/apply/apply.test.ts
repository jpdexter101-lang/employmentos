import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkLetter, createClaudeProvider, type AiProvider, type LetterInput } from "@eos/ai";
import { openDatabase, type DatabaseHandle } from "@eos/db";
import { documentText } from "@eos/documents";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SESSION_COOKIE } from "../auth/routes.ts";
import { createSampleProvider, sampleFiles } from "../extraction/samples.ts";
import { createSamplePolishProvider } from "../resume/samples.ts";
import { buildServer } from "../server.ts";
import { createDiskStore } from "../uploads/store.ts";
import { buildAnswers, rankLines, templateLetter } from "./kit.ts";

const POST = [
  "Example County Library is hiring a Help Desk Technician.",
  "What you'll need",
  "- 1+ years of help desk experience",
  "- Windows 11 and Active Directory",
  "- Setting up laptops for staff",
  "- Salesforce administration",
].join("\n");

const letterInput: LetterInput = {
  job: { title: "Help Desk Technician", company: "Example County Library", text: POST },
  name: "Jordan Rivera",
  lines: [
    { ref: "L1", text: "Image, configure and hand over laptops for new staff" },
    { ref: "L2", text: "Resolve about 25 help desk tickets a day across 3 clinics" },
  ],
  skills: ["Windows 11", "Active Directory"],
  certifications: ["CompTIA A+"],
  currentTitle: "IT Support Technician",
  history: ["IT Support Technician at Example Health Partners"],
  yearsOfExperience: 7,
};

describe("[T12] the cover letter never borrows the job post's requirements", () => {
  it("removes sentences that claim tools, numbers or rank the person never stated; keeps the rest", () => {
    const r = checkLetter(letterInput, {
      paragraphs: [
        { text: "I am applying for the Help Desk Technician role at Example County Library. At Example Health Partners I resolve about 25 help desk tickets a day.", from: ["L2"] },
        { text: "I also administer Salesforce for 40 users. I set up laptops for new staff.", from: ["L1"] },
        { text: "As a senior technician, I would bring calm support to your team.", from: [] },
      ],
    });
    expect(r.paragraphs).toEqual([
      "I am applying for the Help Desk Technician role at Example County Library. At Example Health Partners I resolve about 25 help desk tickets a day.",
      "I set up laptops for new staff.",
    ]);
    expect(r.dropped.map((d) => d.reason)).toEqual(['the number 40 is not in your lines', '"senior" claims more than your lines say']);
  });

  it("the plain letter states only facts from the person's own lines", () => {
    const text = templateLetter(letterInput).join("\n");
    expect(text).toContain("I am applying for the Help Desk Technician role at Example County Library.");
    expect(text).toContain("My most recent role is IT Support Technician at Example Health Partners.");
    expect(text).toContain("Image, configure and hand over laptops for new staff; resolve about 25 help desk tickets");
    expect(text).toContain("I also bring Windows 11 and Active Directory, which your post mentions.");
    expect(text).not.toMatch(/Salesforce|CompTIA/); // CompTIA is real, but the post does not ask for it
  });

  it("puts the lines that match the post first", () => {
    expect(rankLines(["Trained 6 new hires on the scanner system", "Image and set up laptops for new staff"], POST)[0]).toBe("Image and set up laptops for new staff");
  });

  it("prepared answers never fill in work permits, sponsorship, pay or demographics", () => {
    const answers = buildAnswers(
      { contact: { name: "Jordan Rivera", email: "j@example.test", phone: null, city: "Dayton", region: "OH", links: [] }, jobs: [], generalFacts: [], education: [], skills: [], certifications: [], projects: [] },
      7,
      ["Line one"],
      { title: "Help Desk Technician", company: "Example County Library" },
    );
    const sensitive = answers.filter((a) => a.kind === "sensitive");
    expect(sensitive.map((a) => a.question)).toEqual([
      "Are you legally allowed to work in this country?",
      "Will you need visa sponsorship?",
      "Pay you are looking for",
      "Gender, race, veteran and disability questions",
    ]);
    expect(sensitive.every((a) => a.answer === null)).toBe(true);
    expect(answers.find((a) => a.question === "City and state")?.answer).toBe("Dayton, OH");
  });
});

// ---- The whole kit, through the API ----

const ORIGIN = "http://127.0.0.1:7815";
const HOST = "127.0.0.1:7815";
let db: DatabaseHandle;
let dir: string;
let app: Awaited<ReturnType<typeof buildServer>>;
const json = { "content-type": "application/json", host: HOST, origin: ORIGIN };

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
  dir = await mkdtemp(join(tmpdir(), "eos-apply-"));
  app = await server(createClaudeProvider({ env: {} }));
});
afterAll(async () => {
  await app?.close();
  await db?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

async function signIn(a: typeof app, email: string): Promise<string> {
  await a.inject({ method: "POST", url: "/api/auth/email-link", headers: json, payload: JSON.stringify({ email }) });
  const out = (await a.inject({ method: "GET", url: "/api/dev/outbox" })).json() as { emails: { toAddress: string; link: string }[] };
  const token = new URL(out.emails.find((e) => e.toAddress === email)!.link).hash.replace("#token=", "");
  const res = await a.inject({ method: "POST", url: "/api/auth/verify", headers: json, payload: JSON.stringify({ token }) });
  return res.cookies.find((c) => c.name === SESSION_COOKIE)!.value;
}
const call = (a: typeof app, method: "GET" | "POST" | "PUT" | "DELETE", url: string, cookie: string, body?: unknown) =>
  a.inject({
    method,
    url,
    headers: method === "GET" || method === "DELETE" ? { host: HOST, origin: ORIGIN } : json,
    cookies: { [SESSION_COOKIE]: cookie },
    ...(method === "GET" || method === "DELETE" ? {} : { payload: JSON.stringify(body ?? {}) }),
  });

/** Jordan's sample resume, read and confirmed, plus one pasted job. */
async function ready(a: typeof app, email: string): Promise<{ me: string; postingId: string }> {
  const me = await signIn(a, email);
  const f = sampleFiles().find((x) => x.id === "jordan")!;
  await a.inject({
    method: "POST",
    url: "/api/uploads",
    headers: { "content-type": "application/octet-stream", "x-eos-upload": "1", "x-file-name": f.fileName, host: HOST, origin: ORIGIN },
    payload: f.data,
    cookies: { [SESSION_COOKIE]: me },
  });
  for (let i = 0; i < 200 && ((await call(a, "GET", "/api/profile/pending", me)).json() as { pending: number }).pending === 0; i++) await new Promise((r) => setTimeout(r, 20));
  await call(a, "POST", "/api/profile/confirm-all", me);
  const { postingId } = (await call(a, "POST", "/api/jobs/paste", me, { title: "Help Desk Technician", company: "Example County Library", location: "Dayton, OH", text: POST })).json() as { postingId: string };
  return { me, postingId };
}

interface Application {
  id: string;
  status: string;
  message: string;
  resumeVersionId: string;
  letter: { paragraphs: string[]; source: string; dropped: number } | null;
  answers: { question: string; answer: string | null; kind: string }[];
  appliedAt: string | null;
  posting: { title: string; company: string };
}
async function prepare(a: typeof app, me: string, postingId: string): Promise<Application> {
  const res = await call(a, "POST", "/api/applications", me, { postingId });
  expect(res.statusCode).toBe(202);
  const { id } = res.json() as { id: string };
  for (let i = 0; i < 300; i++) {
    const r = (await call(a, "GET", `/api/applications/${id}`, me)).json() as { application: Application };
    if (r.application.status !== "preparing") return r.application;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("never ready");
}

describe("[T12] application kit", () => {
  it("prepares a tailored resume, a letter and answers; applying freezes what was sent", async () => {
    const { me, postingId } = await ready(app, "kit@example.test");
    const kit = await prepare(app, me, postingId);
    expect(kit.status).toBe("ready");
    expect(kit.message).toMatch(/AI is not connected/);
    expect(kit.letter?.source).toBe("template");
    expect(kit.letter?.paragraphs[0]).toBe("I am applying for the Help Desk Technician role at Example County Library. My most recent role is IT Support Technician at Example Health Partners.");
    expect(kit.answers.find((x) => x.question === "Full name")?.answer).toBe("Jordan Rivera");

    const v = ((await call(app, "GET", `/api/resumes/${kit.resumeVersionId}`, me)).json() as { resume: { kind: string; status: string; doc: { name: string } } }).resume;
    expect(v).toMatchObject({ kind: "tailored", status: "draft" });
    // The headline stays one of the person's own titles, never the post's title (security review finding 2).
    expect((v.doc as unknown as { headline: string }).headline).toBe("IT Support Technician");

    // Edit the letter, download it.
    expect((await call(app, "PUT", `/api/applications/${kit.id}/letter`, me, { paragraphs: ["My own first line.", "My own close."] })).statusCode).toBe(200);
    const docx = await call(app, "GET", `/api/applications/${kit.id}/letter?format=docx`, me);
    const text = await documentText("docx", docx.rawPayload);
    expect(text).toContain("Dear Example County Library hiring team,");
    expect(text).toContain("My own first line.");
    expect(docx.headers["content-disposition"]).toContain("Jordan Rivera Cover letter");

    // Applied: the resume is frozen, and nothing can change any more.
    expect((await call(app, "POST", `/api/applications/${kit.id}/applied`, me)).statusCode).toBe(200);
    const after = ((await call(app, "GET", `/api/resumes/${kit.resumeVersionId}`, me)).json() as { resume: { status: string } }).resume;
    expect(after.status).toBe("approved");
    expect((await call(app, "PUT", `/api/applications/${kit.id}/letter`, me, { paragraphs: ["Changed later"] })).statusCode).toBe(409);
    expect((await call(app, "POST", `/api/applications/${kit.id}/remake`, me)).statusCode).toBe(409);
    expect(((await call(app, "GET", "/api/applications", me)).json() as { applications: { status: string }[] }).applications[0]!.status).toBe("applied");
  });

  it("with AI on: the tailored resume and letter both pass the truth check before anyone sees them", async () => {
    const reading = await createSampleProvider();
    const polish = createSamplePolishProvider();
    const a = await server({
      name: "claude",
      configured: true,
      complete: async (task, input) => {
        if (task.name === "polish_resume") return polish.complete(task, input);
        if (task.name === "cover_letter") {
          return {
            output: {
              paragraphs: [
                { text: "I am applying for the Help Desk Technician role at Example County Library.", from: [] },
                { text: "I resolve about 25 help desk tickets a day across 3 clinics. I also run Salesforce for the whole company.", from: ["L1", "L2"] },
                { text: "I would welcome a conversation.", from: [] },
              ],
            },
            model: "claude-sonnet-5-5",
            usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
          };
        }
        return reading.complete(task, input);
      },
    });
    try {
      const { me, postingId } = await ready(a, "kit-ai@example.test");
      const kit = await prepare(a, me, postingId);
      expect(kit.letter?.source).toBe("ai");
      expect(kit.letter?.dropped).toBe(1);
      expect(kit.letter?.paragraphs.join(" ")).not.toContain("Salesforce");
      expect(kit.letter?.paragraphs).toContain("I resolve about 25 help desk tickets a day across 3 clinics.");
    } finally {
      await a.close();
    }
  });

  it("nobody else can open your application, or start one on a job you pasted", async () => {
    const { me, postingId } = await ready(app, "kit-owner@example.test");
    const kit = await prepare(app, me, postingId);
    const other = await signIn(app, "kit-other@example.test");
    expect((await call(app, "GET", `/api/applications/${kit.id}`, other)).statusCode).toBe(404);
    expect((await call(app, "GET", `/api/applications/${kit.id}/letter?format=pdf`, other)).statusCode).toBe(404);
    expect((await call(app, "POST", `/api/applications/${kit.id}/applied`, other)).statusCode).toBe(404);
    expect((await call(app, "POST", "/api/applications", other, { postingId })).statusCode).toBe(404);
  });
});
