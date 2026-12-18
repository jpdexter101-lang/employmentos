import { AiStatus } from "../AiStatus.tsx";
import { inDemo, screenLink } from "../demo.ts";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, uploadFile, type Me } from "../api.ts";
import { ProfileReview } from "./ProfileReview.tsx";

export interface UploadInfo {
  id: string;
  name: string;
  mediaType: string;
  sizeBytes: number;
  extractionStatus: "pending" | "reading" | "done" | "failed" | "waiting_for_ai";
  extractionMessage: string | null;
  droppedCount: number;
  createdAt: string;
}

const STATUS_TEXT: Record<UploadInfo["extractionStatus"], { label: string; pill: string }> = {
  pending: { label: "Waiting to be read", pill: "pill-not-built" },
  reading: { label: "Reading…", pill: "pill-not-built" },
  done: { label: "Read", pill: "pill-working" },
  failed: { label: "Could not read", pill: "pill-broken" },
  waiting_for_ai: { label: "Waiting for AI", pill: "pill-not-built" },
};

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const kind = (mediaType: string) => (mediaType === "application/pdf" ? "PDF" : "Word");

type FileResult = { name: string; detail: string; failed?: boolean };

function fileIssue(file: File) {
  if (!/\.(pdf|docx)$/i.test(file.name)) return "Choose a PDF or Word (.docx) file.";
  if (!file.size) return "This file is empty.";
  if (file.size > 10 * 1024 * 1024) return "This file exceeds 10 MB.";
  return null;
}

