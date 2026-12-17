# Job Discovery Spec

This spec covers how EmploymentOS should find, check, filter and rank job postings. It is based on a week of doing this by hand: which sources returned usable data, which checks caught bad postings, and which rules mattered.

> **This repo is public.** Keep personal data out of it: names, contact info, addresses, history, the career profile and the answer bank. All of it belongs in `.data/` or `.env`, which are git-ignored. The examples here use placeholders.

---

## 1. Sources

All of these are public JSON endpoints that need no API key. Send a plain User-Agent such as `EmploymentOS/0.1` (no personal email), and do no more than about 1 request per second per host.

| Source | Endpoint | Notes |
|---|---|---|
| Himalayas (remote job aggregator) | `GET https://himalayas.app/jobs/api/search?q={query}&sort=recent&page={n}` | Returns `jobs[]` with `title`, `companyName`, `minSalary`, `maxSalary`, `salaryPeriod` (often missing), `locationRestrictions[]`, `seniority[]`, `pubDate` (unix seconds) and `applicationLink`. Use it for discovery, then look for the employer's own ATS link. |
| Greenhouse | `GET https://boards-api.greenhouse.io/v1/boards/{company}/jobs?content=true` | `jobs[]` with `title`, `absolute_url`, `location.name`, `content` (HTML-escaped). The company slug is usually the name in lowercase. |
| Lever | `GET https://api.lever.co/v0/postings/{company}?mode=json` | Array with `text` (title), `hostedUrl`, `categories.location`, `workplaceType`, `descriptionPlain`, `lists[]`, `additionalPlain` and sometimes `salaryRange`. |
| Ashby | `GET https://api.ashbyhq.com/posting-api/job-board/{company}?includeCompensation=true` | `jobs[]` with `title`, `jobUrl`, `location`, `isRemote`, `descriptionPlain` and `compensation`. |
| Remotive | `GET https://remotive.com/api/remote-jobs?search={query}` | Smaller, but sometimes has unique listings. |
| RemoteOK | `GET https://remoteok.com/api` | The first element is a legal notice, so skip it. |

**Indeed, Glassdoor and LinkedIn** don't offer public APIs and don't allow scraping. Leave them out, or only read job-alert emails the user has forwarded.

**Finding the direct link:** when a Himalayas listing points back to Himalayas, try the company slug on Greenhouse, Lever and Ashby, and match on title. Prefer the employer's own link.

**Querying:** run several narrow queries, such as "help desk", "technical support", "qa tester", "data entry" and "catalog specialist", rather than one broad one. Take 1–2 pages each, then de-duplicate.

---

## 2. Normalized job record

```ts
type Job = {
  id: string;              // hash of canonical apply URL
  source: 'himalayas' | 'greenhouse' | 'lever' | 'ashby' | 'remotive' | 'remoteok';
  company: string;
  title: string;
  applyUrl: string;        // employer ATS when found
  postedAt: Date | null;
  descriptionText: string; // HTML stripped, entities decoded, whitespace collapsed
  pay: { min?: number; max?: number; period: 'hour' | 'year' | 'month' | 'unknown' } ;
  hourlyMax?: number;      // normalized (year/2080, month*12/2080)
  location: {
    remote: boolean | 'unknown';
    countries: string[];
    allowedStates?: string[];   // parsed from text when present
    timezoneRule?: string;      // e.g. "Mountain or Central only"
    raw: string[];              // quoted sentences that drove the decision
  };
  experienceYearsMin?: number;
  shift?: { text: string; userTz?: string };  // converted to the user's time zone
  flags: string[];          // e.g. 'contract', 'commission', 'onsite-travel', 'background-check-stated'
};
```

**Normalizing pay:** some sources report monthly figures with the period mislabeled as `annual`. Fall back to these rules:
- `period == hourly`, or a value under 200, means **hourly**.
- A value from 200 to 20,000 is probably **monthly**. Check the text for "monthly".
- Anything higher is **yearly**.

---

## 3. Eligibility checks (the hard filters)

Never trust the source's location field alone. **Read the posting text.** These checks caught real problems by hand:

1. **Country:** `locationRestrictions` or the location includes the user's country, or "remote" plus that country appears in the text.
2. **State lists:** match phrases like "must be a permanent resident in one of the following states:", "we can only hire in", "eligible states" or "not able to hire in". Parse the list of state codes and names. If the user's state is missing, or explicitly listed as excluded, drop the job.
3. **Time zone:** for example "MOUNTAIN OR CENTRAL TIME" or "must reside in the Eastern time zone". If the user's zone isn't included, drop it. "Preference for EST" is only a flag.
4. **"Located in" or onsite:** phrases like "must be located within", "hybrid", "on-site", or "Location: {city}" with no mention of remote. An aggregator listing something as remote is not proof.
5. **Experience:** pull the smallest required year count from patterns like `(\d+)\+?\s*(?:-|to)?\s*\d*\s*years?` near "experience". Use a configurable cutoff (for example, drop at 3 or more and flag at 2). Ignore numbers in "preferred" sentences.
6. **Freshness:** drop anything older than N days (default 21). Older postings are often already filled.
7. **Already seen:** drop anything already applied to, rejected, or shown and skipped, from the tracker.

