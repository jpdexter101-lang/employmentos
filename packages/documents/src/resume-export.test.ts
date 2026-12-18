import { describe, expect, it } from "vitest";
import { resumePlainText, type ResumeDoc } from "./resume-doc.ts";
import { resumeDocx } from "./resume-docx.ts";
import { resumePdf } from "./resume-pdf.ts";
import { sniffDocument } from "./sniff.ts";
import { documentText } from "./text.ts";

const doc: ResumeDoc = {
  name: "Jordan Rivera",
  contact: ["Dayton, OH", "jordan.rivera@example.test", "(555) 010-2233"],
  headline: "IT Support Technician",
  summary: "IT support technician with help desk, laptop setup and hardware experience. CompTIA A+.",
  sections: [
    {
      kind: "entries",
      title: "Experience",
      entries: [
        {
          heading: "IT Support Technician",
          sub: "Example Health Partners, Dayton, OH",
          dates: "Mar 2023 - Present",
          bullets: ["Resolve about 25 help desk tickets a day across 3 clinics", "Image, configure & hand over laptops for new staff"],
        },
        {
          heading: "Warehouse Associate",
          sub: "Example Freight, Vandalia, OH",
          dates: "Jun 2018 - Feb 2023",
          bullets: ["Trained 6 new hires on the warehouse scanner system"],
        },
      ],
    },
    { kind: "skills", title: "Skills", groups: [{ name: "IT support", skills: ["Windows 11", "Active Directory"] }] },
    { kind: "lines", title: "Certifications", lines: ["CompTIA A+ (2022)"] },
  ],
};

/** Every line of the plain text appears in the extracted text, in the same order. */
function inOrder(extracted: string, expected: string[]): string[] {
  const flat = extracted.replace(/\s+/g, " ");
  const missing: string[] = [];
  let at = 0;
  for (const raw of expected) {
    const want = raw.replace(/\s+/g, " ");
    const i = flat.indexOf(want, at);
    if (i < 0) missing.push(raw);
    else at = i + want.length;
  }
  return missing;
}

const expected = resumePlainText(doc)
  .split("\n")
  .flatMap((l) => l.replace(/^- /, "").split("\t"))
  .map((l) => l.trim())
  .filter(Boolean)
  .map((l) => l.replace(/ \| /g, "  |  "));

describe("[T13] resume export to Word and PDF", () => {
  it("Word: a valid document whose text reads back in the right order", async () => {
    const file = resumeDocx(doc);
    expect(sniffDocument(file)).toMatchObject({ ok: true, kind: "docx" });
    const text = await documentText("docx", file);
    expect(inOrder(text, expected)).toEqual([]);
  });

  it("PDF: real text, not a picture, and it reads back in the right order", async () => {
    const file = resumePdf(doc);
    expect(sniffDocument(file)).toMatchObject({ ok: true, kind: "pdf" });
    const text = await documentText("pdf", file);
    expect(inOrder(text, expected)).toEqual([]);
  });

  it("a long resume flows onto more pages instead of running off the bottom", async () => {
    const long: ResumeDoc = {
      ...doc,
      sections: [
        {
          kind: "entries",
          title: "Experience",
          entries: Array.from({ length: 12 }, (_, i) => ({
            heading: `Role ${i + 1}`,
            sub: "Example Employer",
            dates: "2010 - 2011",
            bullets: Array.from({ length: 4 }, (_, k) => `Achievement ${k + 1} of role ${i + 1}, written out at a realistic length so it wraps onto a second line on the page`),
          })),
        },
      ],
    };
    const file = resumePdf(long);
    expect(file.toString("latin1").match(/\/Type \/Page\b/g)!.length).toBeGreaterThan(1);
    const text = await documentText("pdf", file);
    expect(text).toContain("Achievement 4 of role 12");
  });

  it("odd characters cannot break either file", async () => {
    const odd: ResumeDoc = { ...doc, name: "Zoë O'Brien <script>", summary: "Café ✓ \u0007 “quotes” — and 日本語" };
    expect(await documentText("docx", resumeDocx(odd))).toContain("Zoë O'Brien <script>");
    expect(await documentText("pdf", resumePdf(odd))).toContain("Café");
  });
});
