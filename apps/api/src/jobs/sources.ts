/**
 * Public job feeds: Greenhouse, Lever and Ashby. Each is turned into one
 * plain shape. Descriptions are converted from HTML to plain text here, so
 * no markup from a job site ever reaches a page or the AI as markup.
 *
 * Only these three API hosts are ever called, with a board name we have
 * checked. A link a person pastes is never fetched as given: we read the
 * board name (and job id) out of it and call the fixed API host ourselves.
 */

export type Ats = "greenhouse" | "lever" | "ashby";

export interface NormalPosting {
  externalId: string;
  title: string;
  company: string;
  location: string | null;
  remote: boolean;
  employmentType: string | null;
  payText: string | null;
  url: string | null;
  applyUrl: string | null;
  description: string;
  postedAt: Date | null;
}

export const MAX_DESCRIPTION = 20_000;
const TOKEN_RE = /^[A-Za-z0-9._-]{1,100}$/;

export function feedUrl(ats: Ats, token: string): string {
  if (!TOKEN_RE.test(token)) throw new Error("bad board name");
  const t = encodeURIComponent(token);
  if (ats === "greenhouse") return `https://boards-api.greenhouse.io/v1/boards/${t}/jobs?content=true`;
  if (ats === "lever") return `https://api.lever.co/v0/postings/${t}?mode=json`;
  return `https://api.ashbyhq.com/posting-api/job-board/${t}?includeCompensation=true`;
}

/**
 * Read a careers or job link. Returns the board (and job id, if the link is to
 * one job), or null for any other site.
 */
export function boardFromUrl(raw: string): { ats: Ats; token: string; jobId: string | null } | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.toLowerCase();
  const parts = u.pathname.split("/").filter(Boolean);
  const ok = (token: string | undefined, jobId: string | null = null) =>
    token && TOKEN_RE.test(token) && (jobId === null || /^[A-Za-z0-9-]{1,100}$/.test(jobId)) ? { token, jobId } : null;
  let found: { token: string; jobId: string | null } | null = null;
  let ats: Ats | null = null;
  if (host === "boards.greenhouse.io" || host === "job-boards.greenhouse.io") {
    ats = "greenhouse";
    // /{board} or /{board}/jobs/{id}; also ?for={board}&token={id} on embedded boards
    const forParam = u.searchParams.get("for");
    if (forParam) found = ok(forParam, u.searchParams.get("token"));
    else found = ok(parts[0], parts[1] === "jobs" ? (parts[2] ?? null) : null);
  } else if (host === "jobs.lever.co") {
    ats = "lever";
    found = ok(parts[0], parts[1] ?? null);
  } else if (host === "jobs.ashbyhq.com") {
    ats = "ashby";
    found = ok(parts[0], parts[1] && parts[1] !== "application" ? parts[1] : null);
  }
  return ats && found ? { ats, ...found } : null;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "-", mdash: "-", rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', hellip: "...", bull: "-", middot: "-" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,8});/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return code > 0 && code < 0x110000 && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : "";
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/**
 * Remove <script> and <style> blocks in one pass (no backtracking regex, so
 * many unclosed tags cannot slow it down). An unclosed block runs to the end.
 */
function dropScripts(html: string): string {
  const lower = html.toLowerCase();
  let out = "";
  let i = 0;
  for (;;) {
    const s = lower.indexOf("<script", i);
    const t = lower.indexOf("<style", i);
    const start = s < 0 ? t : t < 0 ? s : Math.min(s, t);
    if (start < 0) return out + html.slice(i);
    out += html.slice(i, start) + " ";
    const close = lower.indexOf(start === s ? "</script" : "</style", start);
    if (close < 0) return out;
    const end = lower.indexOf(">", close);
    if (end < 0) return out;
    i = end + 1;
  }
}

/** HTML to readable plain text. Linear-time; block tags become line breaks, list items get a dash. */
export function htmlToText(html: string, max = MAX_DESCRIPTION): string {
  const s = html.length > 400_000 ? html.slice(0, 400_000) : html;
  const out = dropScripts(s)
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?(p|div|ul|ol|li|h[1-6]|section|article|tr|table|header|footer)\b[^>]*>/gi, "\n")
    .replace(/<[^>]{0,2000}>/g, "")
    .replace(/[<>]/g, " ");
  return tidy(decodeEntities(out)).slice(0, max);
}

