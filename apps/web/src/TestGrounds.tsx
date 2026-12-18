import { demoUrl } from "./demo.ts";
import { useCallback, useEffect, useState } from "react";

interface Feature {
  id: string;
  phase: number;
  title: string;
  what: string;
  try?: string;
  needs?: string;
}
interface TestResult {
  feature: string | null;
  name: string;
  status: "passed" | "failed" | "skipped" | "pending";
  failure: string | null;
  ms: number;
}
interface Status {
  generatedAt: string;
  typecheck: { ok: boolean; output: string };
  runError: string | null;
  totals: { passed: number; failed: number; skipped: number };
  tests: TestResult[];
}
interface LiveCheck {
  name: string;
  ok: boolean;
  detail: string;
  waiting?: boolean;
}
interface Payload {
  features: { features: Feature[] } | null;
  status: Status | null;
  live: LiveCheck[];
  devTools?: boolean;
}
interface DevEmail {
  id: string;
  toAddress: string;
  subject: string;
  link: string | null;
  createdAt: string;
}

/** Emails the app would have sent. Lets you try sign-in without a real mail service. */
function DevInbox() {
  const [emails, setEmails] = useState<DevEmail[] | null>(null);
  const load = useCallback(async () => {
    const res = await fetch("/api/dev/outbox");
    setEmails(res.ok ? ((await res.json()) as { emails: DevEmail[] }).emails : []);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (emails !== null && window.location.hash === "#dev-inbox") {
      document.getElementById("dev-inbox")?.scrollIntoView();
    }
  }, [emails]);

  return (
    <section aria-labelledby="dev-inbox-h" className="card" id="dev-inbox">
      <div className="feature-head">
        <h2 id="dev-inbox-h">Dev inbox</h2>
        <a className="btn btn-primary" href={demoUrl}>Open demo</a>
        <button type="button" className="btn" onClick={() => void load()}>
          Check for new email
        </button>
      </div>
      <p className="muted small">
        Emails the app would have sent. Nothing leaves this PC. Newest first; links work once and expire after 15
        minutes.
      </p>
      {emails === null ? (
        <p aria-live="polite">Loading…</p>
      ) : emails.length === 0 ? (
        <p className="muted">
          No emails yet. Go to <a href="/">Home</a> and ask for a sign-in link.
        </p>
      ) : (
        <ul className="checks">
          {emails.map((e) => (
            <li key={e.id}>
              <span className="pill pill-not-built">{new Date(e.createdAt).toLocaleTimeString()}</span>
              <span className="check-name">
                To {e.toAddress}: {e.subject}
              </span>
              {e.link && (
                <a className="small" href={e.link}>
                  Open the sign-in link
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

interface Sample {
  id: string;
  situation: string;
  fileName: string;
}

/** Invented resumes to try the upload and reading features with. */
function SampleResumes() {
  const [samples, setSamples] = useState<Sample[]>([]);
  useEffect(() => {
    fetch("/api/dev/samples")
      .then((r) => (r.ok ? r.json() : { samples: [] }))
      .then((d: { samples: Sample[] }) => setSamples(d.samples))
      .catch(() => setSamples([]));
  }, []);
  if (samples.length === 0) return null;
  return (
    <section aria-labelledby="samples-h" className="card">
      <h2 id="samples-h">Sample resumes</h2>
      <p className="muted small">
        Invented people, safe to upload. Save one, then upload it on My profile. Until an AI key is set, only these two
        can be read, using prepared answers that are labelled as samples.
      </p>
      <ul className="checks">
        {samples.map((s) => (
          <li key={s.id}>
            <a href={`/api/dev/samples/${s.id}`} download={s.fileName} className="check-name">
              {s.fileName}
            </a>
            <span className="muted small">{s.situation}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

type State = "working" | "broken" | "not-built";

const STATE_LABEL: Record<State, string> = {
  working: "Working",
  broken: "Broken",
  "not-built": "Not built yet",
};

function featureState(tests: TestResult[]): State {
  if (tests.length === 0) return "not-built";
  return tests.some((t) => t.status === "failed") ? "broken" : "working";
}

function timeAgo(iso: string): string {
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleString();
}

export function TestGrounds() {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/test-grounds");
      if (!res.ok) throw new Error(`Server answered ${res.status}`);
      setData((await res.json()) as Payload);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (error) {
    return (
      <main className="page">
        <h1>EmploymentOS Test Grounds</h1>
          <a className="btn btn-primary" href={demoUrl}>Open demo</a>
        <p className="banner banner-bad" role="alert">
          Cannot reach the local server: {error}. Start it with <code>Test Grounds.cmd</code>.
        </p>
      </main>
    );
  }
  if (!data) {
    return (
      <main className="page">
        <h1>EmploymentOS Test Grounds</h1>
        <p aria-live="polite">Loading results…</p>
      </main>
    );
  }

  const features = data.features?.features ?? [];
  const status = data.status;
  const byFeature = new Map<string, TestResult[]>();
  for (const t of status?.tests ?? []) {
    if (!t.feature) continue;
    byFeature.set(t.feature, [...(byFeature.get(t.feature) ?? []), t]);
  }
  const states = features.map((f) => featureState(byFeature.get(f.id) ?? []));
  const count = (s: State) => states.filter((x) => x === s).length;
  const phases = [...new Set(features.map((f) => f.phase))].sort();

  return (
    <main className="page" id="main">
      <header className="top">
        <div>
          <p className="eyebrow">EmploymentOS &middot; local preview on this PC</p>
          <h1>EmploymentOS Test Grounds</h1>
          <p className="muted">
            What is built, what works and what is broken. Results come from the real test suite, not from me saying
            so. Sample data only.
          </p>
        </div>
        <button type="button" className="btn" onClick={() => void load()}>
          Refresh
        </button>
      </header>

      <section aria-labelledby="summary-h" className="summary">
        <h2 id="summary-h" className="visually-hidden">
          Summary
        </h2>
        <Stat label="Working" value={count("working")} tone="good" />
        <Stat label="Broken" value={count("broken")} tone={count("broken") ? "bad" : "neutral"} />
        <Stat label="Not built yet" value={count("not-built")} tone="neutral" />
        <Stat
          label="Tests passing"
          value={status ? `${status.totals.passed}/${status.totals.passed + status.totals.failed}` : "none"}
          tone={status && status.totals.failed === 0 ? "good" : "bad"}
        />
      </section>

      {!status && (
        <p className="banner banner-bad" role="alert">
          No test results yet. Run <code>Test Grounds.cmd</code> to run the tests and refresh this page.
        </p>
      )}
      {status?.runError && (
        <div className="banner banner-bad" role="alert">
          <strong>Some test files could not run.</strong>
          <pre>{status.runError}</pre>
        </div>
      )}

      <section aria-labelledby="live-h" className="card">
        <h2 id="live-h">Live checks on this server</h2>
        <p className="muted small">Run again every time you press Refresh.</p>
        <ul className="checks">
          {data.live.map((c) => (
            <li key={c.name}>
              <Pill
                state={c.waiting ? "not-built" : c.ok ? "working" : "broken"}
                text={c.waiting ? "Waiting" : c.ok ? "OK" : "Failed"}
              />
              <span className="check-name">{c.name}</span>
              <span className="muted small">{c.detail}</span>
            </li>
          ))}
          {status && (
            <li>
              <Pill state={status.typecheck.ok ? "working" : "broken"} text={status.typecheck.ok ? "OK" : "Failed"} />
              <span className="check-name">Code type check</span>
              <span className="muted small">{status.typecheck.ok ? "No type errors" : status.typecheck.output}</span>
            </li>
          )}
        </ul>
        {status && <p className="muted small">Tests last run {timeAgo(status.generatedAt)}.</p>}
      </section>

      {data.devTools && <DevInbox />}
      {data.devTools && <SampleResumes />}

      {phases.map((phase) => (
        <section key={phase} aria-labelledby={`phase-${phase}`}>
          <h2 id={`phase-${phase}`}>{phase === 1 ? "Phase 1: profile and truthful resume" : `Phase ${phase}`}</h2>
          <ul className="features">
            {features
              .filter((f) => f.phase === phase)
              .map((f) => {
                const tests = byFeature.get(f.id) ?? [];
                const state = featureState(tests);
                return (
                  <li key={f.id} className={`feature feature-${state}`}>
                    <div className="feature-head">
                      <span className="feature-id">{f.id}</span>
                      <h3>{f.title}</h3>
                      <Pill state={state} text={STATE_LABEL[state]} />
                    </div>
                    <p>{f.what}</p>
                    {f.needs && state !== "working" && <p className="needs">Waiting on {f.needs}</p>}
                    {f.try && state !== "not-built" && (
                      <p className="try">
                        <strong>Try it:</strong> {f.try}
                      </p>
                    )}
                    {tests.length > 0 && (
                      <details>
                        <summary>
                          {tests.filter((t) => t.status === "passed").length} of {tests.length} tests passing
                        </summary>
                        <ul className="tests">
                          {tests.map((t) => (
                            <li key={t.name} className={`test test-${t.status}`}>
                              <span aria-hidden="true">{t.status === "passed" ? "✓" : t.status === "failed" ? "✗" : "–"}</span>
                              <span className="visually-hidden">{t.status}: </span>
                              {t.name}
                              {t.failure && <pre>{t.failure}</pre>}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </li>
                );
              })}
          </ul>
        </section>
      ))}
    </main>
  );
}

function Pill({ state, text }: { state: State; text: string }) {
  return <span className={`pill pill-${state}`}>{text}</span>;
}

function Stat({ label, value, tone }: { label: string; value: number | string; tone: "good" | "bad" | "neutral" }) {
  return (
    <div className={`stat stat-${tone}`}>
      <span className="stat-value">{value}</span>
      <span className="stat-label">{label}</span>
    </div>
  );
}
