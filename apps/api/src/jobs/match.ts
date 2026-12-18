import { normalise } from "@eos/ai";
import type { schema } from "@eos/db";
import type { ConfirmedProfile } from "../resume/build.ts";

/**
 * Matching by rules, in code. Fast, free and explainable: every reason and
 * every gap is a plain sentence a person can check against the post. Used on
 * every open job; the AI (when connected) only looks again at the best few.
 *
 * Tiers:
 *  - qualified: the title fits and you show most of what they ask for
 *  - close: a good part fits; one or two things are missing
 *  - stretch: a step up or sideways, but your history gives you a real case
 */

export type Tier = "qualified" | "close" | "stretch";
type Note = schema.MatchNote;

export interface Preferences {
  /** Roles the person wants, in their words. */
  titles: string[];
  /** City and state, or region, as typed. */
  location: string | null;
  remoteOk: boolean;
  relocate: boolean;
}

export interface MatchInput {
  title: string;
  company: string;
  location: string | null;
  remote: boolean;
  description: string;
}

export interface MatchResult {
  tier: Tier;
  score: number;
  reasons: Note[];
  gaps: Note[];
}

const STOP = new Set(
  "a an and or the of for to in on at with by from as is are be your you we our us this that it will can i ii iii iv v new our team role job work working full time part based".split(" "),
);
// Title words too common to mean anything alone ("Warehouse Associate" is not like "Sales Associate").
const GENERIC = new Set(["associate", "specialist", "representative", "rep", "coordinator", "assistant", "analyst", "manager", "operation", "engineer", "executive", "partner", "account", "officer", "agent", "member", "professional", "intern", "generalist", "consultant", "administrator"]);
const SENIOR = new Set(["senior", "sr", "staff", "principal", "lead", "head", "director", "manager", "vp", "chief", "architect"]);
// "Staff" is left out on purpose: "Staff Accountant" is an entry-level title.
const SENIOR_TITLE_WORDS = new Set(["senior", "sr", "principal", "lead", "head", "director", "vp", "chief"]);

