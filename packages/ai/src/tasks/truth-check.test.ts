import { documentText } from "@eos/documents";
import { makeDocx, makePdf, SAMPLE_RESUMES, sampleResumeText } from "@eos/testing";
import { describe, expect, it } from "vitest";
import type { ExtractedResume } from "./extract-resume.ts";
import { truthCheck } from "./truth-check.ts";

const lee = sampleResumeText(SAMPLE_RESUMES.find((r) => r.id === "lee")!);
const sam = sampleResumeText(SAMPLE_RESUMES.find((r) => r.id === "sam")!);

const job = (over: Partial<ExtractedResume["jobs"][number]>): ExtractedResume["jobs"][number] => ({
  employer: "Example Industrial Supply",
  title: "Regional Sales Manager",
  location: null,
  employmentType: null,
  kind: "professional",
  startYear: 2017,
  startMonth: null,
  endYear: null,
  endMonth: null,
  isCurrent: true,
  bullets: [],
  ...over,
});
const reading = (over: Partial<ExtractedResume>): ExtractedResume => ({
  contact: { fullName: null, email: null, phone: null, city: null, region: null, country: null, links: [] },
  jobs: [],
  education: [],
  skills: [],
  certifications: [],
  projects: [],
  ...over,
});

describe("[T07] the truth check never lets an invented employer, date or number through", () => {
  it("keeps a faithful reading exactly as it is", () => {
    const faithful = reading({
      contact: { fullName: "Lee Andersen", email: null, phone: null, city: null, region: null, country: null, links: [] },
      jobs: [
        job({
          bullets: ["Grew regional revenue from $8.2M to $11.5M over four years", "Manage 14 account representatives across 4 states"],
        }),
        job({ title: "Account Representative", startYear: 2012, endYear: 2017, isCurrent: false }),
      ],
      education: [
        { institution: "Example University", credential: "B.A. Communication", fieldOfStudy: null, status: "completed", completionYear: 2011, completionMonth: null },
      ],
    });
    const { resume, dropped } = truthCheck(lee, faithful);
    expect(dropped).toEqual([]);
    expect(resume).toEqual(faithful);
  });

  it("drops an employer or job title that is not in the file", () => {
    const { resume, dropped } = truthCheck(
      lee,
      reading({ jobs: [job({ employer: "Globex Corporation" }), job({ title: "Vice President of Sales" })] }),
    );
    expect(resume.jobs).toHaveLength(0);
    expect(dropped.map((d) => d.reason)).toEqual(["the employer is not in your file", "the job title is not in your file"]);
  });

  it("drops a line with an inflated or invented number, and a reworded line", () => {
    const { resume, dropped } = truthCheck(
      lee,
      reading({
        jobs: [
          job({
            bullets: [
              "Grew regional revenue from $8.2M to $12.5M over four years",
              "Manage 20 account representatives across 4 states",
              "Spearheaded transformative synergies across enterprise verticals",
              "Manage 14 account representatives across 4 states",
            ],
          }),
        ],
      }),
    );
    expect(resume.jobs[0]!.bullets).toEqual(["Manage 14 account representatives across 4 states"]);
    expect(dropped.map((d) => d.reason)).toEqual([
      "the number 12.5 is not in your file",
      "the number 20 is not in your file",
      "this wording is not in your file",
    ]);
  });

  it("blanks a year or month the file does not state, and a 'current' it does not claim", () => {
    const { resume } = truthCheck(
      sam,
      reading({
        jobs: [
          {
            ...job({}),
            employer: "Example Logistics Inc.",
            title: "Accounts Payable Clerk",
            startYear: 2010, // file says 2011
            startMonth: 4, // file gives no months
            endYear: 2016,
            endMonth: 9,
            isCurrent: false,
          },
        ],
      }),
    );
    expect(resume.jobs[0]).toMatchObject({ startYear: null, startMonth: null, endYear: 2016, endMonth: null });

    const noPresent = "Clerk, Example Shop, 2019 - 2020\nStocked shelves and helped customers";
    const r2 = truthCheck(noPresent, reading({ jobs: [job({ employer: "Example Shop", title: "Clerk", startYear: 2019, isCurrent: true })] }));
    expect(r2.resume.jobs[0]!.isCurrent).toBe(false);
  });

  it("drops skills, schools and credentials that are not in the file", () => {
    const { resume } = truthCheck(
      sam,
      reading({
        skills: ["QuickBooks", "SAP", "Excel"],
        education: [
          { institution: "Example State Community College", credential: "Bachelor of Accounting", fieldOfStudy: null, status: "completed", completionYear: 2010, completionMonth: null },
          { institution: "Example Ivy University", credential: null, fieldOfStudy: null, status: "completed", completionYear: null, completionMonth: null },
        ],
      }),
    );
    expect(resume.skills).toEqual(["QuickBooks", "Excel"]);
    expect(resume.education).toHaveLength(1);
    expect(resume.education[0]!.credential).toBeNull();
  });

  it("drops contact details that are not in the file", () => {
    const { resume } = truthCheck(
      sam,
      reading({
        contact: { fullName: "Sam Okafor", email: "sam@other.test", phone: "(555) 999-0000", city: "Columbus", region: "OH", country: "USA", links: ["https://example.test/sam"] },
      }),
    );
    expect(resume.contact).toEqual({ fullName: "Sam Okafor", email: null, phone: null, city: "Columbus", region: "OH", country: null, links: [] });
  });

  it("keeps only web and email links, never script links", () => {
    const src = ["Kai Nakamura", "kai@example.test | github.com/example-kai | javascript:alert(1)"].join("\n");
    const { resume } = truthCheck(
      src,
      reading({
        contact: { fullName: null, email: null, phone: null, city: null, region: null, country: null, links: ["github.com/example-kai", "javascript:alert(1)", ""] },
      }),
    );
    expect(resume.contact.links).toEqual(["github.com/example-kai"]);
  });

  it("still matches a line the PDF broke in two, and money written with commas", () => {
    const src = "Managed an annual budget of about\n$40,000 and gave monthly\nreports";
    const r = truthCheck(
      `Treasurer, Example PTA, 2018 - 2023\n${src}`,
      reading({
        jobs: [job({ employer: "Example PTA", title: "Treasurer", startYear: 2018, endYear: 2023, isCurrent: false, bullets: ["Managed an annual budget of about $40,000 and gave monthly reports"] })],
      }),
    );
    expect(r.dropped).toEqual([]);
  });
});

describe("[T07] the ten invented test resumes read the same from PDF and Word", () => {
  for (const r of SAMPLE_RESUMES) {
    it(`${r.id}: ${r.situation}`, async () => {
      const fromPdf = await documentText("pdf", makePdf(r.lines));
      const fromDocx = await documentText("docx", makeDocx(r.lines));
      expect(fromPdf.replace(/\n+/g, "\n")).toBe(fromDocx.replace(/\n+/g, "\n"));
      for (const name of [...r.expect.employers, ...r.expect.institutions]) expect(fromPdf).toContain(name);
    });
  }
});
