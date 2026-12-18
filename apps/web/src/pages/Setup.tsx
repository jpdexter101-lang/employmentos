import { useEffect, useRef, useState } from "react";
import { AiStatus } from "../AiStatus.tsx";
import { api, ApiError, type Me } from "../api.ts";
import { inDemo, screenLink } from "../demo.ts";
import { ResumeUploads } from "./Profile.tsx";
import type { ProfileData } from "./ProfileReview.tsx";

type Preferences = {
  titles: string[];
  location: string | null;
  remoteOk: boolean;
  relocate: boolean;
  saved: boolean;
  shift?: string;
  pay?: string;
};
type Notes = { pay: string; period: string; commute: string; shift: string };
const key = (id: string) => "employmentos:search-notes:" + id;
const defaults: Notes = { pay: "", period: "hour", commute: "", shift: "" };

function notesFor(id: string): Notes {
  if (inDemo) return defaults;
  try {
    const stored = JSON.parse(sessionStorage.getItem(key(id)) ?? "null");
    if (stored && Object.keys(defaults).every(field => typeof stored[field] === "string")) return stored;
  } catch { /* A browser may block storage. Saving reports this to the user. */ }
  return defaults;
}

export function SearchNotes({ id }: { id: string }) {
  const n = notesFor(id);
  const summary = [
    n.pay && "$" + Number(n.pay).toLocaleString() + "/" + n.period,
    n.shift && n.shift + " shift",
    n.commute && n.commute + " min max each way",
  ].filter(Boolean).join(" \u00b7 ");
  return (
    <p className="small muted">
      {summary && <>Reminders only (this tab): {summary}. </>}
      <a href={screenLink("/setup")}>{summary ? "Edit setup" : "Job search setup"}</a>
    </p>
  );
}

const steps = ["About you", "Resumes", "Job search", "Priorities"];

export function Setup({ me, returning }: { me: Me; returning?: React.ReactNode }) {
  const [data, setData] = useState<{ profile: ProfileData; prefs: Preferences }>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    Promise.all([api<{ profile: ProfileData }>("/api/profile"), api<{ preferences: Preferences }>("/api/jobs/overview")])
      .then(([p, o]) => { if (current) setData({ profile: p.profile, prefs: o.preferences }); })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, []);
  if (failed) return (
    <main className="page narrow" id="main">
      <p role="alert">Could not load setup. <a href={screenLink("/profile")}>Open my profile</a></p>
      <button type="button" className="btn" onClick={() => location.reload()}>Retry</button>
    </main>
  );
  if (!data) return <main className="page narrow" id="main"><p role="status">Loading setup...</p></main>;
  if (returning && data.prefs.saved) return returning;
  return <SetupForm me={me} {...data} />;
}

