import type { PolishedResume, PolishInput } from "./polish-resume.ts";
import { normalise, numbersIn } from "./truth-check.ts";

/**
 * The truth check for the resume makeover, enforced in code. Every rewritten
 * line must name the confirmed lines it came from, and may not add a number,
 * a name, a credential or a claim of leadership those lines do not contain.
 * A line that fails is replaced by the person's own original wording, so
 * nothing is lost and nothing is invented.
 */

export interface PolishDropped {
  where: string;
  text: string;
  reason: string;
}

export interface CheckedBullet {
  text: string;
  /** References of the confirmed lines this bullet is based on. */
  from: string[];
  /** False when the person's original wording was kept. */
  rewritten: boolean;
}

export interface CheckedPolish {
  headline: string;
  summary: string | null;
  jobs: { ref: string; bullets: CheckedBullet[] }[];
  skillGroups: { name: string; skills: string[] }[];
  questions: { ref: string; question: string }[];
  dropped: PolishDropped[];
}

const LEAD_WORDS = [
  "led", "lead", "leads", "leading", "leader", "leaders", "leadership", "managed", "manage", "manages", "managing",
  "supervised", "supervise", "supervises", "supervising", "oversaw", "oversee", "oversees", "directed", "headed", "spearheaded",
];
// Words that claim rank or standing. Each must already be in the person's own lines.
const RANK_WORDS = ["senior", "principal", "chief", "director", "executive", "expert", "veteran", "seasoned", "accomplished", "award", "awarded"];
const CLAIM_WORDS: [RegExp, RegExp][] = [
  // [claim in the rewrite, what the person's own lines must show]
  [/\bcertified\b|\bcertification\b/i, /certif|comptia|licen|\ba\+/i],
  [/\blicen[cs]ed\b/i, /licen/i],
  [
    /\bdegree\b|\bbachelor|\bmaster[’']?s\b|\bph\.?d\b|\bmba\b|\bb\.?a\.?\b|\bb\.?s\.?\b|\bassociate[’']?s\b/i,
    /degree|bachelor|master[’']?s|ph\.?d|\bmba\b|\bb\.?a\b|\bb\.?s\b|associate[’']?s|associate of|\ba\.a\.?s?\b/i,
  ],
];

