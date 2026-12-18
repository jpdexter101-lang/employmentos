import { checkLetter, coverLetterTask, normalise, runTask, type ActionLogger, type AiProvider, type LetterInput } from "@eos/ai";
import { schema, withUser, type DatabaseHandle } from "@eos/db";
import { and, count, eq, gte } from "drizzle-orm";
import { requirementLines, words } from "../jobs/match.ts";
import { loadConfirmed, yearsOfExperience, type ConfirmedProfile, type ResumeLine } from "../resume/build.ts";
import { MAKEOVERS_PER_HOUR, type ResumeMaker } from "../resume/maker.ts";

const { agentActions, applications, jobMatches, jobPostings, resumeVersions } = schema;
type Answer = schema.PreparedAnswer;
type Posting = typeof jobPostings.$inferSelect;

/** The person's lines, most relevant to this post first: by shared words with what the post asks for. */
export function rankLines(lines: string[], postText: string): string[] {
  const reqWords = new Set(words(requirementLines(postText).join(" ") || postText.slice(0, 6000)).filter((w) => w.length > 3));
  return lines
    .map((text, i) => ({ text, i, score: words(text).filter((w) => reqWords.has(w)).length }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((x) => x.text);
}

/**
 * A plain, honest letter built by code from the person's own lines. Used when
 * AI is off, or when the AI letter did not survive the truth check.
 */
export function templateLetter(input: LetterInput): string[] {
  // Plain statements of fact only: no claims about fit that the person has not made.
  const first = input.history[0]
    ? `I am applying for the ${input.job.title} role at ${input.job.company}. My most recent role is ${input.history[0]}.`
    : `I am applying for the ${input.job.title} role at ${input.job.company}.`;
  const top = input.lines.slice(0, 3).map((l) => l.text.replace(/[.;]\s*$/, ""));
  const paragraphs = [first];
  if (top.length) paragraphs.push(`Some of my recent work: ${top.map((t, i) => (i === 0 || /^.[A-Z0-9]/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1))).join("; ")}.`);
  const post = normalise(input.job.text);
  const shared = [...input.skills, ...input.certifications].filter((s) => post.includes(normalise(s)));
  if (shared.length) paragraphs.push(`I also bring ${shared.length === 1 ? shared[0] : `${shared.slice(0, -1).join(", ")} and ${shared[shared.length - 1]}`}, which your post mentions.`);
  paragraphs.push("I would welcome the chance to talk about how I can help. Thank you for your time.");
  return paragraphs;
}

/** Ready-made answers to the questions most application forms ask. Sensitive ones are always left to the person. */
export function buildAnswers(p: ConfirmedProfile, years: number | null, topLines: string[], posting: Pick<Posting, "title" | "company">): Answer[] {
  const latest = p.jobs[0];
  const edu = p.education.find((e) => e.status === "completed") ?? p.education[0];
  const out: Answer[] = [
    { question: "Full name", answer: p.contact.name, kind: "factual" },
    { question: "Email", answer: p.contact.email, kind: "factual" },
    { question: "Phone", answer: p.contact.phone, kind: "factual" },
    { question: "City and state", answer: [p.contact.city, p.contact.region].filter(Boolean).join(", ") || null, kind: "factual" },
    { question: "Current or most recent job title", answer: latest?.title ?? null, kind: "factual" },
    { question: "Current or most recent employer", answer: latest?.employer ?? null, kind: "factual" },
    { question: "Years of experience", answer: years !== null ? String(years) : null, kind: "factual", note: "Worked out from the dates on your profile." },
    {
      question: "Highest education",
      answer: edu ? [edu.credential, edu.institution].filter(Boolean).join(", ") + (edu.status === "in_progress" ? " (in progress)" : "") : null,
      kind: "factual",
    },
    { question: "Certifications", answer: p.certifications.map((c) => c.name).join(", ") || null, kind: "factual" },
    { question: "LinkedIn or website", answer: p.contact.links[0] ?? null, kind: "factual" },
    {
      question: "Tell us about your relevant experience",
      answer: topLines.length ? topLines.slice(0, 3).map((l) => `- ${l}`).join("\n") : null,
      kind: "narrative",
      note: "Your own lines that best match this job. Edit as you like before pasting.",
    },
    {
      question: `Why do you want to work at ${posting.company}?`,
      answer: null,
      kind: "narrative",
      note: "Best in your own words: one or two honest sentences about what draws you to this job.",
    },
    { question: "Are you legally allowed to work in this country?", answer: null, kind: "sensitive", note: "Only you can answer this. We never fill it in." },
    { question: "Will you need visa sponsorship?", answer: null, kind: "sensitive", note: "Only you can answer this. We never fill it in." },
    { question: "Pay you are looking for", answer: null, kind: "sensitive", note: "Your call. Many people give a range, or write that it is open." },
    {
      question: "Gender, race, veteran and disability questions",
      answer: null,
      kind: "sensitive",
      note: "These are voluntary. You can choose not to answer. We never fill them in.",
    },
  ];
  // Leave out factual rows with nothing to show, except name and email, which every form asks for.
  return out.filter((a) => a.kind !== "factual" || a.answer || a.question === "Full name" || a.question === "Email");
}

export interface KitMakerOptions {
  db: DatabaseHandle;
  ai: AiProvider;
  maker: ResumeMaker;
  log: ActionLogger;
  now?: () => Date;
}

/** Prepares an application kit in the background: tailored resume, then letter and answers. */
export function createKitMaker(opts: KitMakerOptions) {
  const setApp = (userId: string, id: string, values: Partial<typeof applications.$inferInsert>) =>
    withUser(opts.db, userId, (tx) => tx.update(applications).set({ ...values, updatedAt: new Date() }).where(eq(applications.id, id)));

  async function prepare(userId: string, applicationId: string): Promise<void> {
    try {
      const start = await withUser(opts.db, userId, async (tx) => {
        const [app] = await tx.select().from(applications).where(eq(applications.id, applicationId));
        if (!app || app.status === "applied") return null;
        const [posting] = await tx.select().from(jobPostings).where(eq(jobPostings.id, app.postingId));
        if (!posting) return null;
        const [v] = await tx
          .insert(resumeVersions)
          .values({ userId, kind: "tailored", jobId: posting.id, target: posting.title.slice(0, 200) })
          .returning({ id: resumeVersions.id });
        await tx.update(applications).set({ status: "preparing", resumeVersionId: v!.id, message: null, updatedAt: new Date() }).where(eq(applications.id, app.id));
        await tx.update(jobMatches).set({ status: "preparing" }).where(eq(jobMatches.postingId, posting.id));
        return { posting, versionId: v!.id };
      });
      if (!start) return;
      const { posting, versionId } = start;

      await opts.maker.make({ userId, versionId, jobPost: { title: posting.title, company: posting.company, text: posting.description } });

      await withUser(opts.db, userId, async (tx) => {
        const [v] = await tx.select().from(resumeVersions).where(eq(resumeVersions.id, versionId));
        if (!v || v.status === "failed") {
          await tx.update(applications).set({ status: "failed", message: v?.message ?? "The resume could not be made.", updatedAt: new Date() }).where(eq(applications.id, applicationId));
          return null;
        }
        return v;
      }).then(async (v) => {
        if (!v) return;
        const profile = await withUser(opts.db, userId, loadConfirmed);
        const years = yearsOfExperience(profile);
        const lines = rankLines((v.changes as ResumeLine[]).map((l) => l.text), posting.description);
        const input: LetterInput = {
          job: { title: posting.title, company: posting.company, text: posting.description },
          name: profile.contact.name ?? "",
          lines: lines.slice(0, 8).map((text, i) => ({ ref: `L${i + 1}`, text })),
          skills: profile.skills,
          certifications: profile.certifications.map((c) => c.name),
          currentTitle: profile.jobs[0]?.title ?? null,
          history: profile.jobs.map((j) => `${j.title} at ${j.employer}`),
          yearsOfExperience: years,
        };

        let letter: schema.Letter = { paragraphs: templateLetter(input), source: "template", dropped: 0 };
        if (opts.ai.configured) {
          const hourAgo = new Date((opts.now?.() ?? new Date()).getTime() - 60 * 60 * 1000);
          const [used] = await withUser(opts.db, userId, (tx) =>
            tx.select({ n: count() }).from(agentActions).where(and(eq(agentActions.task, coverLetterTask.name), gte(agentActions.createdAt, hourAgo))),
          );
          if ((used?.n ?? 0) < MAKEOVERS_PER_HOUR) {
            const res = await runTask(opts.ai, coverLetterTask, input, { userId, log: opts.log });
            if (res.ok) {
              const checked = checkLetter(input, res.output);
              // A letter cut down to almost nothing is worse than the plain one.
              if (checked.paragraphs.length >= 2) letter = { paragraphs: checked.paragraphs, source: "ai", dropped: checked.dropped.length };
            }
          }
        }
        const answers = buildAnswers(profile, years, lines, posting);
        await setApp(userId, applicationId, {
          status: "ready",
          letter,
          answers,
          message:
            letter.source === "template" && !opts.ai.configured
              ? "Ready. AI is not connected on this server, so the cover letter is a plain one built from your own lines."
              : "Ready. Check the resume, the letter and the answers, then apply on the employer's site.",
        });
      });
    } catch (err) {
      await setApp(userId, applicationId, { status: "failed", message: "Something went wrong preparing this application. Try again." }).catch(() => undefined);
      const e = err as { name?: string; code?: string; cause?: { code?: string } };
      console.error(`application kit failed: ${e.name ?? "Error"} ${e.code ?? e.cause?.code ?? ""}`.trim());
    }
  }

  return {
    prepare,
    async recover(): Promise<void> {
      await opts.db.system
        .update(applications)
        .set({ status: "failed", message: "This was interrupted. Press Prepare again.", updatedAt: new Date() })
        .where(eq(applications.status, "preparing"));
    },
  };
}

export type KitMaker = ReturnType<typeof createKitMaker>;
