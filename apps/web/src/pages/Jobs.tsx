import { JobFilters, readFilters } from "./JobFilters.tsx";
import { SearchNotes } from "./Setup.tsx";
import { inDemo, screenLink } from "../demo.ts";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Icon } from "../Icon.tsx";
import { api, ApiError, type Me } from "../api.ts";

type Tier = "qualified" | "close" | "stretch";
interface Note {
  decision?: "keep" | "flag" | "drop";
  text: string;
  kind: string;
}
export interface JobMatch {
  id: string;
  postingId: string;
  tier: Tier;
  filtered?: boolean;
  hourlyPay?: string | null;
  score: number;
  reasons: Note[];
  gaps: Note[];
  status: "new" | "saved" | "hidden" | "preparing";
  title: string;
  company: string;
  location: string | null;
  remote: boolean;
  payText: string | null;
  shift?: string;
  url: string | null;
  postedAt: string | null;
  pasted: boolean;
  closed: boolean;
}
interface Overview {
  employers: number;
  openJobs: number;
  lastChecked: string | null;
  checking: boolean;
  counts: Partial<Record<Tier, number>>;
  filteredCount?: number;
  preferences: JobFilters & { titles: string[]; location: string | null; remoteOk: boolean; relocate: boolean; saved: boolean; shift?: string; pay?: string };
}
interface Employer {
  id: string;
  name: string;
  category: string | null;
  starter: boolean;
  jobCount: number;
  lastStatus: string | null;
}

const TIERS: { id: Tier | "saved"; label: string; help: string }[] = [
  { id: "qualified", label: "Qualified", help: "The title fits and your history shows most of what they ask for." },
  { id: "close", label: "Close", help: "A good part fits. One or two things may be missing, and they are listed." },
  { id: "stretch", label: "Stretch", help: "A step up or sideways. Harder, but your history gives you a real case." },
  { id: "saved", label: "Saved", help: "Jobs you saved or brought yourself." },
];

const ago = (iso: string) => {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 2) return "just now";
  if (mins < 60) return `${mins} minutes ago`;
  const h = Math.round(mins / 60);
  return h < 36 ? `${h} hour${h === 1 ? "" : "s"} ago` : `${Math.round(h / 24)} days ago`;
};

