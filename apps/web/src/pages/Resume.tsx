import { inDemo, screenLink } from "../demo.ts";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { api, ApiError, type Me } from "../api.ts";

interface ResumeEntry {
  heading: string;
  sub: string | null;
  dates: string | null;
  bullets: string[];
}
type ResumeSection =
  | { kind: "entries"; title: string; entries: ResumeEntry[] }
  | { kind: "skills"; title: string; groups: { name: string; skills: string[] }[] }
  | { kind: "lines"; title: string; lines: string[] };
interface ResumeDoc {
  name: string;
  contact: string[];
  headline: string | null;
  summary: string | null;
  sections: ResumeSection[];
}
interface Line {
  section: number;
  entry: number;
  bullet: number;
  original: string;
  text: string;
  rewritten: boolean;
  edited?: boolean;
}
interface Question {
  question: string;
  about: string;
}
export interface ResumeVersion {
  id: string;
  kind: "base" | "tailored";
  status: "making" | "draft" | "approved" | "failed";
  message: string | null;
  target: string | null;
  doc: ResumeDoc | null;
  lines: Line[];
  questions: Question[];
  aiSource: "ai" | "sample" | "none" | null;
  approvedAt: string | null;
  createdAt: string;
}
interface ResumeListItem {
  id: string;
  kind: string;
  status: ResumeVersion["status"];
  target: string | null;
  approvedAt: string | null;
  createdAt: string;
}

const dateText = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/** Polls one version while it is being made. */
export function useResumeVersion(id: string | null) {
  const [version, setVersion] = useState<ResumeVersion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!id) return setVersion(null);
    try {
      setVersion((await api<{ resume: ResumeVersion }>(`/api/resumes/${id}`)).resume);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not load this resume.");
    }
  }, [id]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (version?.status !== "making") return;
    const t = window.setInterval(() => void load(), 1500);
    return () => window.clearInterval(t);
  }, [version?.status, load]);
  return { version, error, reload: load };
}

/** One bullet. Rewritten lines show what changed and let the person keep their own words. */
type SaveLine = (n: number, body: { text: string } | { revert: true }) => Promise<void>;