function SetupForm({ me, profile, prefs }: { me: Me; profile: ProfileData; prefs: Preferences }) {
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const [contact, setContact] = useState(profile.contact);
  const [name, setName] = useState(contact?.preferredName || contact?.legalName || "");
  const [email, setEmail] = useState(contact?.email ?? "");
  const [titles, setTitles] = useState(prefs.titles.join(", "));
  const [place, setPlace] = useState(prefs.location ?? "");
  const [remote, setRemote] = useState(prefs.remoteOk);
  const [move, setMove] = useState(prefs.relocate);
  const [notes, setNotes] = useState(() => inDemo
    ? { ...defaults, pay: prefs.pay ?? "", shift: prefs.shift ?? "" } : notesFor(me.id));
  useEffect(() => { heading.current?.focus(); }, [step]);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const roles = titles.split(",").map(t => t.trim()).filter(Boolean);
      if (step === 0 && (name.trim() !== (contact?.preferredName || contact?.legalName || "") ||
          email.trim() !== (contact?.email ?? ""))) {
        // The contact endpoint replaces the whole record, including pending suggestions.
        const latest = (await api<{ profile: ProfileData }>("/api/profile")).profile.contact;
        const keys = Object.keys({ ...contact, ...latest }) as (keyof NonNullable<typeof contact>)[];
        if (latest?.suggested || keys.some(k => latest?.[k] !== contact?.[k])) {
          setError("Contact details changed or need review. Open My profile before editing them here.");
          return;
        }
        const details = {
          legalName: contact?.legalName ?? null, preferredName: name.trim() || null,
          email: email.trim() || null, phone: contact?.phone ?? null, city: contact?.city ?? null,
          region: contact?.region ?? null, country: contact?.country ?? null,
        };
        await api("/api/profile/contact", { method: "PUT", body: details });
        setContact({ ...details, suggested: null });
      }
      if (step === 2 && (roles.length > 10 || roles.some(t => t.length > 100))) {
        setError("Enter up to 10 job titles, each 100 characters or fewer.");
        return;
      }
      if (step < 3) {
        setStep(step + 1);
        return;
      }
      if (!inDemo) {
        try {
          if (notes.pay || notes.shift || notes.commute) sessionStorage.setItem(key(me.id), JSON.stringify(notes));
          else sessionStorage.removeItem(key(me.id));
        } catch {
          if (notes.pay || notes.shift || notes.commute) {
            setError("This browser blocked tab storage. Clear the optional reminders to continue without them.");
            return;
          }
        }
      }
      await api("/api/jobs/preferences", { method: "PUT", body: {
        titles: roles, location: place.trim() || null, remoteOk: remote, relocate: move,
        ...(inDemo ? { shift: notes.shift, pay: notes.pay } : {}),
      } });
      window.location.assign(screenLink("/profile"));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not save this step. Please retry.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="page narrow setup" id="main">
      <div className="setup-top">
        <strong>{inDemo ? "Demo setup" : "Your setup"}</strong>
        <a href={screenLink("/profile")}>Skip to profile</a>
      </div>
      <ol className="setup-steps">
        {steps.map((label, i) => (
          <li key={label} aria-current={i === step ? "step" : undefined} className={i <= step ? "reached" : ""}>
            {label}
          </li>
        ))}
      </ol>
      <h1 ref={heading} tabIndex={-1}>
        <span className="visually-hidden">Step {step + 1} of 4. </span>
        {["What goes on your resume?", "Bring your experience", "What work do you want?", "What makes a job worthwhile?"][step]}
      </h1>
      <form onSubmit={save} autoComplete={inDemo ? "off" : "on"}>
        {step === 0 && (
          <div className="card form">
            <label htmlFor="setup-name">Name on your resume</label>
            <input id="setup-name" autoComplete={inDemo ? "off" : "name"} maxLength={200} value={name}
              onChange={e => setName(e.target.value)} required pattern=".*\S.*" />
            <label htmlFor="setup-email">Email for job applications (optional)</label>
            <input id="setup-email" type="email" maxLength={320} autoComplete={inDemo ? "off" : "email"}
              value={email} onChange={e => setEmail(e.target.value)} aria-describedby="email-note" />
            <p className="small muted" id="email-note">
              Employers will see this on new resumes. Your sign-in stays separate. This does not connect your inbox.
            </p>
          </div>
        )}
        {step === 1 && (
          <>
            {inDemo ? <p className="small muted">Demo mode uses sample data. AI is off.</p> : <AiStatus />}
            <ResumeUploads onBusy={setBusy} />
            <p className="small muted">You can also continue and add experience by hand.</p>
          </>
        )}
        {step === 2 && (
          <div className="card form">
            <label htmlFor="setup-roles">Job titles</label>
            <input id="setup-roles" value={titles} onChange={e => setTitles(e.target.value)}
              placeholder={inDemo ? "Stock clerk, Inventory coordinator" : "QA tester, Technical support"} aria-describedby="titles-note" />
            <p id="titles-note" className="muted small">Separate roles with commas. Leave blank to explore broadly.</p>
            <label htmlFor="setup-location">Preferred city and state</label>
            <input id="setup-location" value={place} maxLength={200} onChange={e => setPlace(e.target.value)} />
            <label className="setup-check"><input type="checkbox" checked={remote} onChange={e => setRemote(e.target.checked)} />Include remote jobs</label>
            <label className="setup-check"><input type="checkbox" checked={move} onChange={e => setMove(e.target.checked)} />I would relocate</label>
          </div>
        )}
        {step === 3 && (
          <div className="card form-grid">
            <p className="small muted setup-note">{inDemo
              ? "Pay and shift filter the sample jobs. Commute times are unavailable in the demo."
              : "Optional reminders appear in Find jobs in this tab only. They do not filter results yet."}</p>
            <div className="field setup-half">
              <label htmlFor="setup-pay">Target pay ($)</label>
              <input id="setup-pay" type="number" min="0" step="0.01" value={notes.pay}
                onChange={e => setNotes({ ...notes, pay: e.target.value })} />
            </div>
            <div className="field setup-half">
              <label htmlFor="setup-period">Pay period</label>
              <select id="setup-period" value={notes.period} onChange={e => setNotes({ ...notes, period: e.target.value })}>
                <option value="hour">Hourly</option>{!inDemo && <option value="year">Annual</option>}
              </select>
            </div>
            <div className="field">
              <label htmlFor="setup-shift">Preferred shift</label>
              <select id="setup-shift" value={notes.shift} onChange={e => setNotes({ ...notes, shift: e.target.value })}>
                <option value="">Any shift</option><option>Day</option><option>Evening</option><option>Night</option>
              </select>
            </div>
            {!inDemo && <div className="field">
              <label htmlFor="setup-commute">Maximum commute each way (minutes)</label>
              <input id="setup-commute" type="number" min="0" step="1" value={notes.commute}
                onChange={e => setNotes({ ...notes, commute: e.target.value })} />
            </div>}
          </div>
        )}
        {error && <p role="alert" className="field-error">{error}</p>}
        <div className="setup-actions">
          {step > 0 && <button type="button" className="btn" disabled={busy}
            onClick={() => { setError(""); setStep(step - 1); }}>Back</button>}
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Working..." : ["Save and continue", "Continue", "Continue", "Save and review profile"][step]}
          </button>
        </div>
      </form>
    </main>
  );
}
