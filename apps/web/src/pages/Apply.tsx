import { inDemo, screenLink } from "../demo.ts";
import { useCallback, useEffect, useId, useState } from "react";
import { api, ApiError, type Me } from "../api.ts";
import { Downloads, ResumePreview, useResumeVersion } from "./Resume.tsx";

interface Note {
  text: string;
}
interface Answer {
  question: string;
  answer: string | null;
  kind: "factual" | "narrative" | "sensitive";
  note?: string;
}
interface Application {
  id: string;
  status: "preparing" | "ready" | "applied" | "failed";
  message: string | null;
  resumeVersionId: string | null;
  letter: { paragraphs: string[]; source: "ai" | "template"; dropped: number; editedByPerson?: boolean } | null;
  answers: Answer[];
  appliedAt: string | null;
  posting: { id: string; title: string; company: string; location: string | null; remote: boolean; payText: string | null; url: string | null; applyUrl: string | null; closed: boolean } | null;
  match: { tier: "qualified" | "close" | "stretch"; reasons: Note[]; gaps: Note[] } | null;
}

const TIER_LABEL = { qualified: "Qualified", close: "Close", stretch: "Stretch" } as const;

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState<"copied" | "failed" | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setDone("copied");
    } catch {
      setDone("failed");
    }
    window.setTimeout(() => setDone(null), 2500);
  };
  return (
    <button type="button" className="btn btn-quiet copy-btn" onClick={() => void copy()} aria-label={label}>
      {done === "copied" ? "Copied" : done === "failed" ? "Select and copy it instead" : "Copy"}
    </button>
  );
}