export function ResumeUploads({ onChange, onBusy }: { onChange?: () => void; onBusy?: (busy: boolean) => void }) {
  const [uploads, setUploads] = useState<UploadInfo[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<FileResult[]>([]);
  const latestLoad = useRef(0);

  const load = useCallback(async () => {
    if (inDemo) return;
    const request = ++latestLoad.current;
    try {
      const response = await api<{ uploads: UploadInfo[] }>("/api/uploads");
      if (request === latestLoad.current) setUploads(response.uploads);
    } catch (e) {
      if (request !== latestLoad.current) return;
      setError(e instanceof ApiError ? e.message : "Could not load your files.");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  // While a file is being read, check back every few seconds.
  const working = uploads?.some((u) => u.extractionStatus === "pending" || u.extractionStatus === "reading");
  useEffect(() => {
    if (!working || busy) return;
    const t = window.setInterval(() => void load().then(() => onChange?.()), 3000);
    return () => window.clearInterval(t);
  }, [working, busy, load, onChange]);

  const send = async (files: File[]) => {
    if (!files.length || busy) return;
    setBusy(true);
    onBusy?.(true);
    setError(null);
    setResults([]);
    const finished: FileResult[] = [];
    let added = 0;
    let duplicates = 0;
    try {
      // One request per file keeps validation and duplicate detection on the server.
      for (const file of files) {
        const name = file.name;
        const issue = fileIssue(file);
        if (issue) {
          finished.push({ name, detail: issue, failed: true });
        } else if (inDemo) {
          finished.push({ name, detail: fileSize(file.size) + " (preview only)" });
        } else {
          setMessage(`Uploading ${finished.length + 1} of ${files.length}: ${name}`);
          try {
            const result = await uploadFile<{ duplicate: boolean; upload: UploadInfo }>("/api/uploads", file);
            if (result.duplicate) {
              duplicates++;
              finished.push({ name, detail: "Already uploaded as " + result.upload.name });
            } else {
              added++;
              finished.push({ name, detail: "Uploaded" });
            }
          } catch (e) {
            const detail = e instanceof ApiError ? e.message : "Could not upload. Try again.";
            finished.push({ name, detail, failed: true });
            if (e instanceof ApiError && (e.status === 401 || e.status === 429)) {
              for (const skipped of files.slice(finished.length)) {
                finished.push({ name: skipped.name, detail: "Skipped. " + detail, failed: true });
              }
              break;
            }
          }
        }
      }
      const failed = finished.filter(item => item.failed).length;
      setResults(finished);
      setMessage(inDemo
        ? `Selected ${files.length}. No files uploaded. ${failed ? failed + " need attention." : ""}`
        : `${added} uploaded, ${duplicates} already on file, ${failed} failed or skipped.`);
      if (!inDemo) {
        await load();
        if (added) onChange?.();
      }
    } finally {
      setBusy(false);
      onBusy?.(false);
    }
  };

  const readAgain = async (u: UploadInfo) => {
    setError(null);
    try {
      await api(`/api/uploads/${u.id}/read`, { body: {} });
      setMessage(`Reading ${u.name} again.`);
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not start reading that file.");
    }
  };

  const remove = async (u: UploadInfo) => {
    setError(null);
    try {
      await api(`/api/uploads/${u.id}`, { method: "DELETE" });
      setMessage(`Deleted ${u.name}.`);
      await load();
      onChange?.();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not delete that file.");
    }
  };

  return (
    <section aria-labelledby="resume-h" className="card">
      <h2 id="resume-h">Resume sources</h2>
      <p id="upload-help" className="muted small">
        Choose one or more PDF or Word (.docx) files, up to 10 MB each.
        {inDemo
          ? " Preview names and sizes only. File contents stay unread and the sample profile stays the same."
          : " Each file uploads when you select it. Confirm facts from any version to build one profile for tailored resumes."}
      </p>
      <div className="upload-row">
        <input
          multiple
          id="resume-file"
          className="visually-hidden"
          type="file"
          accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          disabled={busy}
          aria-describedby={error ? "upload-help upload-error" : "upload-help"}
          onChange={(e) => {
            const files = Array.from(e.currentTarget.files ?? []);
            e.currentTarget.value = "";
            void send(files);
          }}
        />
        <label htmlFor="resume-file" className={`btn btn-primary${busy ? " is-busy" : ""}`} aria-disabled={busy}>
          {busy ? "Uploading…" : inDemo ? "Preview resume files" : "Choose resume files"}
        </label>
      </div>
      <div role="status" aria-live="polite" className="small status-line">
        {message}
      </div>
      {error && (
        <p id="upload-error" className="field-error" role="alert">
          {error}
        </p>
      )}

      {results.length > 0 && (
        <ul className="batch-results small" aria-label="Last selection">
          {results.map((result, i) => (
            <li key={i}>
              <strong>{result.name}</strong>
              <span className={result.failed ? "field-error" : "muted"}>{result.detail}</span>
            </li>
          ))}
        </ul>
      )}
      {uploads && uploads.length > 1 && (
        <p className="small banner banner-info">
          Check for repeated jobs and dates across versions before confirming. Keep each role once.
        </p>
      )}
      {inDemo ? null : uploads === null ? (
        <p aria-live="polite">Loading…</p>
      ) : uploads.length === 0 ? (
        <p className="muted small">No files yet. You can also skip this and type your profile in yourself.</p>
      ) : (
        <ul className="sessions uploads">
          {uploads.map((u) => {
            const s = STATUS_TEXT[u.extractionStatus];
            return (
              <li key={u.id}>
                <div className="upload-info">
                  <a href={`/api/uploads/${u.id}/file`} className="upload-name" download>
                    {u.name}
                  </a>
                  <div className="muted small">
                    {kind(u.mediaType)} · {fileSize(u.sizeBytes)} · <span className={`pill ${s.pill}`}>{s.label}</span>
                  </div>
                  {u.extractionMessage && <p className="small upload-note">{u.extractionMessage}</p>}
                </div>
                <div className="row-actions">
                  {(u.extractionStatus === "failed" || u.extractionStatus === "waiting_for_ai") && (
                    <button type="button" className="btn" disabled={busy} onClick={() => void readAgain(u)} aria-label={`Read ${u.name} again`}>
                      Read again
                    </button>
                  )}
                  <button type="button" className="btn" disabled={busy} onClick={() => void remove(u)} aria-label={`Delete ${u.name}`}>
                    Delete
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function Profile({ me }: { me: Me | null | undefined }) {
  const [refreshKey, setRefreshKey] = useState(0);
  const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);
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
        <h1>My profile</h1>
        <p>
          You are signed out. <a href="/">Sign in</a> to build your profile.
        </p>
      </main>
    );
  }
  return (
    <main className="page narrow" id="main">
      <h1>My profile</h1>
      <a href={screenLink("/setup")}>Edit setup</a>
      <p className="muted">
        One true record of your work, study and skills. Every resume we make for you is built only from what you
        confirm here.
      </p>
      {!inDemo && <AiStatus />}
      <ResumeUploads onChange={refresh} />
      <ProfileReview refreshKey={refreshKey} />
    </main>
  );
}
