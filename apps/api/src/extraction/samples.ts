import { createFixtureProvider, extractResumeTask, type ExtractedResume } from "@eos/ai";
import { documentText } from "@eos/documents";
import { makeDocx, makePdf, SAMPLE_RESUMES, type SampleResume } from "@eos/testing";

/**
 * Test Grounds only. Two invented resumes offered for download, with
 * hand-written answers that stand in for the AI until a key is set. The
 * reading is labelled as a sample wherever it shows, so it is never mistaken
 * for a real AI result.
 */
const ANSWERS: Record<string, ExtractedResume> = {
  jordan: {
    contact: {
      fullName: "Jordan Rivera",
      email: "jordan.rivera@example.test",
      phone: "(555) 010-2233",
      city: "Dayton",
      region: "OH",
      country: null,
      links: [],
    },
    jobs: [
      {
        employer: "Example Health Partners",
        title: "IT Support Technician",
        location: "Dayton, OH",
        employmentType: "contract",
        kind: "professional",
        startYear: 2023,
        startMonth: 3,
        endYear: null,
        endMonth: null,
        isCurrent: true,
        bullets: ["Resolve about 25 help desk tickets a day for 3 clinics", "Image and set up laptops for new staff"],
      },
      {
        employer: "Example Freight",
        title: "Warehouse Associate",
        location: "Vandalia, OH",
        employmentType: null,
        kind: "professional",
        startYear: 2018,
        startMonth: 6,
        endYear: 2023,
        endMonth: 2,
        isCurrent: false,
        bullets: ["Trained 6 new hires on the scanner system", "Kept the shift's handheld scanners working and reported faults"],
      },
    ],
    education: [],
    skills: ["Windows 11", "Active Directory", "ticketing systems", "hardware repair", "forklift"],
    certifications: [{ name: "CompTIA A+", issuer: null, issueYear: 2022, expiryYear: null }],
    projects: [],
  },
  sam: {
    contact: {
      fullName: "Sam Okafor",
      email: "sam.okafor@example.test",
      phone: null,
      city: "Columbus",
      region: "OH",
      country: null,
      links: [],
    },
    jobs: [
      {
        employer: "Example Bakery Co.",
        title: "Bookkeeper",
        location: null,
        employmentType: "part_time",
        kind: "professional",
        startYear: 2021,
        startMonth: null,
        endYear: null,
        endMonth: null,
        isCurrent: true,
        bullets: ["Monthly payroll for 9 staff; vendor invoices in QuickBooks"],
      },
      {
        employer: "Example Elementary PTA",
        title: "Treasurer",
        location: null,
        employmentType: "volunteer",
        kind: "volunteer",
        startYear: 2018,
        startMonth: null,
        endYear: 2023,
        endMonth: null,
        isCurrent: false,
        bullets: ["Managed an annual budget of about $40,000 and gave monthly reports"],
      },
      {
        employer: "Example Logistics Inc.",
        title: "Accounts Payable Clerk",
        location: null,
        employmentType: null,
        kind: "professional",
        startYear: 2011,
        startMonth: null,
        endYear: 2016,
        endMonth: null,
        isCurrent: false,
        bullets: [],
      },
    ],
    education: [
      {
        institution: "Example State Community College",
        credential: "Accounting certificate",
        fieldOfStudy: null,
        status: "completed",
        completionYear: 2010,
        completionMonth: null,
      },
    ],
    skills: ["QuickBooks", "Excel", "payroll", "accounts payable"],
    certifications: [],
    projects: [],
  },
};

export interface SampleFile {
  id: string;
  situation: string;
  fileName: string;
  mediaType: string;
  data: Buffer;
}

const pick = (id: string): SampleResume => SAMPLE_RESUMES.find((r) => r.id === id)!;

export function sampleFiles(): SampleFile[] {
  const jordan = pick("jordan");
  const sam = pick("sam");
  return [
    { id: "jordan", situation: jordan.situation, fileName: "Jordan Rivera (sample).pdf", mediaType: "application/pdf", data: makePdf(jordan.lines) },
    {
      id: "sam",
      situation: sam.situation,
      fileName: "Sam Okafor (sample).docx",
      mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      data: makeDocx(sam.lines),
    },
  ];
}

/** A provider that answers only for the sample files, keyed on their exact extracted text. */
export async function createSampleProvider() {
  const provider = createFixtureProvider();
  for (const f of sampleFiles()) {
    const text = await documentText(f.mediaType === "application/pdf" ? "pdf" : "docx", f.data);
    provider.record(extractResumeTask, extractResumeTask.buildPrompt({ text }), { output: ANSWERS[f.id], source: "hand_written" });
  }
  return provider;
}
