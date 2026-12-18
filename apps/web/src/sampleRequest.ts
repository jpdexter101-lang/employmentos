import { ApiError } from "./api.ts";
import type { JobMatch } from "./pages/Jobs.tsx";
import type { ProfileData } from "./pages/ProfileReview.tsx";
import type { ResumeVersion } from "./pages/Resume.tsx";

// Fictional examples. Match tiers are authored, not predictions or live AI output.
function role(id: string, title: string, company: string, pay: number, shift: string,
  tier: JobMatch["tier"], reason: string, gap: string, description: string, remote = false) {
  return {
    id, postingId: id, title, company, pay, shift, tier, description, remote,
    location: remote ? "Remote" : "Seattle, WA", payText: "$" + pay + "/hr",
    reasons: [{ text: reason, kind: "experience" }], gaps: gap ? [{ text: gap, kind: "skill" }] : [],
    status: "new", url: null, closed: false, postedAt: null, pasted: false, score: 0,
  } satisfies JobMatch & { pay: number; shift: string; description: string };
}
const jobs = [
  role("stock", "Inventory Coordinator", "River Books", 26, "Day", "qualified",
    "Weekly stock counts and delivery checks match both core duties.", "",
    "Reconcile incoming shipments and stock counts with the receiving team. Monday to Friday, 7 am to 3 pm."),
  role("shipping", "Shipping Associate", "Northline Supply", 24, "Evening", "qualified",
    "Your receiving experience includes checking orders against packing slips.", "",
    "Check orders, label outgoing cartons and record discrepancies. Tuesday to Saturday, 2 pm to 10 pm."),
  role("clerk", "Stock Clerk", "Pine Market", 23, "Night", "qualified",
    "You already count inventory and report shortages.", "",
    "Count merchandise and restock shelves. Sunday to Thursday, 10 pm to 6 am."),
  role("ops", "Operations Assistant", "Bay Goods", 28, "Day", "close",
    "You track stock discrepancies and work with delivery records.", "Excel formulas are not confirmed.",
    "Prepare weekly inventory reports in Excel and follow up on shortages. Weekdays, 9 am to 5 pm.", true),
  role("lead", "Warehouse Shift Lead", "Peak Outfitters", 33, "Evening", "stretch",
    "Your inventory experience covers the stock control part of this role.", "Supervising a team and scheduling shifts are not confirmed.",
    "Lead a receiving team, plan shifts and resolve stock discrepancies. Monday to Friday, 3 pm to 11 pm."),
];
type Role = typeof jobs[number];
const states = new Map<string, JobMatch["status"]>();
const now = () => new Date().toISOString();
let checked = now();
let preferences = { saved: true, titles: [] as string[], location: "Seattle", remoteOk: true, relocate: false, shift: "", pay: "" };
function matches() {
  const p = preferences;
  return jobs.filter(j => states.get(j.id) !== "hidden" && (!p.shift || p.shift === j.shift) &&
    j.pay >= Number(p.pay) && (!p.titles.length || p.titles.some(t => j.title.toLowerCase().includes(t.toLowerCase()))) &&
    (j.remote ? p.remoteOk : p.relocate || !p.location || j.location.toLowerCase().includes(p.location.toLowerCase())));
}