function JobCard({ job, onChange }: { job: JobMatch; onChange: (msg: string) => void }) {
  const [text, setText] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bodyId = useId();
  const setStatus = async (status: "saved" | "hidden" | "new", msg: string) => {
    setError(null);
    try {
      await api(`/api/jobs/matches/${job.id}/status`, { body: { status } });
      onChange(msg);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "That did not work. Try again.");
    }
  };
  const toggle = async () => {
    if (!open && text === null) {
      try {
        const r = await api<{ posting: { description: string } }>(`/api/jobs/postings/${job.postingId}`);
        setText(r.posting.description || "This post has no description.");
      } catch (e) {
        setError(e instanceof ApiError ? e.message : "Could not load the job.");
        return;
      }
    }
    setOpen(!open);
  };
  const warnings = job.gaps.filter(g => g.decision !== "drop");
  const where = [job.location, job.remote && !/remote/i.test(job.location ?? "") ? "Remote" : null].filter(Boolean).join(" · ");
  return (
    <article className="job" aria-label={job.title}>
      <div className="job-head">
        <h2 className="job-title">{job.title}</h2>
        {job.filtered ? <span className="pill pill-check">Filtered</span> : <span className={`pill tier-${job.tier}`}>{TIERS.find((t) => t.id === job.tier)!.label}</span>}
      </div>
      <p className="job-meta">
        <strong>{job.company}</strong>
        {where && <> · {where}</>}
        {(job.hourlyPay || job.payText) && <> &middot; {job.hourlyPay || job.payText}</>}
        {job.shift && <> &middot; {job.shift} shift</>}
        {job.pasted && <> · Added by you</>}
        {job.closed && <> · No longer listed</>}
      </p>
      {job.filtered && (
        <div className="job-notes job-gaps">
          <p className="job-notes-title">Why it was hidden</p>
          <ul>
            {job.gaps.filter(g => g.decision === "drop").map((g, i) => <li key={i}>{g.text}</li>)}
          </ul>
        </div>
      )}
      {job.reasons.length > 0 && (
        <div className="job-notes">
          <p className="job-notes-title">{job.filtered ? "Other evidence" : "Why it fits"}</p>
          <ul>
            {job.reasons.map((r, i) => (
              <li key={i}>{r.text}</li>
            ))}
          </ul>
        </div>
      )}
      {warnings.length > 0 && (
        <div className="job-notes job-gaps">
          <p className="job-notes-title">What to check</p>
          <ul>
            {warnings.map((r, i) => (
              <li key={i}>{r.text}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="row-actions job-actions">
        {!job.filtered && <a className="btn btn-primary" aria-label={`Prepare application for ${job.title} at ${job.company}`} href={screenLink(`/apply?job=${job.postingId}`)}>
          Prepare application
        </a>}
        <button type="button" className="btn" aria-label={`${open ? "Hide" : "Read"} post for ${job.title} at ${job.company}`} aria-expanded={open} aria-controls={bodyId} onClick={() => void toggle()}>
          {open ? "Hide post" : "Read post"}
        </button>
        {job.status === "saved" ? (
          <button type="button" className="btn btn-quiet" aria-label={`Unsave ${job.title} at ${job.company}`} onClick={() => void setStatus("new", `Removed ${job.title} from saved.`)}>
            Unsave
          </button>
        ) : (
          <button type="button" className="btn btn-quiet" aria-label={`Save ${job.title} at ${job.company}`} onClick={() => void setStatus("saved", `Saved ${job.title}.`)}>
            Save
          </button>
        )}
        <button type="button" className="btn btn-quiet" onClick={() => void setStatus("hidden", `Hid ${job.title}. It will not be suggested again.`)} aria-label={`Not interested in ${job.title} at ${job.company}`}>
          Not interested
        </button>
      </div>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      <div id={bodyId} hidden={!open} className="job-body">
        {job.url && (
          <p className="small">
            <a href={job.url} target="_blank" rel="noopener noreferrer">
              Open on {job.company}'s site
            </a>
          </p>
        )}
        <div className="job-text">{text}</div>
      </div>
    </article>
  );
}

function Results({ jobs, onChange }: { jobs: JobMatch[]; onChange: (message: string) => void }) {
  const [wide, setWide] = useState(() => window.matchMedia("(min-width: 1120px)").matches);
  const [selected, setSelected] = useState<string>();
  useEffect(() => {
    const query = window.matchMedia("(min-width: 1120px)");
    const sync = () => setWide(query.matches);
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);
  if (!wide) {
    return (
      <ul className="jobs">
        {jobs.map(job => <li key={job.id}><JobCard job={job} onChange={onChange} /></li>)}
      </ul>
    );
  }
  const active = jobs.find(job => job.id === selected) ?? jobs[0]!;
  return (
    <div className="match-browser">
      <ul className="jobs" aria-label="Job matches">
        {jobs.map(job => (
          <li key={job.id}>
            <button className="match-choice" type="button" aria-pressed={active.id === job.id}
              aria-controls="match-detail" onClick={() => setSelected(job.id)}>
              <strong>{job.title}</strong>
              <span>{job.company}</span>
              <span className="muted small">{[job.location, job.remote && !/remote/i.test(job.location ?? "") && "Remote", job.hourlyPay || job.payText || "Pay not posted", job.shift].filter(Boolean).join(" \u00b7 ")}</span>
              {job.closed && <span>No longer listed</span>}
            </button>
            {job.id === active.id && <a className="skip-link" href="#match-detail" onClick={inDemo ? e => { e.preventDefault(); document.getElementById("match-detail")?.focus(); } : undefined}>Skip to job details</a>}
          </li>
        ))}
      </ul>
      <div id="match-detail" tabIndex={-1}>
        <JobCard key={active.id} job={active} onChange={onChange} />
      </div>
    </div>
  );
}

function Preferences({ prefs, onSaved }: { prefs: Overview["preferences"]; onSaved: () => void }) {
  const [titles, setTitles] = useState(prefs.titles.join(", "));
  const [location, setLocation] = useState(prefs.location ?? "");
  const [remoteOk, setRemoteOk] = useState(prefs.remoteOk);
  const [shift, setShift] = useState(prefs.shift ?? "");
  const [pay, setPay] = useState(prefs.pay ?? "");
  const [relocate, setRelocate] = useState(prefs.relocate);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!e.currentTarget.reportValidity()) return;
    setBusy(true);
    setError(null);
    try {
      await api("/api/jobs/preferences", {
        method: "PUT",
        body: {
          titles: titles.split(",").map((t) => t.trim()).filter(Boolean).slice(0, 10),
          location: location.trim() || null,
          remoteOk,
          relocate,
          ...(inDemo ? { shift, pay } : readFilters(e.currentTarget)),
        },
      });
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="card" aria-labelledby="prefs-h" onSubmit={(e) => void save(e)} noValidate>
      <h2 id="prefs-h">What you are looking for</h2>
      <div className="field">
        <label htmlFor="pref-titles">Roles you want</label>
        <input id="pref-titles" type="text" value={titles} onChange={(e) => setTitles(e.currentTarget.value)} aria-describedby="pref-titles-help" />
        <p id="pref-titles-help" className="muted small">
          Separate them with commas. For example: Help desk technician, IT support
        </p>
      </div>
      <div className="field">
        <label htmlFor="pref-where">Where you can work</label>
        <input id="pref-where" type="text" value={location} autoComplete={inDemo ? "off" : "address-level2"} onChange={(e) => setLocation(e.currentTarget.value)} aria-describedby="pref-where-help" />
        <p id="pref-where-help" className="muted small">
          City and state, like Dayton, OH
        </p>
      </div>
      {inDemo && (
        <div className="form-grid">
          <div className="field">
            <label htmlFor="pref-shift">Shift</label>
            <select id="pref-shift" value={shift} onChange={e => setShift(e.target.value)}>
              <option value="">Any shift</option>
              <option>Day</option><option>Evening</option><option>Night</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="pref-pay">Minimum hourly pay ($)</label>
            <input id="pref-pay" type="number" min="0" step="0.01" value={pay} onChange={e => setPay(e.target.value)} />
          </div>
        </div>
      )}
      <div className="field field-check">
        <input id="pref-remote" type="checkbox" checked={remoteOk} onChange={(e) => setRemoteOk(e.currentTarget.checked)} />
        <label htmlFor="pref-remote">Remote jobs are fine</label>
      </div>
      <div className="field field-check">
        <input id="pref-move" type="checkbox" checked={relocate} onChange={(e) => setRelocate(e.currentTarget.checked)} />
        <label htmlFor="pref-move">I would move for the right job</label>
      </div>
      {!inDemo && <JobFilters prefs={prefs} />}
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      <div className="row-actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Searching…" : "Save and search"}
        </button>
      </div>
    </form>
  );
}

function BringYourOwn({ onAdded }: { onAdded: (msg: string, filtered: boolean) => void }) {
  const [mode, setMode] = useState<"link" | "text">("link");
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [company, setCompany] = useState("");
  const [location, setLocation] = useState("");
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { filtered } = await api<{ filtered: boolean }>("/api/jobs/paste", {
        body: mode === "link" ? { url } : { title, company, location: location || null, text, url: url || null },
      });
      setUrl("");
      setTitle("");
      setCompany("");
      setLocation("");
      setText("");
      onAdded(filtered ? "Saved, but hidden by your filters." : "Added to Saved.", filtered);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not add that job.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="card" aria-labelledby="byo-h" onSubmit={(e) => void submit(e)} noValidate>
      <h2 id="byo-h">Found a job somewhere else?</h2>
      <p className="muted small">Add it here to see how well you fit and to prepare your application.</p>
      <div className="segmented" role="group" aria-label="How to add the job">
        <button type="button" className="btn" aria-pressed={mode === "link"} onClick={() => setMode("link")}>
          Paste a link
        </button>
        <button type="button" className="btn" aria-pressed={mode === "text"} onClick={() => setMode("text")}>
          Paste the job text
        </button>
      </div>
      {mode === "link" ? (
        <div className="field">
          <label htmlFor="byo-url">Job link</label>
          <input id="byo-url" type="text" inputMode="url" value={url} onChange={(e) => setUrl(e.currentTarget.value)} aria-describedby="byo-url-help" />
          <p id="byo-url-help" className="muted small">
            Links from Greenhouse, Lever and Ashby job pages work. For Indeed, LinkedIn or any other site, choose Paste the job text.
          </p>
        </div>
      ) : (
        <div className="form-grid">
          <div className="field">
            <label htmlFor="byo-title">Job title</label>
            <input id="byo-title" type="text" value={title} onChange={(e) => setTitle(e.currentTarget.value)} />
          </div>
          <div className="field">
            <label htmlFor="byo-company">Employer</label>
            <input id="byo-company" type="text" value={company} onChange={(e) => setCompany(e.currentTarget.value)} />
          </div>
          <div className="field">
            <label htmlFor="byo-where">Where (optional)</label>
            <input id="byo-where" type="text" value={location} onChange={(e) => setLocation(e.currentTarget.value)} />
          </div>
          <div className="field">
            <label htmlFor="byo-text">The full job post</label>
            <textarea id="byo-text" rows={8} value={text} onChange={(e) => setText(e.currentTarget.value)} />
          </div>
          <div className="field">
            <label htmlFor="byo-link">Link to the post (optional)</label>
            <input id="byo-link" type="text" inputMode="url" value={url} onChange={(e) => setUrl(e.currentTarget.value)} />
          </div>
        </div>
      )}
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      <div className="row-actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Adding…" : "Add this job"}
        </button>
      </div>
    </form>
  );
}

function Employers({ onAdded }: { onAdded: (msg: string) => void }) {
  const [list, setList] = useState<Employer[] | null>(null);
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => setList((await api<{ employers: Employer[] }>("/api/jobs/employers")).employers), []);
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ name: string }>("/api/jobs/employers", { body: { url } });
      setUrl("");
      await load();
      onAdded(`Now following ${r.name}. Their jobs are included next time you search.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not add that employer.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <details className="card employers" onToggle={(e) => (e.currentTarget.open && list === null ? void load() : undefined)}>
      <summary>
        <h2>Employers we check</h2>
      </summary>
      <p className="muted small">
        We read the public job lists of these employers every few hours. These lists lean toward office and tech jobs; for
        jobs posted elsewhere, use Found a job somewhere else.
      </p>
      {list && (
        <ul className="employer-list">
          {list.map((e) => (
            <li key={e.id}>
              <span>{e.name}</span>
              <span className="muted small">
                {e.lastStatus && e.lastStatus !== "ok" ? e.lastStatus : `${e.jobCount} jobs`}
                {!e.starter ? " · added by you" : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={(e) => void add(e)} noValidate className="employer-add">
        <div className="field">
          <label htmlFor="emp-url">Follow another employer</label>
          <input id="emp-url" type="text" inputMode="url" value={url} onChange={(e) => setUrl(e.currentTarget.value)} aria-describedby="emp-url-help" />
          <p id="emp-url-help" className="muted small">
            Paste their careers link if it is on Greenhouse, Lever or Ashby.
          </p>
        </div>
        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="btn" disabled={busy || !url.trim()}>
          {busy ? "Checking…" : "Follow"}
        </button>
      </form>
    </details>
  );
}

export function Jobs({ me }: { me: Me | null | undefined }) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [tab, setTab] = useState<Tier | "saved" | "filtered">("qualified");
  const [list, setList] = useState<JobMatch[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const filters = useRef<HTMLButtonElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const request = useRef(0);
  const [listError, setListError] = useState(false);
  const [searching, setSearching] = useState(false);

  const loadOverview = useCallback(async () => {
    const o = await api<Overview>("/api/jobs/overview");
    setOverview(o);
    return o;
  }, []);
  const loadList = useCallback(async (t: Tier | "saved" | "filtered", refresh = false, offset = 0) => {
    const id = ++request.current;
    setListError(false);
    if (!refresh && !offset) setList(null);
    try {
      const query = t === "filtered" ? `filtered=1&offset=${offset}` : t === "saved" ? "saved=1" : `tier=${t}`;
      const response = await api<{ jobs: JobMatch[] }>(`/api/jobs?${query}`);
      if (id === request.current) setList(previous => offset ? [...(previous ?? []), ...response.jobs] : response.jobs);
    } catch {
      if (id === request.current) {
        setList([]);
        setListError(true);
      }
    }
  }, []);

  const search = useCallback(async () => {
    setSearching(true);
    setError(null);
    try {
      const r = await api<{ checking: boolean; message?: string; qualified?: number; close?: number; stretch?: number; scanned?: number }>("/api/jobs/search", { body: {} });
      if (r.checking) {
        setNotice(r.message ?? "Collecting job lists…");
        return;
      }
      setNotice(`Looked at ${r.scanned} open jobs: ${r.qualified} qualified, ${r.close} close, ${r.stretch} stretch.`);
      const o = await loadOverview();
      const first = (["qualified", "close", "stretch"] as Tier[]).find((t) => (o.counts[t] ?? 0) > 0) ?? "qualified";
      setTab(first);
      await loadList(first);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "The search did not work. Try again.");
    } finally {
      setSearching(false);
    }
  }, [loadOverview, loadList]);

  useEffect(() => {
    if (!me) return;
    void loadOverview().then((o) => {
      const first = (["qualified", "close", "stretch"] as Tier[]).find((t) => (o.counts[t] ?? 0) > 0);
      setEditing(!o.preferences.saved);
      if (first) {
        setTab(first);
        void loadList(first);
      } else void loadList("qualified");
    }).catch(() => setError("Could not load your search. Reload to try again."));
  }, [me, loadOverview, loadList]);

  // While the server collects job lists for the first time, check back, then search.
  useEffect(() => {
    if (!overview?.checking) return;
    const t = window.setInterval(() => {
      void loadOverview().then((o) => {
        if (!o.checking) void search();
      });
    }, 4000);
    return () => window.clearInterval(t);
  }, [overview?.checking, loadOverview, search]);

  if (me === undefined) {
    return (
      <main className="page narrow" id="main">
        <p aria-live="polite">Loading…</p>
      </main>
    );
  }
  if (!me) {
    return (
      <main className="page narrow" id="main">
        <h1>Find jobs</h1>
        <p>
          You are signed out. <a href="/">Sign in</a> to find jobs that fit you.
        </p>
      </main>
    );
  }

  const changed = async (msg: string) => {
    setNotice(msg);
    await Promise.all([loadOverview(), loadList(tab, true)]);
  };
  const countFor = (t: Tier | "saved") => (t === "saved" ? null : (overview?.counts[t] ?? 0));
  const current = tab === "filtered" ? { help: "Excluded by your latest search. Edit search to change your filters." } : TIERS.find((t) => t.id === tab)!;

  const prefs = overview?.preferences;
  const summary = prefs && [
    prefs.titles.join(", "), prefs.location, prefs.shift && prefs.shift + " shift", prefs.pay && "$" + prefs.pay + "/hr minimum", prefs.remoteOk && "Remote OK", prefs.relocate && "Open to relocating",
  ].filter(Boolean).join(" \u00b7 ");

  return (
    <main className="page discovery" id="main">
      <div className="discovery-heading">
        <h1>Find jobs</h1>
        {inDemo ? <a href={screenLink("/profile")}>Explore profile</a> : <button type="button" className="btn" ref={add} aria-expanded={adding}
          aria-controls="add-job" onClick={() => setAdding(!adding)}>
          <Icon path="M5 12h14M12 5v14" /> Add a job
        </button>}
      </div>
      {!inDemo && <SearchNotes id={me.id} />}
      {inDemo && <p className="small muted">Try Edit search for shift and pay. Fit examples use Sam's original profile, without live AI.</p>}
      <div hidden={!adding} id="add-job">
        <BringYourOwn onAdded={(message, filtered) => {
          setAdding(false);
          add.current?.focus();
          setNotice(message);
          const view = filtered ? "filtered" : "saved";
          setTab(view);
          void loadOverview();
          void loadList(view);
        }} />
      </div>
      {prefs && (
        <>
          <button ref={filters} type="button" className="search-summary" aria-expanded={editing}
            aria-controls="search-prefs" onClick={() => setEditing(!editing)}>
            <Icon path="M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5" />
            <span>{summary || "Choose roles and locations"}</span>
            <strong>{editing ? "Close" : "Edit search"}</strong>
          </button>
          <div id="search-prefs" hidden={!editing}>
            <Preferences key={JSON.stringify(prefs)} prefs={prefs} onSaved={() => {
              setEditing(false);
              filters.current?.focus();
              void search();
            }} />
          </div>
        </>
      )}
      {overview && !inDemo && (
        <p className="small muted status-line">
          {overview.checking
            ? "Collecting job lists now…"
            : overview.lastChecked
              ? `${overview.openJobs.toLocaleString()} open jobs at ${overview.employers} employers. Checked ${ago(overview.lastChecked)}.`
              : "Job lists have not been collected yet."}{" "}
          {!overview.checking && (
            <button type="button" className="link-btn small" onClick={() => void search()} disabled={searching}>
              {searching ? "Searching…" : "Search again"}
            </button>
          )}
        </p>
      )}
      <div role="status" aria-live="polite" className="small status-line">
        {notice}
      </div>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}

      <div className="segmented tiers" role="group" aria-label="Show jobs that are">
        {TIERS.map((t) => (
          <button
            key={t.id}
            type="button"
            className="btn"
            aria-pressed={tab === t.id}
            onClick={() => {
              setTab(t.id);
              void loadList(t.id);
            }}
          >
            {t.label}
            {countFor(t.id) !== null && <span className="count"> {countFor(t.id)}</span>}
          </button>
        ))}
      </div>
      {Boolean(overview?.filteredCount) && (
        <button type="button" className="link-btn filtered-count" aria-pressed={tab === "filtered"} onClick={() => {
          setTab("filtered");
          void loadList("filtered");
        }}>
          Hidden by your filters: {overview?.filteredCount} {tab === "filtered" ? "(showing)" : "(view jobs)"}
        </button>
      )}
      <p className="small muted">{current.help}</p>

      {listError ? (
        <p role="alert">Could not load matches. <button className="link-btn" type="button" onClick={() => void loadList(tab)}>Try again</button></p>
      ) : list === null ? (
        <p aria-live="polite">Loading…</p>
      ) : list.length === 0 ? (
        <p className="empty">
          {tab === "filtered" ? "No jobs hidden by your filters." : tab === "saved"
            ? "Nothing saved yet."
            : overview?.lastChecked
              ? "No jobs here right now. Try adding more roles you would do, or allow remote work."
              : "Press Save and search to look for jobs."}
        </p>
      ) : (
        <Results jobs={list} onChange={(message) => void changed(message)} />
      )}

      {tab === "filtered" && list && list.length > 0 && list.length < (overview?.filteredCount ?? 0) && (
        <button className="btn" type="button" onClick={() => void loadList("filtered", true, list.length)}>Show more hidden jobs</button>
      )}
      {!inDemo && <Employers onAdded={(m) => setNotice(m)} />}
    </main>
  );
}