Every decision stores the **quoted sentence** behind it (`location.raw`), so the user can see why a job was kept or dropped.

---

## 4. User-configurable exclusions

These live in the user's private profile, not in code. Example shape with placeholder values:

```jsonc
{
  "minHourly": 20,
  "maxExperienceYears": 2,          // >2 dropped, ==2 flagged
  "remoteOnly": true,
  "localRadius": { "zip": "<ZIP>", "miles": 30 },
  "homeState": "<STATE>",
  "homeTimezone": "America/Los_Angeles",
  "excludeIndustries": ["healthcare", "education", "government", "defense", "banking", "gaming"],
  "excludeTitleWords": ["senior", "manager", "director", "lead", "principal", "sales", "account executive"],
  "excludeKeywords": ["security clearance", "children", "youth", "K-12", "in-home"],
  "excludeCompanies": [],
  "prefer": ["small company", "startup", "contract", "queue-based", "solo", "output-based"]
}
```

Match industries with a keyword map over company and description text, for example healthcare → `patient|clinical|HIPAA|telehealth|medical billing`, and government → `federal|clearance|agency|DoD`. Keep the map in data so it's easy to adjust.

---

## 5. Scam and low-quality signals

These are flags, not automatic drops, unless several show up together:
- High pay with "no experience" and a generic title ("Remote Client Onboarding Specialist, $65–75K").
- No company website, or a company name like "Virtual X Buddies" or "Task Y LLC".
- Asks for payment, banking details or an SSN before an offer.
- Contact only by chat app, or a Gmail or Outlook recruiter address.
- The same text posted under several company names.

---

## 6. Scoring (AI-assisted)

After the hard filters, send each survivor to the model together with the user's **career profile**: facts only, nothing invented. Ask for:

```ts
type FitScore = {
  score: number;              // 0–100
  resumeVariant: string;      // which base resume to use, e.g. 'support' | 'ai-testing' | 'custom'
  whyItFits: string[];        // short bullets tied to real profile facts
  gaps: string[];             // honest gaps vs requirements
  redFlags: string[];
  suggestedPayAnswer: string; // see §7
};
```

**Rules for the model:**
- Only cite facts that are in the profile.
- Never claim experience the profile doesn't support.
- Write plainly, with no buzzwords.
- If the posting is unclear about where the job can be done, say so instead of guessing.

Rank by score, then by freshness. Show the top 3–5 per day. If fewer than that are worth applying to, say so honestly; don't pad the list.

---

## 7. Desired-salary answer

- Range posted and the role is entry-level: answer near the **top** of the range.
- Range posted and the role is mid-level: answer at the **lower-middle** of the range.
- No range posted: use the user's default (stored in their profile).
- Fixed rate posted: answer with that rate.
- Give the answer in the form's unit (hourly, monthly or yearly).

---

## 8. Application tracker

```ts
type ApplicationStatus = 'shown' | 'skipped' | 'applied' | 'confirmed' | 'interview' | 'offer' | 'rejected' | 'withdrawn' | 'ghosted';
type Application = {
  jobId: string; status: ApplicationStatus; appliedAt?: Date; updatedAt: Date;
  resumeFile?: string; coverLetterFile?: string;
  contact?: { name?: string; email?: string };   // private store only
  notes: string[];                                // e.g. "Rejected < 24h: likely automated screen"
  followUpAt?: Date;
};
```

- **Rejection timing is a useful signal.** Under 24 hours almost always means an automated screen, so mark it.
- **Ghosted:** default to 30 days with no reply.
- **Inbox parsing**, if added, should only read mail the user allows, and should match on the company name plus phrases like "not to move forward", "pursue another candidate" or "application received".

---

## 9. Answer bank

Store reusable, truthful answers to repeat form questions (work authorization, sponsorship, years of experience by skill, "describe your experience with X", and so on) in the private profile. Generate drafts from it for each job. **The user always reviews and submits.** Never auto-submit.

**Why a human submits:** most ATS forms (Greenhouse, Lever, Workday) use CAPTCHAs and may flag automated submissions, and LinkedIn bans auto-apply tools. Fewer, tailored applications also do better than mass-applying.

---

## 10. Daily run (suggested pipeline)

```
fetch(sources, queries) → normalize → dedupe(by applyUrl/company+title)
  → hard filters (§3, §4) with quoted evidence
  → scam flags (§5)
  → AI score (§6) → rank → top N
  → present: title, company, pay, shift in user TZ, quoted location rule,
    why it fits, red flags, salary answer, direct link
  → user marks applied/skipped → tracker (§8)
```

Each stage should be a pure function with tests. Fixture postings with tricky wording, like state lists, time zone rules, monthly pay labeled as yearly, and "preferred" versus "required" years, make good regression tests.
