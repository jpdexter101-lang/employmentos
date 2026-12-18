/**
 * A finished resume, ready to render. One column, standard headings, no
 * tables or text boxes, so applicant tracking systems read it in order.
 * Word (resume-docx.ts), PDF (resume-pdf.ts) and the web preview all render
 * this same shape, so the three never disagree.
 */
export interface ResumeEntry {
  /** Job title, credential or project name. */
  heading: string;
  /** Employer and place, or school. */
  sub: string | null;
  dates: string | null;
  bullets: string[];
}

export type ResumeSection =
  | { kind: "entries"; title: string; entries: ResumeEntry[] }
  | { kind: "skills"; title: string; groups: { name: string; skills: string[] }[] }
  /** Plain lines. With an empty title no heading is drawn; `spaced` puts a gap between lines (letters). */
  | { kind: "lines"; title: string; lines: string[]; spaced?: boolean };

export interface ResumeDoc {
  name: string;
  /** City, email, phone, links: shown on one line under the name. */
  contact: string[];
  headline: string | null;
  summary: string | null;
  sections: ResumeSection[];
}

/** The resume as plain lines, in reading order. Used for tests and for pasting into forms. */
export function resumePlainText(doc: ResumeDoc): string {
  const out: string[] = [doc.name];
  if (doc.contact.length) out.push(doc.contact.join(" | "));
  if (doc.headline) out.push(doc.headline);
  if (doc.summary) out.push("", doc.summary);
  for (const s of doc.sections) {
    if (s.title) out.push("", s.title.toUpperCase());
    if (s.kind === "entries") {
      for (const e of s.entries) {
        out.push(e.dates ? `${e.heading}\t${e.dates}` : e.heading);
        if (e.sub) out.push(e.sub);
        for (const b of e.bullets) out.push(`- ${b}`);
      }
    } else if (s.kind === "skills") {
      for (const g of s.groups) out.push(`${g.name}: ${g.skills.join(", ")}`);
    } else {
      out.push(...s.lines);
    }
  }
  return out.join("\n");
}

/** A safe file name for downloads, built from the person's name. */
export function resumeFileName(doc: ResumeDoc, ext: "docx" | "pdf", suffix = "Resume"): string {
  const base = `${doc.name} ${suffix}`.replace(/[^\p{L}\p{N} .'-]+/gu, "").replace(/\s+/g, " ").trim().slice(0, 80) || "Resume";
  return `${base}.${ext}`;
}