const original = "Counted stock every week and reported shortages.";
const revised = "Tracked weekly inventory counts and reported stock shortages.";
const profile: ProfileData = {
  contact: { legalName: "Sam Lee", preferredName: null, email: "sam@example.invalid", phone: null,
    city: "Seattle", region: "WA", country: null, suggested: null },
  jobs: [{ id: "store", employer: "Lake Street Books", title: "Stock associate", location: "Seattle, WA",
    employmentType: null, experienceKind: "paid", startYear: 2023, startMonth: 4, endYear: null, endMonth: null,
    isCurrent: true, reviewStatus: "user_confirmed",
    facts: [original, "Checked deliveries against packing slips."].map((text, i) =>
      ({ id: "line" + i, text, status: "user_confirmed", origin: "manual" })) }],
  skills: ["Inventory control", "Receiving", "Barcode scanning"].map((name, i) =>
    ({ id: "skill" + i, name, reviewStatus: i === 2 ? "suggested" : "user_confirmed" })),
  education: [], generalFacts: [], certifications: [], projects: [],
};
const versions: ResumeVersion[] = [];
function draft(target: string | null, kind: ResumeVersion["kind"]) {
  const lines: ResumeVersion["lines"] = [];
  const entries = profile.jobs.filter(j => j.reviewStatus === "user_confirmed").map((j, entry) => ({
    heading: j.title, sub: j.employer, dates: [j.startYear, j.isCurrent ? "present" : j.endYear].filter(Boolean).join(" to "),
    bullets: j.facts.filter(f => f.status === "user_confirmed")
      .sort((a, b) => target === "Shipping Associate" ? Number(b.text.includes("packing slips")) - Number(a.text.includes("packing slips")) : 0)
      .map((f, bullet) => {
      const text = f.text === original ? revised : f.text;
      lines.push({ section: 0, entry, bullet, original: f.text, text, rewritten: text !== f.text });
      return text;
    }),
  }));
  const skills = profile.skills.filter(s => s.reviewStatus === "user_confirmed").map(s => s.name);
  const version: ResumeVersion = {
    id: "v" + versions.length, kind, target, createdAt: now(), approvedAt: null, status: "draft", aiSource: "sample",
    message: "Sample wording only. This preview uses work, skills and contact details.", questions: [], lines,
    doc: { name: profile.contact?.preferredName || profile.contact?.legalName || "", contact: [profile.contact?.email ?? ""], headline: target ? "Target role: " + target : null,
      summary: null, sections: [{ kind: "entries", title: "Experience", entries },
        { kind: "skills", title: "Skills", groups: [{ name: "Skills", skills }] }] },
  };
  versions.unshift(version);
  return version;
}
draft(null, "base");

function kit(job: Role) {
  const version = draft(job.title, "tailored");
  const evidence = version.lines[0]?.text;
  return {
    id: job.id, posting: job, match: job, status: "ready", appliedAt: null as string | null,
    resumeVersionId: version.id, message: "Sample kit. No employer is connected.",
    letter: { source: "template", dropped: 0, editedByPerson: false, paragraphs: [
      "I am applying for the " + job.title + " position at " + job.company + ".",
      ...(evidence ? [evidence] : []),
      "Thank you for considering my application.",
    ] },
    answers: [
      { question: "What relevant work have you done?", kind: "factual", answer: evidence ?? null },
      { question: "What is your salary history?", kind: "sensitive", answer: null },
    ],
  };
}
const applications = new Map<string, ReturnType<typeof kit>>();
function lock(version: ResumeVersion) {
  version.status = "approved";
  version.approvedAt = now();
}
function unavailable(): never {
  throw new ApiError(400, "demo", "This action is unavailable in the sample. Exit the demo to use your own profile.");
}

