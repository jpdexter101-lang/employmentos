import { createHash } from "node:crypto";
import type { CheckedPolish, PolishInput } from "@eos/ai";
import { schema, type UserTx } from "@eos/db";
import type { ResumeDoc, ResumeEntry, ResumeSection } from "@eos/documents";
import { asc, desc, eq } from "drizzle-orm";
import { newestFirst } from "../profile/routes.ts";

const { certifications, educationRecords, employmentRecords, profileContact, profileFacts, profileSnapshots, projects, skills } = schema;
type Job = typeof employmentRecords.$inferSelect;
type Fact = typeof profileFacts.$inferSelect;

/**
 * Everything the person has confirmed, and nothing else. Only this reaches a
 * resume: suggestions still waiting for review never do.
 */
export interface ConfirmedProfile {
  contact: { name: string | null; email: string | null; phone: string | null; city: string | null; region: string | null; links: string[] };
  jobs: (Pick<Job, "id" | "employer" | "title" | "location" | "experienceKind" | "startYear" | "startMonth" | "endYear" | "endMonth" | "isCurrent"> & {
    facts: Pick<Fact, "id" | "text">[];
  })[];
  generalFacts: Pick<Fact, "id" | "text">[];
  education: { institution: string; credential: string | null; fieldOfStudy: string | null; status: string; completionYear: number | null }[];
  skills: string[];
  certifications: { name: string; issuer: string | null; issueYear: number | null }[];
  projects: { name: string; description: string | null }[];
}

export async function loadConfirmed(tx: UserTx): Promise<ConfirmedProfile> {
  const ok = "user_confirmed" as const;
  const [contact] = await tx.select().from(profileContact);
  const jobs = (await tx.select().from(employmentRecords).where(eq(employmentRecords.reviewStatus, ok))).sort(newestFirst);
  const facts = await tx.select().from(profileFacts).where(eq(profileFacts.status, ok)).orderBy(asc(profileFacts.createdAt));
  return {
    contact: {
      name: contact?.preferredName || contact?.legalName || null,
      email: contact?.emails[0] ?? null,
      phone: contact?.phones[0] ?? null,
      city: contact?.city ?? null,
      region: contact?.region ?? null,
      links: (contact?.links ?? []).map((l) => l.url),
    },
    jobs: jobs.map((j) => ({
      id: j.id,
      employer: j.employer,
      title: j.title,
      location: j.location,
      experienceKind: j.experienceKind,
      startYear: j.startYear,
      startMonth: j.startMonth,
      endYear: j.endYear,
      endMonth: j.endMonth,
      isCurrent: j.isCurrent,
      facts: facts.filter((f) => f.ownerType === "employment" && f.ownerId === j.id).map((f) => ({ id: f.id, text: f.text })),
    })),
    generalFacts: facts.filter((f) => f.ownerType === "general").map((f) => ({ id: f.id, text: f.text })),
    education: (await tx.select().from(educationRecords).where(eq(educationRecords.reviewStatus, ok)).orderBy(asc(educationRecords.sortOrder))).map((e) => ({
      institution: e.institution,
      credential: e.credential,
      fieldOfStudy: e.fieldOfStudy,
      status: e.status,
      completionYear: e.completionYear,
    })),
    skills: (await tx.select().from(skills).where(eq(skills.reviewStatus, ok)).orderBy(asc(skills.createdAt))).map((s) => s.name),
    certifications: (await tx.select().from(certifications).where(eq(certifications.reviewStatus, ok)).orderBy(asc(certifications.createdAt))).map((c) => ({
      name: c.name,
      issuer: c.issuer,
      issueYear: c.issueYear,
    })),
    projects: (await tx.select().from(projects).where(eq(projects.reviewStatus, ok)).orderBy(asc(projects.createdAt))).map((p) => ({
      name: p.name,
      description: p.description,
    })),
  };
}

/** Save the confirmed profile as an append-only snapshot, reusing the last one if nothing changed. */
export async function snapshot(tx: UserTx, userId: string, profile: ConfirmedProfile): Promise<string> {
  const content = JSON.stringify(profile);
  const sha256 = createHash("sha256").update(content).digest("hex");
  const [last] = await tx.select().from(profileSnapshots).orderBy(desc(profileSnapshots.version)).limit(1);
  if (last && last.sha256 === sha256) return last.id;
  const [row] = await tx
    .insert(profileSnapshots)
    .values({ userId, version: (last?.version ?? 0) + 1, content: JSON.parse(content), sha256 })
    .returning({ id: profileSnapshots.id });
  return row!.id;
}