function BulletLine({
  text,
  line,
  index,
  editable,
  saveLine,
  onSaved,
}: {
  text: string;
  line: Line | undefined;
  index: number;
  editable: boolean;
  saveLine: SaveLine;
  onSaved: (msg: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(text);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const fieldId = useId();
  useEffect(() => {
    if (editing) field.current?.focus();
  }, [editing]);

  const save = async (body: { text: string } | { revert: true }, msg: string) => {
    setSaving(true);
    setError(null);
    try {
      await saveLine(index, body);
      setEditing(false);
      onSaved(msg);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not save that line.");
    } finally {
      setSaving(false);
    }
  };

  if (editing) {
    return (
      <li className="doc-bullet is-editing">
        <label htmlFor={fieldId} className="visually-hidden">
          Edit this line
        </label>
        <textarea
          id={fieldId}
          ref={field}
          rows={3}
          value={draft}
          maxLength={500}
          onChange={(e) => setDraft(e.currentTarget.value)}
          aria-describedby={error ? `${fieldId}-err` : undefined}
          aria-invalid={!!error}
        />
        {error && (
          <p id={`${fieldId}-err`} className="field-error" role="alert">
            {error}
          </p>
        )}
        <div className="row-actions">
          <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void save({ text: draft }, "Saved your wording.")}>
            {saving ? "Saving…" : "Save line"}
          </button>
          <button type="button" className="btn" onClick={() => { setDraft(text); setEditing(false); }}>
            Cancel
          </button>
        </div>
      </li>
    );
  }
  return (
    <li className="doc-bullet">
      <span>{text}</span>
      {line && (line.rewritten || line.edited) && (
        <span className={`pill ${line.edited ? "pill-working" : "pill-check"} doc-flag`}>{line.edited ? "Your edit" : "Changed"}</span>
      )}
      {editable && line && (
        <details className="doc-change">
          <summary>{line.rewritten ? "See your original" : "Edit"}</summary>
          {line.rewritten && (
            <p className="small">
              <span className="muted">Your words: </span>
              {line.original}
            </p>
          )}
          <div className="row-actions">
            {line.rewritten && (
              <button type="button" className="btn" disabled={saving} onClick={() => void save({ revert: true }, "Put back your original wording.")}>
                Use my words
              </button>
            )}
            <button type="button" className="btn" onClick={() => { setDraft(text); setEditing(true); }}>
              Edit line
            </button>
          </div>
          {error && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}
        </details>
      )}
    </li>
  );
}

/** Headline and summary, editable in a draft. */
function EditableText({ label, value, multiline, onSave }: { label: string; value: string | null; multiline?: boolean; onSave: (v: string) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value ?? "");
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  if (!editing) {
    return (
      <button type="button" className="link-btn small doc-edit-link" onClick={() => { setDraft(value ?? ""); setEditing(true); }}>
        {value ? `Edit ${label.toLowerCase()}` : `Add a ${label.toLowerCase()}`}
      </button>
    );
  }
  return (
    <div className="doc-inline-form">
      <label htmlFor={id} className="small">
        {label}
      </label>
      {multiline ? (
        <textarea id={id} rows={4} maxLength={800} value={draft} onChange={(e) => setDraft(e.currentTarget.value)} autoFocus />
      ) : (
        <input id={id} type="text" maxLength={200} value={draft} onChange={(e) => setDraft(e.currentTarget.value)} autoFocus />
      )}
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      <div className="row-actions">
        <button
          type="button"
          className="btn btn-primary"
          onClick={() =>
            void onSave(draft)
              .then(() => setEditing(false))
              .catch((e) => setError(e instanceof ApiError ? e.message : "Could not save."))
          }
        >
          Save
        </button>
        <button type="button" className="btn" onClick={() => setEditing(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** The resume as it will print, with change markers in a draft. */
export function ResumePreview({ version, onChanged }: { version: ResumeVersion; onChanged: (msg: string) => void }) {
  const doc = version.doc!;
  const editable = version.status === "draft";
  const saveLine: SaveLine = async (n, body) => {
    await api(`/api/resumes/${version.id}/lines/${n}`, { method: "PATCH", body });
  };
  const lineAt = (s: number, e: number, b: number) => {
    const i = version.lines.findIndex((l) => l.section === s && l.entry === e && l.bullet === b);
    return { line: i >= 0 ? version.lines[i] : undefined, index: i };
  };
  const saveField = (field: "headline" | "summary") => async (v: string) => {
    await api(`/api/resumes/${version.id}`, { method: "PATCH", body: { [field]: v } });
    onChanged(field === "summary" ? "Saved your summary." : "Saved your headline.");
  };
  return (
    <article className="doc" aria-label={`Resume preview for ${doc.name}`}>
      <header className="doc-head">
        <p className="doc-name">{doc.name}</p>
        {doc.contact.length > 0 && <p className="doc-contact">{doc.contact.join("  |  ")}</p>}
        {doc.headline && <p className="doc-headline">{doc.headline}</p>}
        {editable && <EditableText label="Headline" value={doc.headline} onSave={saveField("headline")} />}
        {doc.summary && <p className="doc-summary">{doc.summary}</p>}
        {editable && <EditableText label="Summary" value={doc.summary} multiline onSave={saveField("summary")} />}
      </header>
      {doc.sections.map((s, si) => (
        <section key={si} className="doc-section">
          <h3 className="doc-section-title">{s.title}</h3>
          {s.kind === "entries" &&
            s.entries.map((e, ei) => (
              <div key={ei} className="doc-entry">
                <div className="doc-entry-head">
                  <span className="doc-entry-title">{e.heading}</span>
                  {e.dates && <span className="doc-dates">{e.dates}</span>}
                </div>
                {e.sub && <p className="doc-sub">{e.sub}</p>}
                {e.bullets.length > 0 && (
                  <ul className="doc-bullets">
                    {e.bullets.map((b, bi) => {
                      const { line, index } = lineAt(si, ei, bi);
                      return <BulletLine key={`${bi}-${b}`} text={b} line={line} index={index} editable={editable} saveLine={saveLine} onSaved={onChanged} />;
                    })}
                  </ul>
                )}
              </div>
            ))}
          {s.kind === "skills" &&
            s.groups.map((g, gi) => (
              <p key={gi} className="doc-line">
                <strong>{g.name}:</strong> {g.skills.join(", ")}
              </p>
            ))}
          {s.kind === "lines" &&
            s.lines.map((l, li) => (
              <p key={li} className="doc-line">
                {l}
              </p>
            ))}
        </section>
      ))}
    </article>
  );
}

export function Downloads({ id, approved }: { id: string; approved: boolean }) {
  if (inDemo) return <p className="small muted">Word and PDF exports are off in the demo.</p>;
  return (
    <div className="row-actions doc-downloads">
      <a className="btn" href={`/api/resumes/${id}/download?format=docx`} download>
        Download Word{approved ? "" : " draft"}
      </a>
      <a className="btn" href={`/api/resumes/${id}/download?format=pdf`} download>
        Download PDF{approved ? "" : " draft"}
      </a>
    </div>
  );
}

export function Resume({ me }: { me: Me | null | undefined }) {
  const [pending, setPending] = useState<number | null>(null);
  const [list, setList] = useState<ResumeListItem[] | null>(null);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { version, error: loadError, reload } = useResumeVersion(currentId);

  const loadList = useCallback(async () => {
    try {
      const [p, r] = await Promise.all([
        api<{ pending: number }>("/api/profile/pending"),
        api<{ resumes: ResumeListItem[] }>("/api/resumes"),
      ]);
      setPending(p.pending);
      setList(r.resumes);
      setCurrentId((cur) => cur ?? r.resumes.find((x) => x.kind === "base")?.id ?? null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not load your resumes.");
    }
  }, []);
  useEffect(() => {
    if (me) void loadList();
  }, [me, loadList]);
  useEffect(() => {
    if (version && version.status !== "making") void loadList();
  }, [version?.status, loadList]); // eslint-disable-line react-hooks/exhaustive-deps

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
        <h1>My resume</h1>
        <p>
          You are signed out. <a href="/">Sign in</a> to make your resume.
        </p>
      </main>
    );
  }

  const confirmAll = async () => {
    setError(null);
    try {
      const r = await api<{ confirmed: number }>("/api/profile/confirm-all", { body: {} });
      setNotice(`Confirmed ${r.confirmed} ${r.confirmed === 1 ? "item" : "items"}.`);
      await loadList();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not confirm.");
    }
  };

  const makeResume = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const r = await api<{ id: string }>("/api/resumes", { body: { target: target.trim() || null } });
      setCurrentId(r.id);
      await loadList();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not start your resume.");
    } finally {
      setBusy(false);
    }
  };

  const approve = async () => {
    if (!version) return;
    setError(null);
    try {
      await api(`/api/resumes/${version.id}/approve`, { body: {} });
      setNotice("Approved. This version is now locked, so you always know exactly what you sent.");
      await reload();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not approve.");
    }
  };

  const changed = async (msg: string) => {
    setNotice(msg);
    await reload();
  };

  const making = version?.status === "making";
  const rewritten = version?.lines.filter((l) => l.rewritten).length ?? 0;
  const approvedVersions = (list ?? []).filter((x) => x.status === "approved" && x.id !== version?.id);

  return (
    <main className="page narrow" id="main">
      <h1>My resume</h1>
      <p className="muted">
        A resume built only from what you confirmed on your profile. We rewrite it so recruiters want a second look,
        and we never add anything you did not tell us.
      </p>

      {pending !== null && pending > 0 && (
        <section className="card" aria-labelledby="check-h">
          <h2 id="check-h">Check your profile first</h2>
          <p className="small">
            {pending} {pending === 1 ? "thing" : "things"} from your resume file {pending === 1 ? "is" : "are"} still waiting
            for you to check. Only confirmed items go on your resume.
          </p>
          <div className="row-actions">
            <a className="btn btn-primary" href={screenLink("/profile")}>
              Check them on My profile
            </a>
            <button type="button" className="btn" onClick={() => void confirmAll()}>
              Everything looks right, confirm all {pending}
            </button>
          </div>
        </section>
      )}

      <section className="card" aria-labelledby="make-h">
        <h2 id="make-h">{version ? "Make a new version" : "Make my resume"}</h2>
        <div className="field">
          <label htmlFor="target-role">Role you are aiming for (optional)</label>
          <input
            id="target-role"
            type="text"
            value={target}
            maxLength={200}
            placeholder="For example: Help desk technician"
            onChange={(e) => setTarget(e.currentTarget.value)}
            aria-describedby="target-help"
          />
          <p id="target-help" className="muted small">
            Leave it empty to use your most recent job title.
          </p>
        </div>
        <div className="row-actions">
          <button type="button" className={`btn btn-primary${busy || making ? " is-busy" : ""}`} disabled={busy || making} onClick={() => void makeResume()}>
            {making ? "Making your resume…" : version ? "Make it again" : "Make my resume"}
          </button>
        </div>
      </section>

      <div role="status" aria-live="polite" className="small status-line">
        {making ? "Making your resume. This can take up to a minute." : notice}
      </div>
      {(error || loadError) && (
        <p className="field-error" role="alert">
          {error ?? loadError}
        </p>
      )}

      {version && version.status === "failed" && (
        <p className="banner banner-bad" role="alert">
          {version.message}
        </p>
      )}

      {version?.doc && (version.status === "draft" || version.status === "approved") && (
        <section aria-labelledby="result-h" className="resume-result">
          <div className="resume-result-head">
            <h2 id="result-h">{version.status === "approved" ? `Approved on ${dateText(version.approvedAt!)}` : "Your new resume"}</h2>
            <span className={`pill ${version.status === "approved" ? "pill-working" : "pill-check"}`}>
              {version.status === "approved" ? "Approved and locked" : "Draft"}
            </span>
          </div>
          {version.message && version.status === "draft" && <p className="small">{version.message}</p>}
          {version.doc.name === "Your name" && (
            <p className="banner banner-info small">
              Your name and contact details are missing. Add them on <a href={screenLink("/profile")}>My profile</a>, then make your resume again.
            </p>
          )}
          {version.status === "draft" && rewritten > 0 && (
            <p className="small muted">Lines marked Changed were reworded. Open one to see your original or put it back.</p>
          )}

          {version.questions.length > 0 && version.status === "draft" && (
            <section className="card questions" aria-labelledby="q-h">
              <h3 id="q-h">Make it stronger</h3>
              <p className="small muted">
                A number or result makes a line stand out. If you know the answer, add it to that line on{" "}
                <a href={screenLink("/profile")}>My profile</a>, then make your resume again.
              </p>
              <ul className="question-list">
                {version.questions.map((q, i) => (
                  <li key={i}>
                    <p className="question">{q.question}</p>
                    {q.about && <p className="small muted">About: {q.about}</p>}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <Downloads id={version.id} approved={version.status === "approved"} />
          <ResumePreview version={version} onChanged={(m) => void changed(m)} />

          {version.status === "draft" && (
            <div className="card approve">
              <h3>Happy with it?</h3>
              <p className="small">
                Approving locks this version so it can never change. You will always know exactly which resume you sent.
                You can still make new versions later.
              </p>
              <button type="button" className="btn btn-primary" onClick={() => void approve()}>
                Approve this version
              </button>
            </div>
          )}
        </section>
      )}

      {approvedVersions.length > 0 && (
        <section aria-labelledby="older-h">
          <h2 id="older-h">Approved versions</h2>
          <ul className="sessions">
            {approvedVersions.map((v) => (
              <li key={v.id}>
                <div>
                  <strong>{v.kind === "base" ? "Resume" : "Tailored resume"}</strong>
                  {v.target ? ` for ${v.target}` : ""}
                  <div className="muted small">Approved {dateText(v.approvedAt!)}</div>
                </div>
                <div className="row-actions">
                  <button type="button" className="btn" onClick={() => setCurrentId(v.id)}>
                    Open
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
