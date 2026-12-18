import type { MatchInput, Preferences, MatchResult } from "./match.ts";
import { US_STATES } from "./states.ts";
import industries from "./industries.json" with { type: "json" };
import { parsePay } from "./pay.ts";

export interface Eligibility extends Pick<MatchResult, "reasons" | "gaps" | "hourlyPay"> {
  drop: boolean;
  stretch: boolean;
  years: number | null;
  onsite: boolean;
}

const states = Object.entries(US_STATES).sort((a, b) => b[1].length - a[1].length);
const statePattern = new RegExp("\\b(" + states.map(([code, name]) => name + "|" + code).join("|") + ")\\b", "gi");

export function stateCode(value?: string | null) {
  const token = value?.trim().toLowerCase();
  return states.find(([code, name]) => token === code || token === name)?.[0];
}

function stateList(text: string) {
  return [...text.matchAll(statePattern)]
    .filter(([word]) => word.length > 2 || word === word.toUpperCase() || !/^(or|in|me|hi|ok|id|de|la|ma)$/i.test(word))
    .map(([word]) => stateCode(word));
}

const zones: Record<string, string> = {
  eastern: "Eastern", est: "Eastern", edt: "Eastern", et: "Eastern", new_york: "Eastern",
  central: "Central", cst: "Central", cdt: "Central", ct: "Central", chicago: "Central",
  mountain: "Mountain", mst: "Mountain", mdt: "Mountain", mt: "Mountain", denver: "Mountain", phoenix: "Mountain",
  pacific: "Pacific", pst: "Pacific", pdt: "Pacific", pt: "Pacific", los_angeles: "Pacific",
  alaska: "Alaska", anchorage: "Alaska", hawaii: "Hawaii", honolulu: "Hawaii",
};
export function timeZone(value?: string | null) {
  const key = value?.toLowerCase().split("/").pop() ?? "";
  return Object.hasOwn(zones, key) ? zones[key] : undefined;
}