function tidy(s: string): string {
  return s
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t ]+/g, " ")
    .split("\n")
    .map((l) => l.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const httpsUrl = (v: unknown): string | null => {
  const s = str(v);
  if (!s) return null;
  try {
    return new URL(s).protocol === "https:" ? s : null;
  } catch {
    return null;
  }
};
const date = (v: unknown): Date | null => {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
const looksRemote = (...xs: (string | null | undefined)[]) => xs.some((x) => !!x && /\bremote\b/i.test(x));

function clean(p: NormalPosting): NormalPosting | null {
  if (!p.externalId || !p.title) return null;
  return {
    ...p,
    title: p.title.replace(/\s+/g, " ").trim().slice(0, 300),
    company: p.company.slice(0, 200),
    location: p.location?.slice(0, 300) ?? null,
    payText: p.payText?.slice(0, 200) ?? null,
    description: p.description.slice(0, MAX_DESCRIPTION),
  };
}

export function parseGreenhouse(json: unknown, company: string): NormalPosting[] {
  const jobs = (json as { jobs?: unknown[] })?.jobs;
  if (!Array.isArray(jobs)) throw new Error("not a Greenhouse feed");
  return jobs
    .map((j) => {
      const o = j as Record<string, unknown>;
      const location = str((o.location as { name?: unknown })?.name);
      // Greenhouse escapes its HTML once more: decode, then convert.
      const content = typeof o.content === "string" ? htmlToText(decodeEntities(o.content)) : "";
      return clean({
        externalId: String(o.id ?? ""),
        title: str(o.title) ?? "",
        company: str(o.company_name) ?? company,
        location,
        remote: looksRemote(location),
        employmentType: null,
        payText: null,
        url: httpsUrl(o.absolute_url),
        applyUrl: httpsUrl(o.absolute_url),
        description: content,
        postedAt: date(o.first_published) ?? date(o.updated_at),
      });
    })
    .filter((x): x is NormalPosting => x !== null);
}

export function parseLever(json: unknown, company: string): NormalPosting[] {
  if (!Array.isArray(json)) throw new Error("not a Lever feed");
  return json
    .map((j) => {
      const o = j as Record<string, unknown>;
      const cat = (o.categories ?? {}) as Record<string, unknown>;
      const lists = Array.isArray(o.lists)
        ? (o.lists as { text?: unknown; content?: unknown }[]).map((l) => `${str(l.text) ?? ""}\n${typeof l.content === "string" ? htmlToText(l.content) : ""}`).join("\n\n")
        : "";
      const salary = o.salaryRange as { min?: number; max?: number; currency?: string; interval?: string } | undefined;
      const pay =
        salary && typeof salary.min === "number" && typeof salary.max === "number"
          ? `${salary.currency ?? ""} ${salary.min.toLocaleString("en-US")} - ${salary.max.toLocaleString("en-US")}${salary.interval ? ` ${salary.interval.replace(/-/g, " ")}` : ""}`.trim()
          : null;
      const location = str(cat.location);
      return clean({
        externalId: String(o.id ?? ""),
        title: str(o.text) ?? "",
        company,
        location,
        remote: o.workplaceType === "remote" || looksRemote(location),
        employmentType: str(cat.commitment),
        payText: pay,
        url: httpsUrl(o.hostedUrl),
        applyUrl: httpsUrl(o.applyUrl) ?? httpsUrl(o.hostedUrl),
        description: [str(o.descriptionPlain) ?? (typeof o.description === "string" ? htmlToText(o.description) : ""), lists, str(o.additionalPlain) ?? ""]
          .filter(Boolean)
          .join("\n\n"),
        postedAt: date(o.createdAt),
      });
    })
    .filter((x): x is NormalPosting => x !== null);
}

export function parseAshby(json: unknown, company: string): NormalPosting[] {
  const jobs = (json as { jobs?: unknown[] })?.jobs;
  if (!Array.isArray(jobs)) throw new Error("not an Ashby feed");
  return jobs
    .filter((j) => (j as { isListed?: unknown }).isListed !== false)
    .map((j) => {
      const o = j as Record<string, unknown>;
      const comp = o.compensation as { scrapeableCompensationSalarySummary?: unknown; compensationTierSummary?: unknown } | undefined;
      const location = str(o.location);
      const type = str(o.employmentType);
      return clean({
        externalId: String(o.id ?? ""),
        title: str(o.title) ?? "",
        company,
        location,
        remote: o.isRemote === true || o.workplaceType === "Remote" || looksRemote(location),
        employmentType: type ? type.replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase() : null,
        payText: str(comp?.scrapeableCompensationSalarySummary) ?? str(comp?.compensationTierSummary),
        url: httpsUrl(o.jobUrl),
        applyUrl: httpsUrl(o.applyUrl) ?? httpsUrl(o.jobUrl),
        description: str(o.descriptionPlain) ? tidy(String(o.descriptionPlain)).slice(0, MAX_DESCRIPTION) : typeof o.descriptionHtml === "string" ? htmlToText(o.descriptionHtml) : "",
        postedAt: date(o.publishedAt),
      });
    })
    .filter((x): x is NormalPosting => x !== null);
}

export function parseFeed(ats: Ats, json: unknown, company: string): NormalPosting[] {
  return ats === "greenhouse" ? parseGreenhouse(json, company) : ats === "lever" ? parseLever(json, company) : parseAshby(json, company);
}
