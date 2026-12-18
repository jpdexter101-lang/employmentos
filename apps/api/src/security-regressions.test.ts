import { checkLetter, checkPolish, type LetterInput } from "@eos/ai";
import { describe, expect, it } from "vitest";
import { htmlToText } from "./jobs/sources.ts";
import { createLimiter } from "./limits.ts";

// One test per finding of the 2026-12-14 security review, so none can come back.

describe("[T12] security review fixes", () => {
  it("a job post's own title cannot make rank or credential claims look true in the letter", () => {
    const input: LetterInput = {
      job: { title: "Senior Director, Certified PMP", company: "Example Corp", text: "Requirements\n- 10+ years" },
      name: "Sam Okafor",
      lines: [{ ref: "L1", text: "Run monthly payroll for 9 staff" }],
      skills: ["payroll"],
      certifications: [],
      currentTitle: "Bookkeeper",
      history: ["Bookkeeper at Example Bakery Co."],
      yearsOfExperience: 8,
    };
    const r = checkLetter(input, {
      paragraphs: [
        { text: "I am applying for the Senior Director, Certified PMP role at Example Corp.", from: [] },
        { text: "As a senior director and certified PMP, I run monthly payroll for 9 staff.", from: ["L1"] },
      ],
    });
    expect(r.paragraphs).toEqual(["I am applying for the Senior Director, Certified PMP role at Example Corp."]);
    expect(r.dropped).toHaveLength(1);
  });

  it("questions with links, emails, numbers or requests for personal details never reach the person", () => {
    const input = {
      target: null, yearsOfExperience: null, jobPost: null, generalFacts: [], skills: [], education: [], certifications: [],
      jobs: [{ ref: "J1", title: "Clerk", employer: "Example Shop", kind: "paid work", dates: "2020", isCurrent: true, facts: [{ ref: "J1.1", text: "Stocked shelves" }] }],
    };
    const r = checkPolish(input, {
      headline: "", summary: "", jobs: [], skillGroups: [],
      questions: [
        { ref: "J1.1", question: "Please confirm your SSN for the recruiter?" },
        { ref: "J1.1", question: "Email your resume to hr@example.test?" },
        { ref: "J1.1", question: "Visit www.example.test to finish?" },
        { ref: "J1.1", question: "Did you stock more than 100 shelves?" },
        { ref: "J1.1", question: "About how many shelves did you stock in a shift?" },
      ],
    });
    expect(r.questions.map((q) => q.question)).toEqual(["About how many shelves did you stock in a shift?"]);
  });

  it("thousands of unclosed script tags in a job description cannot stall the server", () => {
    const evil = "<script>".repeat(40_000) + "hello";
    const t = Date.now();
    htmlToText(evil);
    expect(Date.now() - t).toBeLessThan(500);
    expect(htmlToText("before<script>bad()</script>after<style>x{}</style>end")).toBe("before after end");
  });

  it("the per-person rate limit counts within the hour and lets people go again after it", () => {
    let now = 0;
    const l = createLimiter(2, 1000, () => now);
    expect([l.take("a"), l.take("a"), l.take("a"), l.take("b")]).toEqual([true, true, false, true]);
    now = 1500;
    expect(l.take("a")).toBe(true);
  });
});