export function sampleRequest(path: string, body: unknown): unknown {
  const url = new URL(path, location.origin);
  const [, , group, id, action, index] = url.pathname.split("/");
  const input = (body ?? {}) as Record<string, unknown>;
  if (group === "me") return { user: { id: "sample", displayName: "Sam Lee", email: "sam@example.invalid" } };
  if (group === "jobs") {
    const list = matches();
    const count = (tier: string) => list.filter(j => j.tier === tier).length;
    const counts = { qualified: count("qualified"), close: count("close"), stretch: count("stretch") };
    if (id === "overview") return { employers: jobs.length, openJobs: jobs.length, lastChecked: checked, counts, preferences };
    if (id === "preferences") {
      preferences = { ...preferences, ...input };
      return {};
    }
    if (id === "search") {
      checked = now();
      return { ...counts, scanned: jobs.length, checking: false };
    }
    if (id === "matches" && action && index === "status") {
      states.set(action, input.status as JobMatch["status"]);
      return {};
    }
    if (id === "postings") return { posting: jobs.find(j => j.id === action) ?? unavailable() };
    if (!id) {
      const results = url.searchParams.has("saved") ? jobs.filter(j => states.get(j.id) === "saved")
        : list.filter(j => j.tier === url.searchParams.get("tier"));
      return { jobs: results.map(j => ({ ...j, status: states.get(j.id) ?? "new" })) };
    }
  }
  if (group === "resumes") {
    if (!id) return body ? draft(input.target as string | null, "base") : { resumes: versions.filter(v => v.kind === "base") };
    const version = versions.find(v => v.id === id) ?? unavailable();
    if (!body) return { resume: version };
    if (!version.doc || version.status === "approved") return unavailable();
    if (action === "approve") lock(version);
    else if (action === "lines") {
      const line = version.lines[Number(index)] ?? unavailable();
      line.text = input.revert ? line.original : String(input.text);
      line.rewritten = line.text !== line.original;
      line.edited = !input.revert;
      const section = version.doc.sections[line.section];
      if (section?.kind === "entries") section.entries[line.entry]!.bullets[line.bullet] = line.text;
    } else if ("headline" in input) version.doc.headline = input.headline as string | null;
    else if ("summary" in input) version.doc.summary = input.summary as string | null;
    else return unavailable();
    return {};
  }
  if (group === "applications") {
    const key = String(id === "for-job" ? action : id ?? input.postingId);
    const job = jobs.find(j => j.id === key) ?? unavailable();
    const app = applications.get(key);
    if (id === "for-job") return { posting: job, applicationId: app?.id ?? null };
    if (!id && body) {
      if (!app) applications.set(key, kit(job));
      return { id: key };
    }
    if (!app) return unavailable();
    if (!body) return { application: app };
    if (app.status === "applied") return unavailable();
    if (action === "letter") {
      app.letter.paragraphs = input.paragraphs as string[];
      app.letter.editedByPerson = true;
    } else if (action === "applied") {
      app.status = "applied";
      app.appliedAt = now();
      lock(versions.find(v => v.id === app.resumeVersionId)!);
    } else return unavailable();
    return {};
  }
  if (group === "profile") {
    const collections = new Map<string, { id: string; reviewStatus: string }[]>([
      ["employment", profile.jobs], ["skill", profile.skills], ["education", profile.education],
      ["project", profile.projects], ["certification", profile.certifications],
    ]);
    const facts = profile.jobs.flatMap(j => j.facts);
    const all = [...collections.values()].flat();
    if (!id) {
      const visible = structuredClone(profile);
      visible.jobs = visible.jobs.filter(j => j.reviewStatus !== "rejected");
      for (const job of visible.jobs) job.facts = job.facts.filter(f => f.status !== "rejected");
      visible.skills = visible.skills.filter(s => s.reviewStatus !== "rejected");
      visible.education = visible.education.filter(e => e.reviewStatus !== "rejected");
      visible.projects = visible.projects.filter(p => p.reviewStatus !== "rejected");
      visible.certifications = visible.certifications.filter(c => c.reviewStatus !== "rejected");
      return { profile: visible };
    }
    const pending = all.filter(item => item.reviewStatus === "suggested");
    if (id === "pending") return { pending: pending.length };
    if (id === "confirm-all") {
      pending.forEach(item => item.reviewStatus = "user_confirmed");
      return { confirmed: pending.length };
    }
    if (id === "contact") return Object.assign(profile.contact!, input);
    if (id === "fact") {
      if (action) {
        const fact = facts.find(f => f.id === action) ?? unavailable();
        return Object.assign(fact, input);
      }
      const owner = profile.jobs.find(j => j.id === input.ownerId) ?? unavailable();
      owner.facts.push({ text: String(input.text), id: crypto.randomUUID(), status: "user_confirmed", origin: "manual" });
      return {};
    }
    const items = collections.get(id) ?? unavailable();
    if (!action) {
      const item = { ...input, id: crypto.randomUUID(), reviewStatus: "user_confirmed", facts: [] };
      items.push(item);
      return {};
    }
    const item = items.find(i => i.id === action) ?? unavailable();
    if (index === "review") item.reviewStatus = String(input.status);
    else Object.assign(item, input);
    return {};
  }
  return unavailable();
}