function Letter({ app, onSaved }: { app: Application; onSaved: (msg: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const letter = app.letter!;
  const locked = app.status !== "ready";
  const whole = `Dear ${app.posting?.company ?? ""} hiring team,\n\n${letter.paragraphs.join("\n\n")}\n\nSincerely,`;
  const save = async () => {
    setError(null);
    try {
      const paragraphs = draft.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
      await api(`/api/applications/${app.id}/letter`, { method: "PUT", body: { paragraphs } });
      setEditing(false);
      onSaved("Saved your letter.");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not save the letter.");
    }
  };
  return (
    <section className="card step" aria-labelledby="letter-h">
      <h2 id="letter-h">2. Cover letter</h2>
      <p className="small muted">
        {letter.editedByPerson
          ? "Your edited letter."
          : letter.source === "ai"
            ? `Written from your confirmed lines.${letter.dropped ? ` We removed ${letter.dropped} sentence${letter.dropped === 1 ? "" : "s"} that said more than your profile does.` : ""}`
            : "A plain letter built from your own lines. Make it yours: a sentence about why this job is worth adding."}
      </p>
      {editing ? (
        <div className="letter-edit">
          <label htmlFor={id} className="small">
            Your letter. Leave an empty line between paragraphs.
          </label>
          <textarea id={id} rows={14} value={draft} onChange={(e) => setDraft(e.currentTarget.value)} aria-invalid={!!error} />
          {error && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}
          <div className="row-actions">
            <button type="button" className="btn btn-primary" onClick={() => void save()}>
              Save letter
            </button>
            <button type="button" className="btn" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="letter">
          <p>Dear {app.posting?.company} hiring team,</p>
          {letter.paragraphs.map((p, i) => (
            <p key={i}>{p}</p>
          ))}
          <p>Sincerely,</p>
        </div>
      )}
      {!editing && (
        <div className="row-actions">
          {!locked && (
            <button type="button" className="btn" onClick={() => { setDraft(letter.paragraphs.join("\n\n")); setEditing(true); }}>
              Edit letter
            </button>
          )}
          <CopyButton text={whole} label="Copy the cover letter" />
          {!inDemo && <>
          <a className="btn" href={`/api/applications/${app.id}/letter?format=docx`} download>
            Word
          </a>
          <a className="btn" href={`/api/applications/${app.id}/letter?format=pdf`} download>
            PDF
          </a>
          </>}
        </div>
      )}
    </section>
  );
}

function Answers({ answers }: { answers: Answer[] }) {
  return (
    <section className="card step" aria-labelledby="answers-h">
      <h2 id="answers-h">3. Answers for the form</h2>
      <p className="small muted">Most application forms ask these. Copy each into the form. Check them first.</p>
      <ul className="answers">
        {answers.map((a, i) => (
          <li key={i} className={a.kind === "sensitive" ? "answer is-sensitive" : "answer"}>
            <div className="answer-head">
              <p className="answer-q">{a.question}</p>
              {a.kind === "sensitive" ? (
                <span className="pill pill-check">Answer yourself</span>
              ) : (
                a.answer && <CopyButton text={a.answer} label={`Copy answer: ${a.question}`} />
              )}
            </div>
            {a.answer ? <p className="answer-a">{a.answer}</p> : a.kind === "factual" && <p className="answer-a muted">Not on your profile yet.</p>}
            {a.note && <p className="small muted">{a.note}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Apply({ me }: { me: Me | null | undefined }) {
  const postingId = new URLSearchParams(inDemo ? location.hash.split("?")[1] : window.location.search).get("job");
  const [appId, setAppId] = useState<string | null>(null);
  const [app, setApp] = useState<Application | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const { version, reload: reloadVersion } = useResumeVersion(app?.resumeVersionId ?? null);

  const load = useCallback(async (id: string) => {
    const r = await api<{ application: Application }>(`/api/applications/${id}`);
    setApp(r.application);
  }, []);

  // Opening this page only looks the job up. Work (and AI cost) starts when the person presses the button,
  // so a link from another website cannot start an application by itself.
  const [job, setJob] = useState<{ title: string; company: string; location: string | null; payText: string | null } | null>(null);
  const [starting, setStarting] = useState(false);
  useEffect(() => {
    if (!me || !postingId) return;
    api<{ posting: { title: string; company: string; location: string | null; payText: string | null }; applicationId: string | null }>(
      `/api/applications/for-job/${encodeURIComponent(postingId)}`,
    )
      .then((r) => {
        setJob(r.posting);
        if (r.applicationId) {
          setAppId(r.applicationId);
          return load(r.applicationId);
        }
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : "Could not open this job."));
  }, [me, postingId, load]);

  const start = async () => {
    setStarting(true);
    setError(null);
    try {
      const r = await api<{ id: string }>("/api/applications", { body: { postingId } });
      setAppId(r.id);
      await load(r.id);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not start this application.");
    } finally {
      setStarting(false);
    }
  };

  useEffect(() => {
    if (!appId || app?.status !== "preparing") return;
    const t = window.setInterval(() => void load(appId), 1500);
    return () => window.clearInterval(t);
  }, [appId, app?.status, load]);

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
        <h1>Prepare an application</h1>
        <p>
          You are signed out. <a href="/">Sign in</a> first.
        </p>
      </main>
    );
  }
  if (!postingId) {
    return (
      <main className="page narrow" id="main">
        <h1>Prepare an application</h1>
        <p>
          Choose a job on <a href={screenLink("/jobs")}>Find jobs</a> first.
        </p>
      </main>
    );
  }

  const refresh = async (msg: string) => {
    setNotice(msg);
    if (appId) await load(appId);
    await reloadVersion();
  };
  const remake = async () => {
    if (!appId) return;
    setError(null);
    try {
      await api(`/api/applications/${appId}/remake`, { body: {} });
      await load(appId);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not start again.");
    }
  };
  const markApplied = async () => {
    if (!appId) return;
    setError(null);
    try {
      await api(`/api/applications/${appId}/applied`, { body: {} });
      setConfirming(false);
      await refresh(inDemo ? "Sample marked as applied. Nothing was sent." : "Marked as applied. The resume and letter you sent are saved and locked.");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not save that.");
    }
  };

  const p = app?.posting;
  const applyHref = p?.applyUrl ?? p?.url ?? null;
  const head = p ?? job;

  return (
    <main className="page narrow" id="main">
      <p className="small">
        <a href={screenLink("/jobs")}>Back to Find jobs</a>
      </p>
      <h1>{head ? head.title : "Prepare an application"}</h1>
      {!p && job && (
        <>
          <p className="muted">
            <strong>{job.company}</strong>
            {job.location && <> · {job.location}</>}
            {job.payText && <> · {job.payText}</>}
          </p>
          {!appId && (
            <section className="card" aria-labelledby="start-h">
              <h2 id="start-h">Prepare your application</h2>
              <p className="small">
                We will make a resume aimed at this job, a cover letter, and answers for the usual form questions, all from your confirmed
                profile. Nothing is sent anywhere.
              </p>
              <button type="button" className="btn btn-primary" disabled={starting} onClick={() => void start()}>
                {starting ? "Starting…" : "Prepare my application"}
              </button>
            </section>
          )}
        </>
      )}
      {p && (
        <p className="muted">
          <strong>{p.company}</strong>
          {p.location && <> · {p.location}</>}
          {p.payText && <> · {p.payText}</>}
          {p.closed && <> · No longer listed</>}
        </p>
      )}
      {app?.match && (
        <div className="fit">
          <span className={`pill tier-${app.match.tier}`}>{TIER_LABEL[app.match.tier]}</span>
          {app.match.gaps.length > 0 && <span className="small muted">May be missing: {app.match.gaps.map((g) => g.text).join("; ")}</span>}
        </div>
      )}

      <div role="status" aria-live="polite" className="small status-line">
        {app?.status === "preparing" ? "Preparing your resume, cover letter and answers for this job. This can take up to a minute." : notice}
      </div>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      {app?.status === "failed" && (
        <div className="banner banner-bad" role="alert">
          <p>{app.message}</p>
          <button type="button" className="btn" onClick={() => void remake()}>
            Try again
          </button>
        </div>
      )}

      {app && (app.status === "ready" || app.status === "applied") && (
        <>
          {app.message && app.status === "ready" && <p className="small">{app.message}</p>}
          {app.status === "applied" && app.appliedAt && (
            <p className="banner banner-good">
              {inDemo ? "Simulated application on " : "You applied on "}{new Date(app.appliedAt).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}. {inDemo ? "Nothing was sent." : "The resume and letter you sent are saved and locked."}
            </p>
          )}

          <section className="step" aria-labelledby="resume-step-h">
            <h2 id="resume-step-h">1. Your resume for this job</h2>
            <p className="small muted">
              Aimed at this post: the lines that match what they ask for come first. Lines marked Changed were reworded; open one
              to see your original.
            </p>
            {version?.doc ? (
              <>
                <Downloads id={version.id} approved={version.status === "approved"} />
                <ResumePreview version={version} onChanged={(m) => void refresh(m)} />
              </>
            ) : (
              <p aria-live="polite">Loading…</p>
            )}
          </section>

          {app.letter && <Letter app={app} onSaved={(m) => void refresh(m)} />}
          <Answers answers={app.answers} />

          <section className="card step" aria-labelledby="apply-h">
            <h2 id="apply-h">4. Apply</h2>
            {app.status === "applied" ? (
              <p className="small">Done. Good luck.</p>
            ) : (
              <>
                <p className="small">
                  We never send anything for you. Open the employer's application, upload your resume, paste your letter and answers, and press
                  Submit there. Then come back and tell us, so we keep a record of exactly what you sent.
                </p>
                <div className="row-actions">
                  {applyHref ? (
                    <a className="btn btn-primary" href={applyHref} target="_blank" rel="noopener noreferrer">
                      Open the application on {p?.company}'s site
                    </a>
                  ) : (
                    <p className="small muted">{inDemo ? "Practice the confirmation below. No employer is connected." : "Apply where you found this job."}</p>
                  )}
                  {!confirming ? (
                    <button type="button" className="btn" onClick={() => setConfirming(true)}>
                      I submitted it
                    </button>
                  ) : (
                    <div className="confirm-applied" role="group" aria-label="Confirm you applied">
                      <p className="small">{inDemo ? "Simulate recording a submission? No application will be sent." : "Only confirm once you pressed Submit on their site. This locks the resume and letter as sent."}</p>
                      <div className="row-actions">
                        <button type="button" className="btn btn-primary" onClick={() => void markApplied()}>
                          Yes, I applied
                        </button>
                        <button type="button" className="btn" onClick={() => setConfirming(false)}>
                          Not yet
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                <button type="button" className="link-btn small" onClick={() => void remake()}>
                  Make the resume and letter again
                </button>
              </>
            )}
          </section>
        </>
      )}
    </main>
  );
}