const stem = (w: string) => (w.length > 4 && w.endsWith("ies") ? w.slice(0, -3) + "y" : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
export function words(s: string): string[] {
  return normalise(s)
    .trim()
    .split(" ")
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map(stem);
}

const US_STATES: Record<string, string> = {
  al: "alabama", ak: "alaska", az: "arizona", ar: "arkansas", ca: "california", co: "colorado", ct: "connecticut", de: "delaware", fl: "florida", ga: "georgia",
  hi: "hawaii", id: "idaho", il: "illinois", in: "indiana", ia: "iowa", ks: "kansas", ky: "kentucky", la: "louisiana", me: "maine", md: "maryland",
  ma: "massachusetts", mi: "michigan", mn: "minnesota", ms: "mississippi", mo: "missouri", mt: "montana", ne: "nebraska", nv: "nevada", nh: "new hampshire", nj: "new jersey",
  nm: "new mexico", ny: "new york", nc: "north carolina", nd: "north dakota", oh: "ohio", ok: "oklahoma", or: "oregon", pa: "pennsylvania", ri: "rhode island", sc: "south carolina",
  sd: "south dakota", tn: "tennessee", tx: "texas", ut: "utah", vt: "vermont", va: "virginia", wa: "washington", wv: "west virginia", wi: "wisconsin", wy: "wyoming", dc: "district of columbia",
};
const STATE_NAMES = new Set(Object.values(US_STATES));

/** Is this place in the United States, as far as the text says? Null when it does not say. */
export function inUS(loc: string): boolean | null {
  const n = normalise(loc);
  if (/ (united states|usa|us|u s|america) /.test(n)) return true;
  for (const name of STATE_NAMES) if (n.includes(` ${name} `)) return true;
  if (/, ?([A-Z]{2})\b/.test(loc) && US_STATES[(loc.match(/, ?([A-Z]{2})\b/)?.[1] ?? "").toLowerCase()]) return true;
  if (/ (uk|united kingdom|canada|germany|ireland|india|singapore|australia|japan|france|spain|netherlands|brazil|mexico|poland|israel|london|toronto|dublin|berlin|sydney|tokyo|paris|amsterdam|bangalore|bengaluru|ontario|quebec|british columbia|alberta|vancouver|montreal|emea|apac|europe|latam|philippines|colombia|argentina|korea|china|hong kong|taiwan|switzerland|sweden|denmark|norway|finland|italy|portugal|belgium|austria|czech|romania|south africa|nigeria|kenya|uae|dubai|saudi|new zealand) /.test(n)) return false;
  return null;
}

function locationFit(p: MatchInput, prefs: Preferences): { ok: boolean; note: Note | null } {
  const loc = p.location ?? "";
  const us = loc ? inUS(loc) : null;
  if (p.remote) {
    if (!prefs.remoteOk) return { ok: false, note: null };
    if (us === false) return { ok: false, note: null };
    return { ok: true, note: { kind: "location", text: "Remote" } };
  }
  if (!prefs.location) return { ok: us !== false, note: null };
  const parts = prefs.location.split(/[,/]/).map((s) => s.trim()).filter(Boolean);
  const city = parts[0] ?? "";
  const stateRaw = (parts[1] ?? "").toLowerCase();
  const state = US_STATES[stateRaw] ?? stateRaw;
  const n = normalise(loc);
  const cityHit = city.length > 2 && n.includes(normalise(city));
  // Only a two-letter code is matched as a pattern, so typed text never becomes part of a regular expression.
  const stateHit = !!state && (n.includes(` ${state} `) || (/^[a-z]{2}$/.test(stateRaw) && new RegExp(`\\b${stateRaw}\\b`, "i").test(loc)));
  if (cityHit) return { ok: true, note: { kind: "location", text: `In ${loc}` } };
  if (prefs.relocate && us !== false) return { ok: true, note: { kind: "location", text: `In ${loc || "a place not stated"} (you said you would move)` } };
  if (stateHit) return { ok: true, note: { kind: "location", text: `In ${loc}, in your state` } };
  return { ok: false, note: null };
}

/** The lines of a post that say what they want: bullets under a requirements-like heading, or all bullets. */
export function requirementLines(description: string): string[] {
  const lines = description.split("\n");
  const out: string[] = [];
  let inReq = false;
  for (const raw of lines) {
    const l = raw.trim();
    if (!l) continue;
    const isBullet = /^[-*•]\s/.test(l);
    if (!isBullet && l.length < 80) {
      inReq = /requir|qualif|you have|you bring|you.?ll need|need to have|looking for|about you|must have|skills|experience|who you are|what you bring/i.test(l);
      continue;
    }
    if (isBullet && inReq) out.push(l.replace(/^[-*•]\s+/, ""));
  }
  if (out.length === 0) for (const l of lines) if (/^[-*•]\s/.test(l.trim())) out.push(l.trim().replace(/^[-*•]\s+/, ""));
  return out.filter((l) => l.length >= 12 && l.length <= 400).slice(0, 25);
}

export interface ProfileTerms {
  titles: string[][];
  titleText: string[];
  /** Titles the person has actually held (the rest are roles they want). */
  held: Set<string>;
  phrases: { text: string; norm: string }[];
  vocab: Set<string>;
  years: number | null;
  hasDegree: boolean;
  senior: boolean;
}

export function profileTerms(p: ConfirmedProfile, prefs: Preferences, years: number | null): ProfileTerms {
  const titleText = [...new Set([...prefs.titles, ...p.jobs.map((j) => j.title)].map((t) => t.trim()).filter(Boolean))];
  const phrases = [...p.skills, ...p.certifications.map((c) => c.name)]
    .map((t) => ({ text: t, norm: normalise(t) }))
    .filter((x) => x.norm.trim().length >= 2);
  const vocab = new Set<string>();
  for (const s of [...titleText, ...p.skills, ...p.jobs.flatMap((j) => j.facts.map((f) => f.text)), ...p.generalFacts.map((f) => f.text)]) {
    for (const w of words(s)) if (w.length > 2) vocab.add(w);
  }
  return {
    titles: titleText.map((t) => words(t).filter((w) => !SENIOR.has(w))),
    titleText,
    held: new Set(p.jobs.map((j) => j.title.trim())),
    phrases,
    vocab,
    years,
    hasDegree: p.education.some((e) => /bachelor|master|degree|b\.?a\b|b\.?s\b|\bbs\b|\bba\b|ph\.?d|mba|associate/i.test(`${e.credential ?? ""}`) && e.status === "completed"),
    senior: p.jobs.some((j) => words(j.title).some((w) => SENIOR_TITLE_WORDS.has(w) || w === "manager" || w === "supervisor")),
  };
}

/**
 * How much each title word says. Words in many job titles ("associate",
 * "manager", "specialist") count for little; rare ones ("technician",
 * "desk") count for a lot. Worked out from the titles being matched.
 */
export type TitleWeights = (w: string) => number;
export function titleWeights(titles: string[]): TitleWeights {
  const df = new Map<string, number>();
  for (const t of titles) for (const w of new Set(words(t))) df.set(w, (df.get(w) ?? 0) + 1);
  const n = Math.max(titles.length, 1);
  return (w) => Math.log((n + 1) / ((df.get(w) ?? 0) + 1)) + 0.1;
}
const flat: TitleWeights = () => 1;

function titleScore(postTitle: string, t: ProfileTerms, weight: TitleWeights): { score: number; best: string | null } {
  const pw = [...new Set(words(postTitle).filter((w) => !SENIOR.has(w)))];
  if (pw.length === 0) return { score: 0, best: null };
  const postTotal = pw.reduce((s, w) => s + weight(w), 0);
  let best = 0;
  let bestTitle: string | null = null;
  t.titles.forEach((tw, i) => {
    if (tw.length === 0) return;
    const hits = pw.filter((w) => tw.includes(w));
    // A match on generic words alone ("associate") is no match.
    if (hits.every((w) => GENERIC.has(w))) return;
    const hitWeight = hits.reduce((s, w) => s + weight(w), 0);
    const ownTotal = [...new Set(tw)].reduce((s, w) => s + weight(w), 0);
    // Share of the post's title you cover, and share of your own title that is in it, by how telling each word is.
    const s = (hitWeight / postTotal) * 0.6 + (ownTotal ? hitWeight / ownTotal : 0) * 0.4;
    if (s > best) {
      best = s;
      bestTitle = t.titleText[i] ?? null;
    }
  });
  return { score: best, best: bestTitle };
}

const list = (xs: string[], n = 4) => (xs.length <= n ? xs.join(", ") : `${xs.slice(0, n).join(", ")} and ${xs.length - n} more`);

export function matchJob(p: MatchInput, terms: ProfileTerms, prefs: Preferences, weight: TitleWeights = flat): MatchResult | null {
  const where = locationFit(p, prefs);
  if (!where.ok) return null;
  const title = titleScore(p.title, terms, weight);
  // Cheap early exit: nothing in the title and no shared skill words in the post at all.
  const postWords = new Set(words(`${p.title} ${p.description.slice(0, 6000)}`));
  const shared = [...terms.vocab].filter((w) => postWords.has(w)).length;
  if (title.score === 0 && shared < 3) return null;

  const reqs = requirementLines(p.description);
  const nReq = reqs.map((r) => ({ text: r, norm: normalise(r) }));
  const metSkills = new Set<string>();
  let met = 0;
  let partly = 0;
  for (const r of nReq) {
    const skill = terms.phrases.find((ph) => r.norm.includes(ph.norm));
    if (skill) {
      met++;
      metSkills.add(skill.text);
      continue;
    }
    const overlap = words(r.text).filter((w) => w.length > 3 && terms.vocab.has(w)).length;
    if (overlap >= 2) partly++;
  }
  const coverage = reqs.length ? (met + 0.5 * partly) / reqs.length : Math.min(1, shared / 12);

  const reasons: Note[] = [];
  const gaps: Note[] = [];
  const held = title.best !== null && terms.held.has(title.best);
  if (title.score >= 0.5 && title.best) reasons.push({ kind: "title", text: held ? `Close to your title: ${title.best}` : `Matches a role you want: ${title.best}` });
  else if (title.score >= 0.25 && title.best) reasons.push({ kind: "title", text: held ? `Related to your work as ${title.best}` : `Related to a role you want: ${title.best}` });
  // Skills named anywhere in the post count as a reason, even outside a requirements list.
  const allSkills = terms.phrases.filter((ph) => normalise(`${p.title}\n${p.description}`).includes(ph.norm)).map((ph) => ph.text);
  const skillsShown = [...new Set([...metSkills, ...allSkills])];
  if (skillsShown.length) reasons.push({ kind: "skill", text: `They mention ${skillsShown.length === 1 ? "a skill" : "skills"} you have: ${list(skillsShown)}` });
  if (reqs.length >= 3) {
    const share = Math.round(((met + partly) / reqs.length) * 100);
    if (share >= 30) reasons.push({ kind: "other", text: `Your history touches about ${share}% of what they list` });
  }

  // Years asked for, from lines that talk about experience.
  let yearsScore = 0.6;
  const yearsWanted = reqs
    .filter((r) => /experience|years/i.test(r))
    .map((r) => r.match(/(\d{1,2})\s*\+?\s*(?:or more\s+)?years?/i)?.[1])
    .filter((x): x is string => !!x)
    .map(Number)
    .filter((n) => n >= 1 && n <= 30);
  if (yearsWanted.length) {
    const want = Math.min(...yearsWanted);
    const have = terms.years ?? 0;
    if (have >= want) {
      yearsScore = 1;
      reasons.push({ kind: "experience", text: `They ask for ${want}+ years; your dates show ${have}` });
    } else if (want - have <= 2) {
      yearsScore = 0.5;
      gaps.push({ kind: "experience", text: `They ask for ${want}+ years; your dates show ${have || "less than 1"}` });
    } else {
      yearsScore = 0.1;
      gaps.push({ kind: "experience", text: `They ask for ${want}+ years; your dates show ${have || "less than 1"}` });
    }
  }

  let penalty = 0;
  const degreeLine = reqs.find((r) => /bachelor|\bb\.?s\.?\b|\bb\.?a\.?\b|degree/i.test(r));
  if (degreeLine && !terms.hasDegree) {
    const soft = /equivalent|or similar|preferred|nice to have|bonus|plus\b/i.test(degreeLine);
    penalty += soft ? 0.03 : 0.1;
    gaps.push({ kind: "education", text: soft ? "They mention a degree, but say equivalent experience counts" : "They ask for a degree; your profile does not list one" });
  }
  const postSenior = words(p.title).some((w) => SENIOR_TITLE_WORDS.has(w));
  if (postSenior && !terms.senior) {
    penalty += 0.12;
    gaps.push({ kind: "title", text: "A more senior title than you have held" });
  }
  if (where.note) reasons.push(where.note);

  // Either a strong title fit or a strong fit on what they ask for can carry a job.
  const byTitle = 0.5 * title.score + 0.35 * coverage + 0.15 * yearsScore;
  const bySkills = 0.2 * title.score + 0.65 * coverage + 0.15 * yearsScore;
  const score = Math.max(0, Math.min(1, Math.max(byTitle, skillsShown.length >= 2 ? bySkills : 0) - penalty));
  let tier: Tier | null = null;
  if (score >= 0.58 && (title.score >= 0.5 || coverage >= 0.7) && gaps.length <= 1) tier = "qualified";
  else if (score >= 0.42) tier = "close";
  else if (score >= 0.28 && (title.score >= 0.25 || skillsShown.length >= 2)) tier = "stretch";
  if (!tier) return null;
  return { tier, score: Math.round(score * 1000) / 1000, reasons: reasons.slice(0, 5), gaps: gaps.slice(0, 4) };
}