const blocked = /\b(?:unable to work with candidates from|not able to hire in|cannot hire in|can't hire in|not hiring in|excluded states|states excluded|ineligible states|cannot employ in|not available in|not allowed in|cannot hire candidates in|not eligible in|except for|excluding)\b/i;
const allowed = /\b(?:must (?:reside|live|be (?:a )?(?:permanent )?residents?|be based|be located) in|(?:can )?only hire in|hiring only in|eligible states|allowed states|must be residents? of|candidates currently residing in)\b/i;
const zonePattern = /\b(eastern|central|mountain|pacific|alaska|hawaii|[ecmp][sd]t)\b/gi;
const soft = /\b(prefer\w*|nice[ -]to[ -]have|bonus|optional|a plus|not required)\b/i;
const physical = /\b(hybrid|on[ -]?site|in[ -]office|must be located within|must live within|commuting distance|days? (?:a week )?in (?:the )?office)\b/i;

function contains(text: string, term: string) {
  return (" " + text.toLowerCase().replace(/[^a-z0-9]+/g, " ") + " ").includes(" " + term.toLowerCase().replace(/[^a-z0-9]+/g, " ") + " ");
}

function requiredYears(lines: string[]) {
  let optional = false;
  let requirements = false;
  let best: { years: number; quote: string } | undefined;
  for (const line of lines) {
    if (/^(preferred qualifications|nice[ -]to[ -]haves?|bonus(?: skills)?|preferred skills|preferred):?$/i.test(line)) optional = true;
    if (/^(minimum |required )?(requirements|qualifications|experience|skills|what you.ll need):?$/i.test(line)) {
      optional = false;
      requirements = true;
    }
    if (/^(benefits|responsibilities|about us|perks):?$/i.test(line)) requirements = false;
    for (const clause of line.split(/[;,]|\bbut\b|\band\s+(?=\d+\+?\s+years?)/i)) {
      if (soft.test(clause) || (optional && !/\brequired\b/i.test(clause))) continue;
      if (!requirements && !/\b(experience|minimum|require\w*|must|at least)\b/i.test(clause)) continue;
      if (/\b(?:our (?:company|team)|we have|in business|combined experience)\b/i.test(clause)) continue;
      const m = clause.match(/\b(\d{1,2})\s*\+?\s*(?:(?:-|\u2013|to)\s*\d+\s*|or more\s+)?years?\b/i);
      if (m && (!best || Number(m[1]) < best.years)) best = { years: Number(m[1]), quote: line };
    }
  }
  return best;
}

const industryPatterns = Object.entries(industries).map(([key, terms]) => ({
  key, pattern: new RegExp("\\b(?:" + terms.join("|") + ")\\b", "i"),
}));

export function checkEligibility(job: MatchInput, prefs: Preferences, now = Date.now()): Eligibility {
  // Keep punctuation and decimal points intact so quotes can be found in the original.
  const lines = job.description.split(/\n+|(?<!\b[A-Za-z]\.)(?<=[.!?])\s+/).map(s => s.trim()).filter(Boolean);
  const pay = parsePay(job.payText, lines);
  const required = requiredYears(lines);
  const result: Eligibility = {
    drop: false, stretch: false, onsite: false, years: required?.years ?? null,
    hourlyPay: pay?.label ?? null, reasons: [], gaps: [],
  };
  function note(kind: MatchResult["gaps"][number]["kind"], decision: "keep" | "flag" | "drop", why: string, quote?: string) {
    if (decision === "drop") result.drop = true;
    const text = quote ? why + ' "' + quote + '"' : why;
    (decision === "keep" ? result.reasons : result.gaps).push({ kind, text, decision, quote });
  }

  const region = stateCode(prefs.homeState) ?? stateCode(prefs.location?.split(",").pop()) ??
    stateCode(prefs.location?.match(/\b[A-Z]{2}$/)?.[0]);
  const city = prefs.homeCity || prefs.location?.split(",")[0]?.trim();
  const zone = timeZone(prefs.timeZone);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const deny = blocked.exec(line);
    const rule = deny ?? allowed.exec(line);
    if (rule) {
      let quote = line;
      let tail = line.slice(rule.index + rule[0].length).split(";")[0]!;
      if (tail.trimEnd().endsWith(":")) {
        for (let j = i + 1; j < lines.length; j++) {
          const next = lines[j]!;
          if (!stateList(next).length || next.replace(statePattern, "").replace(/\b(and|or)\b|[\s,*/.\u2022-]/gi, "")) break;
          tail += " " + next;
          quote += "\n" + next;
        }
      }
      const list = stateList(tail);
      if (list.length) {
        const reject = region && (deny ? list.includes(region) : !list.includes(region));
        note("location", !region ? "flag" : reject ? "drop" : "keep",
          !region ? "Check your state" : reject ? "State not eligible" : "Your state qualifies", quote);
      }
    }

    if (/\b(?:eastern|central|mountain|pacific|alaska|hawaii)\s+(?:(?:standard|daylight) )?time\b|\b[ecmp][sd]t\b/i.test(line)) {
      const matches = [...line.matchAll(zonePattern)].map(m => timeZone(m[0]));
      const hard = /\b(reside|residing|located|based|must|only|required|united states)\b/i.test(line) ||
        /^(?:mountain|central|eastern|pacific)(?: or \w+)? time(?: zones?)?[.!]?$/i.test(line);
      if (matches.length && (soft.test(line) || hard)) {
        if (soft.test(line) || !zone) note("location", "flag", soft.test(line) ? "Time zone preference" : "Check your time zone", line);
        else if (matches.includes(zone)) note("location", "keep", "Time zone matches", line);
        else note("location", "drop", "Outside the required time zones", line);
      }
    }

    if ((physical.test(line) || (/^location:/i.test(line) && !/remote/i.test(line))) &&
        !/\b(no|never|without) (?:on[ -]?site|in[ -]office|hybrid)|no office|not required/i.test(line)) {
      result.onsite = true;
      const namesPlace = /\b(?:in|within|at|of)\s+(?:\d+ miles? of )?[a-z]|^location:|,\s*[A-Z]{2}\b/i.test(line);
      const place = namesPlace || (city && contains(line, city)) ? line : job.location ?? "";
      const officeState = stateCode(place.split(",")[1]?.trim().replace(/[.!?]$/, ""));
      const nearby = city && !stateCode(city) && contains(place, city) && (!officeState || !region || officeState === region);
      if (soft.test(line) || !city || stateCode(city)) note("location", "flag", "Verify commuting distance", line);
      else if (nearby) note("location", "keep", "Office city matches. Check the commute", line);
      else note("location", "drop", "No nearby office confirmed", line);
    }
  }

  const sources = [job.company, job.title, ...lines];
  for (const { key, pattern } of industryPatterns) {
    if (!prefs.excludeIndustries?.includes(key)) continue;
    const hit = sources.find(s => pattern.test(s));
    if (hit) note("other", "drop", "Excluded industry (" + key + ")", hit);
  }
  for (const word of prefs.excludeKeywords ?? []) {
    const hit = sources.find(s => s.toLowerCase().includes(word.toLowerCase()));
    if (hit) note("other", "drop", "Excluded keyword (" + word + ")", hit);
  }
  if (required) {
    const max = prefs.maxYearsRequired;
    result.stretch = max != null && required.years === max;
    if (max != null && required.years > max) note("experience", "drop", "Above your experience limit", required.quote);
    else if (result.stretch) note("experience", "flag", "Stretch at your experience limit", required.quote);
    else note("experience", "keep", "Experience requirement", required.quote);
  }
  if (!pay) note("pay", "flag", "Pay not posted");
  else if (pay.top != null && prefs.minHourly != null && pay.top < prefs.minHourly) note("pay", "drop", "Below your pay floor", pay.quote);
  else note("pay", "keep", pay.label, pay.quote);

  if (!job.postedAt) note("other", "flag", "Date unknown");
  else {
    const stale = now - job.postedAt.getTime() > (prefs.maxAgeDays ?? 21) * 86400000;
    note("other", stale ? "drop" : "keep", stale ? "Older than your age limit" : "Posted", job.postedAt.toISOString());
  }
  return result;
}