/** Words that look like names or acronyms: capitalised (not first word), all caps, or containing digits. */
function namedTokens(text: string): string[] {
  const raw = text.trim().split(/\s+/);
  const out: string[] = [];
  raw.forEach((r, i) => {
    const w = r.replace(/^[^\p{L}\p{N}+#]+|[^\p{L}\p{N}+#]+$/gu, "");
    if (!w || w === "I") return; // the pronoun is never a claim
    const afterStop = i === 0 || /[.:;!?]$/.test(raw[i - 1] ?? "");
    const isAcronym = w.length > 1 && w === w.toUpperCase() && /\p{L}/u.test(w);
    const isCapital = /^\p{Lu}/u.test(w) && !afterStop;
    if (isAcronym || isCapital) out.push(w);
  });
  return out;
}

/** Null when `text` adds nothing `source` does not say; otherwise the plain reason it was refused. */
export function sourceOk(text: string, source: string, extraNumbers: string[] = []): string | null {
  const nsrc = normalise(source);
  const srcNumbers = new Set([...numbersIn(source), ...extraNumbers]);
  const badNumber = numbersIn(text).find((n) => !srcNumbers.has(n));
  if (badNumber) return `the number ${badNumber} is not in your lines`;
  const badName = namedTokens(text).find((t) => !nsrc.includes(normalise(t)));
  if (badName) return `"${badName}" is not in your lines`;
  const words = new Set(normalise(text).trim().split(" "));
  const srcWords = new Set(nsrc.trim().split(" "));
  const lead = LEAD_WORDS.find((w) => words.has(w));
  if (lead && !LEAD_WORDS.some((w) => srcWords.has(w))) return `"${lead}" claims more than your lines say`;
  const rank = RANK_WORDS.find((w) => words.has(w) && !srcWords.has(w));
  if (rank) return `"${rank}" claims more than your lines say`;
  for (const [claim, needs] of CLAIM_WORDS) {
    if (claim.test(text) && !needs.test(source)) return "it claims a credential your profile does not list";
  }
  return null;
}

export function checkPolish(input: PolishInput, out: PolishedResume): CheckedPolish {
  const dropped: PolishDropped[] = [];
  const facts = new Map<string, { text: string; job: string | null }>();
  for (const j of input.jobs) for (const f of j.facts) facts.set(f.ref, { text: f.text, job: j.ref });
  for (const f of input.generalFacts) facts.set(f.ref, { text: f.text, job: null });
  const named = [...input.skills, ...input.certifications, ...input.education].join("\n");
  const whole = [
    ...input.jobs.flatMap((j) => [j.title, j.employer, ...j.facts.map((f) => f.text)]),
    ...input.generalFacts.map((f) => f.text),
    named,
    input.target ?? "",
  ].join("\n");
  const years = input.yearsOfExperience !== null ? [String(input.yearsOfExperience)] : [];

  // Bullets, job by job, in the person's job order. Every confirmed line ends up somewhere.
  const used = new Set<string>();
  const jobs = input.jobs.map((j) => {
    const answer = out.jobs.find((x) => x.ref === j.ref);
    const bullets: CheckedBullet[] = [];
    for (const b of answer?.bullets ?? []) {
      const from = [...new Set(b.from)].filter((r) => facts.has(r));
      const text = b.text.replace(/\s+/g, " ").trim();
      if (!text) continue;
      const own = from.filter((r) => facts.get(r)!.job === j.ref || facts.get(r)!.job === null);
      let reason: string | null = null;
      if (own.length === 0) reason = "it does not say which of your lines it came from";
      else if (own.some((r) => used.has(r))) reason = "it repeats a line already used";
      else if (text.length > 400) reason = "it is too long";
      else reason = sourceOk(text, [j.title, j.employer, ...own.map((r) => facts.get(r)!.text), named].join("\n"));
      if (reason) {
        dropped.push({ where: j.ref, text, reason });
        continue;
      }
      own.forEach((r) => used.add(r));
      const original = own.map((r) => facts.get(r)!.text).join(" ");
      bullets.push({ text, from: own, rewritten: normalise(text) !== normalise(original) });
    }
    // Anything the rewrite left out or got wrong comes back in the person's own words.
    for (const f of j.facts) {
      if (!used.has(f.ref)) {
        used.add(f.ref);
        bullets.push({ text: f.text, from: [f.ref], rewritten: false });
      }
    }
    return { ref: j.ref, bullets };
  });

  // Headline: one of the person's titles or their own target, nothing grander.
  const titles = [...input.jobs.map((j) => j.title), ...(input.target ? [input.target] : [])];
  const headline =
    titles.find((t) => normalise(t) === normalise(out.headline)) ?? input.target ?? input.jobs[0]?.title ?? "";
  if (out.headline && normalise(out.headline) !== normalise(headline)) {
    dropped.push({ where: "headline", text: out.headline, reason: "it is not one of your job titles or your target role" });
  }

  let summary: string | null = out.summary.replace(/\s+/g, " ").trim() || null;
  if (summary) {
    const reason = summary.length > 600 ? "it is too long" : sourceOk(summary, whole, years);
    if (reason) {
      dropped.push({ where: "summary", text: summary, reason });
      summary = null;
    }
  }

  // Skills: only the person's own, each once; anything not grouped goes in a last group.
  const skillKey = new Map(input.skills.map((s) => [normalise(s), s]));
  const placed = new Set<string>();
  const skillGroups = out.skillGroups
    .map((g) => ({
      name: g.name.replace(/\s+/g, " ").trim().slice(0, 40),
      skills: g.skills
        .map((s) => skillKey.get(normalise(s)))
        .filter((s): s is string => !!s && !placed.has(s) && (placed.add(s), true)),
    }))
    .filter(
      (g) =>
        g.skills.length > 0 &&
        g.name &&
        // A heading is a plain category, never a claim: no numbers, credentials or new names.
        !/\d/.test(g.name) &&
        !CLAIM_WORDS.some(([claim]) => claim.test(g.name)) &&
        !sourceOk(g.name, whole),
    );
  const regrouped = new Set(skillGroups.flatMap((g) => g.skills));
  const left = input.skills.filter((s) => !regrouped.has(s));
  if (left.length) skillGroups.push({ name: skillGroups.length ? "More skills" : "Skills", skills: left });

  const refs = new Set([...facts.keys(), ...input.jobs.map((j) => j.ref)]);
  const questions = out.questions
    // Questions reach the person as if the app asked them. Text planted in a job post must not be
    // able to ask for personal details or send someone elsewhere: no links, emails, numbers or
    // sensitive words, short, and ending in a question mark.
    .filter(
      (q) =>
        refs.has(q.ref) &&
        q.question.trim().length > 0 &&
        q.question.length <= 200 &&
        q.question.trim().endsWith("?") &&
        !/https?:|www\.|@|\d|\.(com|net|org|io)\b/i.test(q.question) &&
        !/\b(ssn|social security|password|bank|account number|card|date of birth|passport|licen[cs]e number|address|send|email|text|call|whatsapp|telegram)\b/i.test(q.question),
    )
    .slice(0, 5)
    .map((q) => ({ ref: q.ref, question: q.question.trim() }));

  return { headline, summary, jobs, skillGroups, questions, dropped };
}
