import type { ExtractedResume } from "./extract-resume.ts";

/**
 * The truth check for resume reading, enforced in code. The AI's answer is a
 * suggestion; anything it returns that cannot be found in the person's own
 * file is dropped or blanked before a person ever sees it. This is what makes
 * "we never invent employers, dates or numbers" a rule rather than a hope.
 */

export interface Dropped {
  what: string;
  reason: string;
}

/** Lowercase, accents removed, punctuation to spaces, padded so matches land on word edges. */
export function normalise(s: string): string {
  const flat = s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/(\d),(\d{3})/g, "$1$2")
    .replace(/[^a-z0-9$%.]+/g, " ")
    .replace(/\.(?!\d)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return ` ${flat} `;
}

export function numbersIn(s: string): string[] {
  return (s.replace(/(\d),(\d{3})/g, "$1$2").match(/\d+(?:\.\d+)?/g) ?? []).map((n) => n.replace(/^0+(?=\d)/, ""));
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WORD_RE = /[a-z0-9$%.]{3,}/g;

export interface SourceIndex {
  text: string;
  norm: string;
  numbers: Set<string>;
  words: Set<string>;
}

export function indexSource(text: string): SourceIndex {
  const norm = normalise(text);
  return { text, norm, numbers: new Set(numbersIn(text)), words: new Set(norm.match(WORD_RE) ?? []) };
}

/** The phrase appears in the source, ignoring case, accents, punctuation and line breaks. */
export function appears(src: SourceIndex, phrase: string | null | undefined): boolean {
  if (!phrase) return false;
  const n = normalise(phrase);
  return n.trim().length > 0 && src.norm.includes(n);
}

/**
 * A copied line is accepted when it appears as written, or when nearly all its
 * words do (PDFs break lines and hyphenate). Every number must appear exactly.
 */
export function lineSupported(src: SourceIndex, line: string): { ok: boolean; reason?: string } {
  const missingNumber = numbersIn(line).find((n) => !src.numbers.has(n));
  if (missingNumber) return { ok: false, reason: `the number ${missingNumber} is not in your file` };
  if (appears(src, line)) return { ok: true };
  const words = normalise(line).match(WORD_RE) ?? [];
  if (words.length === 0) return { ok: false, reason: "empty" };
  const found = words.filter((w) => src.words.has(w)).length;
  return found / words.length >= 0.85 ? { ok: true } : { ok: false, reason: "this wording is not in your file" };
}

/**
 * The lines around where something is named (one above, two below). Dates
 * must be found here, so a year from one job cannot be borrowed by another.
 */
function nearby(src: SourceIndex, anchors: (string | null)[]): string {
  const lines = src.text.split("\n");
  const hits = new Set<number>();
  lines.forEach((line, i) => {
    if (anchors.some((a) => a && normalise(line).includes(normalise(a)))) hits.add(i);
  });
  return [...hits].map((i) => lines.slice(Math.max(0, i - 1), i + 3).join("\n")).join("\n");
}

const yearIn = (text: string, y: number | null) =>
  y !== null && Number.isInteger(y) && y >= 1940 && y <= 2100 && new RegExp(`(^|\\D)${y}(\\D|$)`).test(text);

/** A month counts only if the file names it with its year, as a word or as m/yyyy. */
function monthOk(text: string, month: number | null, year: number | null): boolean {
  if (month === null || year === null || !Number.isInteger(month) || month < 1 || month > 12) return false;
  const name = MONTHS[month - 1]!;
  const wordForm = new RegExp(`\\b${name}[a-z]*\\.?\\s+(?:\\d{1,2},?\\s+)?${year}\\b`, "i");
  const numForm = new RegExp(`\\b0?${month}\\s*/\\s*${year}\\b`);
  return wordForm.test(text) || numForm.test(text);
}

/** Web and email links only. Anything with another scheme (javascript:, data:) is never kept. */
export function safeLink(l: string): boolean {
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(l)?.[1]?.toLowerCase();
  return scheme === undefined || scheme === "http" || scheme === "https" || scheme === "mailto";
}

export interface CheckedResume {
  resume: ExtractedResume;
  dropped: Dropped[];
}

export const LIMITS = { jobs: 40, bulletsPerJob: 30, education: 20, skills: 100, certifications: 40, projects: 30 };

export function truthCheck(text: string, input: ExtractedResume): CheckedResume {
  const src = indexSource(text);
  const dropped: Dropped[] = [];
  const keepIf = (cond: boolean, what: string, reason: string) => {
    if (!cond) dropped.push({ what, reason });
    return cond;
  };
  const field = (v: string | null, what: string) => {
    if (v === null || v.trim() === "") return null;
    return keepIf(appears(src, v), what, "not in your file") ? v.trim() : null;
  };
  const year = (y: number | null, near: string, what: string) => {
    if (y === null) return null;
    return keepIf(yearIn(near, y), what, `the year ${y} is not next to it in your file`) ? y : null;
  };

  const c = input.contact;
  const contact: ExtractedResume["contact"] = {
    fullName: field(c.fullName, "your name"),
    email: c.email && keepIf(src.text.toLowerCase().includes(c.email.toLowerCase()), "an email address", "not in your file") ? c.email : null,
    phone: c.phone && keepIf(numbersIn(c.phone).every((n) => src.numbers.has(n)), "a phone number", "not in your file") ? c.phone : null,
    city: field(c.city, "your city"),
    region: field(c.region, "your state or region"),
    country: field(c.country, "your country"),
    links: c.links
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && l.length <= 300 && safeLink(l))
      .filter((l) => keepIf(src.text.toLowerCase().includes(l.toLowerCase()), `the link ${l}`, "not in your file"))
      .slice(0, 10),
  };

  const jobs = input.jobs.slice(0, LIMITS.jobs).flatMap((j) => {
    const label = `${j.title} at ${j.employer}`;
    if (!keepIf(appears(src, j.employer), label, "the employer is not in your file")) return [];
    if (!keepIf(appears(src, j.title), label, "the job title is not in your file")) return [];
    const near = nearby(src, [j.employer, j.title]);
    const startYear = year(j.startYear, near, `start year for ${label}`);
    const endYear = j.isCurrent ? null : year(j.endYear, near, `end year for ${label}`);
    const isCurrent =
      j.isCurrent &&
      keepIf(/\b(present|current|now|today)\b/i.test(near), `"current" for ${label}`, "your file does not say it is current");
    const bullets = j.bullets.slice(0, LIMITS.bulletsPerJob).filter((b) => {
      const r = lineSupported(src, b);
      return keepIf(r.ok, `"${b}"`, r.reason ?? "not in your file");
    });
    return [
      {
        ...j,
        employer: j.employer.trim(),
        title: j.title.trim(),
        location: field(j.location, `location for ${label}`),
        startYear,
        startMonth: monthOk(near, j.startMonth, startYear) ? j.startMonth : null,
        endYear,
        endMonth: monthOk(near, j.endMonth, endYear) ? j.endMonth : null,
        isCurrent,
        bullets,
      },
    ];
  });

  const education = input.education.slice(0, LIMITS.education).flatMap((e) => {
    if (!keepIf(appears(src, e.institution), e.institution, "the school is not in your file")) return [];
    const near = nearby(src, [e.institution]);
    const completionYear = year(e.completionYear, near, `year for ${e.institution}`);
    return [
      {
        ...e,
        institution: e.institution.trim(),
        credential: field(e.credential, `credential at ${e.institution}`),
        fieldOfStudy: field(e.fieldOfStudy, `field of study at ${e.institution}`),
        completionYear,
        completionMonth: monthOk(near, e.completionMonth, completionYear) ? e.completionMonth : null,
      },
    ];
  });

  const seen = new Set<string>();
  const skills = input.skills.slice(0, LIMITS.skills).filter((s) => {
    const key = normalise(s);
    if (seen.has(key)) return false;
    seen.add(key);
    return keepIf(appears(src, s), `the skill "${s}"`, "not in your file");
  });

  const certifications = input.certifications.slice(0, LIMITS.certifications).flatMap((ct) => {
    if (!keepIf(appears(src, ct.name), ct.name, "the certification is not in your file")) return [];
    return [
      {
        name: ct.name.trim(),
        issuer: field(ct.issuer, `issuer of ${ct.name}`),
        issueYear: year(ct.issueYear, nearby(src, [ct.name]), `year for ${ct.name}`),
        expiryYear: year(ct.expiryYear, nearby(src, [ct.name]), `expiry for ${ct.name}`),
      },
    ];
  });

  const projects = input.projects.slice(0, LIMITS.projects).flatMap((p) => {
    if (!keepIf(appears(src, p.name), p.name, "the project is not in your file")) return [];
    const ok = p.description === null || lineSupported(src, p.description).ok;
    keepIf(ok, `description of ${p.name}`, "this wording is not in your file");
    return [{ name: p.name.trim(), description: ok ? p.description : null }];
  });

  return { resume: { contact, jobs, education, skills, certifications, projects }, dropped };
}
