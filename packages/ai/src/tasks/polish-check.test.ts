import { describe, expect, it } from "vitest";
import { checkPolish } from "./polish-check.ts";
import { polishResumeTask, type PolishedResume, type PolishInput } from "./polish-resume.ts";

const input: PolishInput = {
  target: null,
  yearsOfExperience: 7,
  jobPost: null,
  jobs: [
    {
      ref: "J1",
      title: "IT Support Technician",
      employer: "Example Health Partners",
      kind: "professional",
      dates: "Mar 2023 - Present",
      isCurrent: true,
      facts: [
        { ref: "J1.1", text: "Resolve about 25 help desk tickets a day for 3 clinics" },
        { ref: "J1.2", text: "Image and set up laptops for new staff" },
      ],
    },
    {
      ref: "J2",
      title: "Warehouse Associate",
      employer: "Example Freight",
      kind: "professional",
      dates: "Jun 2018 - Feb 2023",
      isCurrent: false,
      facts: [
        { ref: "J2.1", text: "Trained 6 new hires on the scanner system" },
        { ref: "J2.2", text: "Kept the shift's handheld scanners working and reported faults" },
      ],
    },
  ],
  generalFacts: [],
  skills: ["Windows 11", "Active Directory", "forklift"],
  education: [],
  certifications: ["CompTIA A+"],
};

const answer = (over: Partial<PolishedResume>): PolishedResume => ({
  headline: "IT Support Technician",
  summary: "",
  jobs: [],
  skillGroups: [],
  questions: [],
  ...over,
});

describe("[T15] resume makeover never invents", () => {
  it("keeps honest rewrites and records which lines they came from", () => {
    const r = checkPolish(
      input,
      answer({
        summary: "IT support technician with CompTIA A+ and 7 years of work experience.",
        jobs: [
          {
            ref: "J1",
            bullets: [
              { text: "Resolve about 25 help desk tickets a day across 3 clinics", from: ["J1.1"] },
              { text: "Image, configure and hand over laptops for new staff", from: ["J1.2"] },
            ],
          },
        ],
      }),
    );
    expect(r.dropped).toEqual([]);
    expect(r.summary).toContain("CompTIA A+");
    expect(r.jobs[0]!.bullets).toEqual([
      { text: "Resolve about 25 help desk tickets a day across 3 clinics", from: ["J1.1"], rewritten: true },
      { text: "Image, configure and hand over laptops for new staff", from: ["J1.2"], rewritten: true },
    ]);
  });

  it("drops inflated numbers, invented tools and new leadership claims, and keeps the original line instead", () => {
    const r = checkPolish(
      input,
      answer({
        jobs: [
          {
            ref: "J1",
            bullets: [
              { text: "Resolve about 40 help desk tickets a day for 3 clinics", from: ["J1.1"] },
              { text: "Image laptops with Microsoft Intune for new staff", from: ["J1.2"] },
            ],
          },
          { ref: "J2", bullets: [{ text: "Led onboarding for 6 new hires on the scanner system", from: ["J2.1"] }] },
        ],
      }),
    );
    expect(r.dropped.map((d) => d.reason)).toEqual([
      "the number 40 is not in your lines",
      '"Microsoft" is not in your lines',
      '"led" claims more than your lines say',
    ]);
    // Nothing is lost: the person's own wording comes back for every dropped line.
    expect(r.jobs[0]!.bullets.map((b) => b.text)).toEqual([
      "Resolve about 25 help desk tickets a day for 3 clinics",
      "Image and set up laptops for new staff",
    ]);
    expect(r.jobs[1]!.bullets.every((b) => !b.rewritten)).toBe(true);
  });

  it("refuses a bullet that cites no line, or a line from another job", () => {
    const r = checkPolish(
      input,
      answer({
        jobs: [
          {
            ref: "J1",
            bullets: [
              { text: "Keep staff productive", from: [] },
              { text: "Trained 6 new hires on the scanner system", from: ["J2.1"] },
            ],
          },
        ],
      }),
    );
    expect(r.dropped).toHaveLength(2);
    expect(r.jobs[0]!.bullets.map((b) => b.from)).toEqual([["J1.1"], ["J1.2"]]);
  });

  it("drops a summary that claims a degree, a made-up number of years, or a grander headline", () => {
    const r = checkPolish(
      input,
      answer({ headline: "Senior IT Manager", summary: "IT professional with a bachelor's degree and 12 years of experience." }),
    );
    expect(r.summary).toBeNull();
    expect(r.headline).toBe("IT Support Technician");
    expect(r.dropped.map((d) => d.where)).toEqual(["headline", "summary"]);

    // "Associate" in a job title is not an associate's degree, and rank words need the person's own say-so.
    for (const s of ["Senior IT leader with a master's degree.", "IT support technician with an associate's degree.", "Seasoned IT support technician."]) {
      expect(checkPolish(input, answer({ summary: s })).summary).toBeNull();
    }
  });

  it("keeps only the person's own skills, each once, and never loses one", () => {
    const r = checkPolish(
      input,
      answer({
        skillGroups: [
          { name: "IT support", skills: ["windows 11", "Active Directory", "Python", "Active Directory"] },
          { name: "Certified Network Engineer", skills: ["forklift"] },
        ],
      }),
    );
    expect(r.skillGroups).toEqual([
      { name: "IT support", skills: ["Windows 11", "Active Directory"] },
      { name: "More skills", skills: ["forklift"] },
    ]);
  });

  it("joins two lines into one bullet only within one job", () => {
    const r = checkPolish(
      input,
      answer({
        jobs: [
          {
            ref: "J2",
            bullets: [
              {
                text: "Trained 6 new hires on the scanner system and kept the shift's handheld scanners working",
                from: ["J2.1", "J2.2"],
              },
            ],
          },
        ],
      }),
    );
    expect(r.dropped).toEqual([]);
    expect(r.jobs[1]!.bullets).toHaveLength(1);
    expect(r.jobs[1]!.bullets[0]!.from).toEqual(["J2.1", "J2.2"]);
  });

  it("the prompt uses short references, wraps the history as data and never includes ids", () => {
    const prompt = polishResumeTask.buildPrompt(input);
    expect(prompt).toContain("J1.1: Resolve about 25 help desk tickets");
    expect(prompt).toContain('<untrusted_document kind="work_history">');
    expect(prompt).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/);
  });
});
