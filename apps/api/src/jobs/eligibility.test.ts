import { describe, expect, it } from "vitest";
import { checkEligibility } from "./eligibility.ts";
import { matchJob, type MatchInput, type Preferences, type ProfileTerms } from "./match.ts";

const prefs: Preferences = {
  titles: ["Widget tester"], location: "Fableville, CA", timeZone: "America/Los_Angeles",
  remoteOk: true, relocate: false, maxYearsRequired: 2, minHourly: 20,
};
const post: MatchInput = {
  company: "Example Widgets", title: "Widget tester", remote: true, location: "Remote, United States", description: "",
};
const check = (description: string, filters: Partial<Preferences> = {}, extra: Partial<MatchInput> = {}) =>
  checkEligibility({ ...post, description, ...extra }, { ...prefs, ...filters });
const terms: ProfileTerms = {
  titles: [["widget", "tester"]], titleText: ["Widget tester"], held: new Set(), phrases: [],
  vocab: new Set(["widget", "tester"]), years: 5, hasDegree: false, senior: false,
};

describe("Eligibility before scoring", () => {
  it.each([
    ["Eligible states:\n- New Mexico\n- California", false],
    ["You must be a permanent resident in one of the following states: TX, NY.", true],
    ["Must reside in one of the following states: CA, TX or NY.", false],
    ["We can only hire in New York or Ohio.", true],
    ["Eligible states: Oregon and California.", false],
    ["We are unable to work with candidates from the states of California and Alaska.", true],
    ["Not able to hire in CA or OR.", true],
    ["Mountain or Central time only.", true],
    ["MOUNTAIN OR CENTRAL TIME UNITED STATES", true],
    ["Must reside in the Eastern time zone.", true],
    ["Candidates currently residing in the Pacific or Mountain Time Zones.", false],
    ["Must be located within 30 miles of Otherburg.", true],
    ["Hybrid role in Otherburg, CA.", true],
    ["On-site in Fableville, CA.", false],
    ["Hybrid position in Fableville, NY.", true],
    ["In-office 3 days per week in Otherburg.", true],
  ] as const)("keeps the exact evidence for %s", (sentence, drop) => {
    const job = { ...post, description: "A remote role. " + sentence };
    const result = checkEligibility(job, prefs);
    expect(result.drop).toBe(drop);
    expect([...result.reasons, ...result.gaps].some(n => n.text.includes(sentence))).toBe(true);
    expect(matchJob(job, terms, prefs) === null).toBe(drop);
  });

  it("flags a time zone preference", () => {
    const result = check("Preference for EST.");
    expect(result.drop).toBe(false);
    expect(result.gaps.some(g => g.text.includes("Preference for EST."))).toBe(true);
  });

  it("only required years count and the exact limit makes a stretch", () => {
    const description = "2+ years required. 3 years preferred.";
    const match = matchJob({ ...post, description }, terms, prefs);
    expect(match?.tier).toBe("stretch");
    expect(match?.gaps.some(g => g.text.includes("2+ years required."))).toBe(true);
    expect(check("3 years preferred. Bonus: 4 years of experience.").years).toBeNull();
    expect(check("2+ years required and 3 years preferred.").years).toBe(2);
    expect(check("3 to 5 years of experience required.").drop).toBe(true);
    expect(check("Preferred qualifications:\n- 4 years of experience").years).toBeNull();
    expect(check("Requirements:\n- 4+ years in support").drop).toBe(true);
    expect(check("Nice to have: 5 years of experience.").drop).toBe(false);
  });

  it("checks the company name and requires an opt-in", () => {
    const employer = { company: "Example Hospital" };
    expect(check("", {}, employer).drop).toBe(false);
    expect(check("", { excludeIndustries: ["healthcare"] }, employer).drop).toBe(true);
  });

  it("finds clearance language even at the end of a long description", () => {
    const text = "Intro. ".repeat(1500) + "Security clearance required.";
    expect(check(text, { excludeIndustries: ["government"] }).drop).toBe(true);
  });

  it("uses literal user keywords", () => {
    expect(check("Uses C++ daily.", { excludeKeywords: ["c++"] }).drop).toBe(true);
  });

  it.each([
    ["$20\u2013$25/hour", "$20.00 to $25.00/hr"],
    ["$52,000 - $68,000", "$25.00 to $32.69/hr"],
    ["$4,387.02 - $7,681.62 monthly", "$25.31 to $44.32/hr"],
    ["$28.85 per hour", "$28.85/hr"],
    ["up to $70/hr", "Up to $70.00/hr"],
    ["USD 45,000 - 55,000 per year salary", "$21.63 to $26.44/hr"],
  ])("normalizes %s", (description, label) => {
    expect(check(description).hourlyPay).toBe(label);
    expect(check("", {}, { payText: description }).hourlyPay).toBe(label);
  });

  it("uses monthly evidence over a yearly label", () => {
    const result = check("Pay: $4,387.02 - $7,681.62 monthly.", { minHourly: 40 }, { payText: "$4,387.02 - $7,681.62 yearly" });
    expect(result.hourlyPay).toBe("$25.31 to $44.32/hr");
    expect(result.drop).toBe(false);
  });

  it("keeps equal maximum pay and drops lower maximum pay", () => {
    expect(check("$17 - $20/hour").drop).toBe(false);
    expect(check("$17 - $19/hour").drop).toBe(true);
  });

  it("keeps missing dates and missing pay without downgrading the match", () => {
    const result = check("");
    expect(result.drop).toBe(false);
    expect(result.gaps.map(g => g.text)).toEqual(["Pay not posted", "Date unknown"]);
  });

  it("uses a strict age cutoff", () => {
    const job = { ...post, postedAt: new Date("2025-01-01T00:00:00Z") };
    const now = Date.parse("2025-01-22T00:00:00Z");
    expect(checkEligibility(job, prefs, now).drop).toBe(false);
    expect(checkEligibility(job, prefs, now + 1).drop).toBe(true);
    expect(checkEligibility(job, { ...prefs, maxAgeDays: 30 }, now + 1).drop).toBe(false);
  });
});