export function hasEnough(p: ConfirmedProfile): boolean {
  return p.jobs.length + p.education.length + p.projects.length > 0;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const when = (y: number | null, m: number | null) => (y === null ? null : m ? `${MONTHS[m - 1]} ${y}` : String(y));

export function dateRange(j: { startYear: number | null; startMonth: number | null; endYear: number | null; endMonth: number | null; isCurrent: boolean }): string | null {
  const start = when(j.startYear, j.startMonth);
  const end = j.isCurrent ? "Present" : when(j.endYear, j.endMonth);
  if (start && end) return start === end ? start : `${start} - ${end}`;
  if (start) return start;
  if (end) return end === "Present" ? "Present" : end;
  return null;
}

/**
 * Years of paid work, from the dates alone, with overlaps counted once. The AI
 * is given this number and may not state any other.
 */
export function yearsOfExperience(p: ConfirmedProfile, now = new Date()): number | null {
  const spans = p.jobs
    .filter((j) => j.experienceKind === "professional" && j.startYear !== null)
    .map((j) => {
      const start = j.startYear! * 12 + (j.startMonth ?? 1) - 1;
      const end = j.isCurrent ? now.getFullYear() * 12 + now.getMonth() : j.endYear !== null ? j.endYear * 12 + (j.endMonth ?? 12) - 1 : null;
      return end === null ? null : ([start, end] as const);
    })
    .filter((s): s is readonly [number, number] => s !== null && s[1] >= s[0])
    .sort((a, b) => a[0] - b[0]);
  let months = 0;
  let cur: [number, number] | null = null;
  for (const [s, e] of spans) {
    if (cur && s <= cur[1]) cur[1] = Math.max(cur[1], e);
    else {
      if (cur) months += cur[1] - cur[0];
      cur = [s, e];
    }
  }
  if (cur) months += cur[1] - cur[0];
  const years = Math.floor(months / 12);
  return years >= 1 ? years : null;
}

const KIND_WORDS: Record<string, string> = {
  professional: "paid work",
  volunteer: "volunteer",
  academic: "school",
  personal_project: "personal project",
  self_taught: "self-taught",
};

/** The makeover's input: short references instead of ids, so ids never reach the AI. */
export function polishInput(p: ConfirmedProfile, target: string | null, jobPost: PolishInput["jobPost"] = null) {
  const refs = new Map<string, { factId?: string; jobId?: string }>();
  const input: PolishInput = {
    target,
    yearsOfExperience: yearsOfExperience(p),
    jobPost,
    jobs: p.jobs.map((j, i) => {
      const ref = `J${i + 1}`;
      refs.set(ref, { jobId: j.id });
      return {
        ref,
        title: j.title,
        employer: j.employer,
        kind: KIND_WORDS[j.experienceKind] ?? j.experienceKind,
        dates: dateRange(j) ?? "dates not given",
        isCurrent: j.isCurrent,
        facts: j.facts.map((f, k) => {
          refs.set(`${ref}.${k + 1}`, { factId: f.id, jobId: j.id });
          return { ref: `${ref}.${k + 1}`, text: f.text };
        }),
      };
    }),
    generalFacts: p.generalFacts.map((f, k) => {
      refs.set(`G${k + 1}`, { factId: f.id });
      return { ref: `G${k + 1}`, text: f.text };
    }),
    skills: p.skills,
    education: p.education.map((e) => [e.credential, e.fieldOfStudy, e.institution].filter(Boolean).join(", ")),
    certifications: p.certifications.map((c) => c.name),
  };
  return { input, refs };
}

/** One bullet as stored with a version, so the screen can show before and after. */
export interface ResumeLine {
  section: number;
  entry: number;
  bullet: number;
  /** The person's own confirmed wording this line is based on. */
  original: string;
  text: string;
  rewritten: boolean;
  factIds: string[];
}

export interface ResumeQuestion {
  question: string;
  /** What the question is about, in the person's words: a line, or a job. */
  about: string;
  factId: string | null;
  jobId: string | null;
}

const place = (j: ConfirmedProfile["jobs"][number]) => [j.employer, j.location].filter(Boolean).join(", ");

/** Turn the checked makeover into the finished resume plus its line-by-line record. */
export function buildResume(p: ConfirmedProfile, input: PolishInput, refs: Map<string, { factId?: string; jobId?: string }>, checked: CheckedPolish) {
  const factText = new Map<string, string>();
  for (const j of input.jobs) for (const f of j.facts) factText.set(f.ref, f.text);
  for (const f of input.generalFacts) factText.set(f.ref, f.text);

  const sections: ResumeSection[] = [];
  const lines: ResumeLine[] = [];
  const groups: [string, (k: string) => boolean][] = [
    ["Experience", (k) => k === "professional"],
    ["Volunteer experience", (k) => k === "volunteer"],
    ["Projects and other experience", (k) => k !== "professional" && k !== "volunteer"],
  ];
  for (const [title, match] of groups) {
    const entries: ResumeEntry[] = [];
    p.jobs.forEach((j, i) => {
      if (!match(j.experienceKind)) return;
      const bullets = checked.jobs[i]?.bullets ?? [];
      const sectionIndex = sections.length;
      bullets.forEach((b, k) =>
        lines.push({
          section: sectionIndex,
          entry: entries.length,
          bullet: k,
          original: b.from.map((r) => factText.get(r) ?? "").join(" "),
          text: b.text,
          rewritten: b.rewritten,
          factIds: b.from.map((r) => refs.get(r)?.factId).filter((x): x is string => !!x),
        }),
      );
      entries.push({ heading: j.title, sub: place(j) || null, dates: dateRange(j), bullets: bullets.map((b) => b.text) });
    });
    if (title === "Projects and other experience") {
      for (const pr of p.projects) entries.push({ heading: pr.name, sub: null, dates: null, bullets: pr.description ? [pr.description] : [] });
    }
    if (entries.length) sections.push({ kind: "entries", title, entries });
  }
  if (checked.skillGroups.length) {
    sections.splice(Math.min(1, sections.length), 0, { kind: "skills", title: "Skills", groups: checked.skillGroups });
    // Lines recorded for sections after the inserted Skills section move down by one.
    for (const l of lines) if (l.section >= 1) l.section += 1;
  }
  if (p.education.length) {
    sections.push({
      kind: "entries",
      title: "Education",
      entries: p.education.map((e) => ({
        heading: e.credential ? [e.credential, e.fieldOfStudy].filter(Boolean).join(", ") : e.institution,
        sub: e.credential ? e.institution : e.fieldOfStudy,
        dates: e.status === "in_progress" ? "In progress" : e.completionYear ? String(e.completionYear) : null,
        bullets: [],
      })),
    });
  }
  if (p.certifications.length) {
    sections.push({
      kind: "lines",
      title: "Certifications",
      lines: p.certifications.map((c) => [c.name, c.issuer].filter(Boolean).join(", ") + (c.issueYear ? ` (${c.issueYear})` : "")),
    });
  }
  // Confirmed lines not tied to a job, and not already used in a bullet, are kept as highlights.
  const usedRefs = new Set(checked.jobs.flatMap((j) => j.bullets.flatMap((b) => b.from)));
  const highlights = input.generalFacts.filter((f) => !usedRefs.has(f.ref)).map((f) => f.text);
  if (highlights.length) sections.push({ kind: "lines", title: "Highlights", lines: highlights });
  const doc: ResumeDoc = {
    name: p.contact.name ?? "Your name",
    contact: [[p.contact.city, p.contact.region].filter(Boolean).join(", "), p.contact.email, p.contact.phone, ...p.contact.links].filter(
      (x): x is string => !!x,
    ),
    headline: checked.headline || null,
    summary: checked.summary,
    sections,
  };
  const questions: ResumeQuestion[] = checked.questions.map((q) => {
    const r = refs.get(q.ref);
    const job = p.jobs.find((j) => j.id === r?.jobId);
    return {
      question: q.question,
      about: r?.factId ? (factText.get(q.ref) ?? "") : job ? `${job.title} at ${job.employer}` : "",
      factId: r?.factId ?? null,
      jobId: r?.jobId ?? null,
    };
  });
  return { doc, lines, questions };
}

export function docSha(doc: ResumeDoc): string {
  return createHash("sha256").update(JSON.stringify(doc)).digest("hex");
}
