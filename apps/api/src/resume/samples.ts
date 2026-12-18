import { normalise, type AiProvider, type AiTask, type PolishedResume, type PolishInput, type ProviderResult } from "@eos/ai";

/**
 * Test Grounds only, used when no API key is set. Hand-written makeovers for
 * the two invented sample people. Any line it has no rewrite for is returned
 * in the person's own words, so for everyone else this gives a clean layout
 * with their wording unchanged. Results are labelled as samples on screen.
 */
const REWRITES: Record<string, string> = {
  "Resolve about 25 help desk tickets a day for 3 clinics": "Resolve about 25 help desk tickets a day across 3 clinics",
  "Image and set up laptops for new staff": "Image, configure and hand over laptops for new staff",
  "Trained 6 new hires on the scanner system": "Trained 6 new hires on the warehouse scanner system",
  "Kept the shift's handheld scanners working and reported faults": "Maintained the shift's handheld scanners and reported faults for repair",
  "Monthly payroll for 9 staff; vendor invoices in QuickBooks": "Run monthly payroll for 9 staff and process vendor invoices in QuickBooks",
  "Managed an annual budget of about $40,000 and gave monthly reports":
    "Managed an annual budget of about $40,000 and presented monthly reports",
};

const SUMMARIES: Record<string, string> = {
  "example health partners":
    "IT support technician with hands-on help desk, laptop setup and hardware repair experience across 3 clinics. CompTIA A+, with earlier warehouse experience training new hires.",
  "example bakery co":
    "Bookkeeper with payroll, accounts payable and QuickBooks experience, and volunteer treasurer for a school PTA with an annual budget of about $40,000.",
};

const QUESTIONS: Record<string, string> = {
  "Resolve about 25 help desk tickets a day for 3 clinics": "How quickly are most of these tickets solved, for example the same day?",
  "Image and set up laptops for new staff": "About how many laptops have you set up so far?",
  "Monthly payroll for 9 staff; vendor invoices in QuickBooks": "About how many vendor invoices do you process in a month?",
};

const SKILL_GROUPS: Record<string, string> = {
  "windows 11": "IT support",
  "active directory": "IT support",
  "ticketing systems": "IT support",
  "hardware repair": "IT support",
  forklift: "Warehouse",
  quickbooks: "Bookkeeping",
  excel: "Bookkeeping",
  payroll: "Bookkeeping",
  "accounts payable": "Bookkeeping",
};

const key = (s: string) => normalise(s).trim();
const rewrite = new Map(Object.entries(REWRITES).map(([k, v]) => [key(k), v]));
const asks = new Map(Object.entries(QUESTIONS).map(([k, v]) => [key(k), v]));

export function samplePolish(input: PolishInput): PolishedResume {
  const firstEmployer = key(input.jobs[0]?.employer ?? "");
  const questions: PolishedResume["questions"] = [];
  const jobs = input.jobs.map((j) => ({
    ref: j.ref,
    bullets: j.facts.map((f) => {
      const q = asks.get(key(f.text));
      if (q) questions.push({ ref: f.ref, question: q });
      return { text: rewrite.get(key(f.text)) ?? f.text, from: [f.ref] };
    }),
  }));
  for (const j of input.jobs) {
    if (j.facts.length === 0) {
      questions.push({ ref: j.ref, question: `What did you do day to day as ${j.title}? One or two lines with a number each is plenty.` });
    }
  }
  const groups = new Map<string, string[]>();
  for (const s of input.skills) {
    const g = SKILL_GROUPS[key(s)];
    if (!g) continue;
    groups.set(g, [...(groups.get(g) ?? []), s]);
  }
  return {
    headline: input.target ?? input.jobs[0]?.title ?? "",
    summary: SUMMARIES[firstEmployer] ?? "",
    jobs,
    skillGroups: [...groups].map(([name, skills]) => ({ name, skills })),
    questions,
  };
}

export function createSamplePolishProvider(): AiProvider {
  return {
    name: "sample",
    configured: true,
    async complete<I, O>(task: AiTask<I, O>, input: I): Promise<ProviderResult> {
      if (task.name !== "polish_resume") throw new Error(`The sample provider cannot answer ${task.name}.`);
      return {
        output: samplePolish(input as PolishInput),
        model: "fixture:hand_written",
        usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      };
    },
  };
}
