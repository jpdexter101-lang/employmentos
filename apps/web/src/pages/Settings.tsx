import { useCallback, useEffect, useState } from "react";
import { api, ApiError, type Me } from "../api.ts";

interface Session {
  id: string;
  userAgent: string | null;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

/** "Chrome on Windows" style label from a user-agent string. Good enough to recognise a device. */
export function deviceLabel(ua: string | null): string {
  if (!ua) return "Unknown device";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Chrome\//.test(ua)
      ? "Chrome"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /Safari\//.test(ua)
          ? "Safari"
          : "Browser";
  const os = /Windows/.test(ua)
    ? "Windows"
    : /Android/.test(ua)
      ? "Android"
      : /iPhone|iPad/.test(ua)
        ? "iPhone or iPad"
        : /Mac OS X/.test(ua)
          ? "Mac"
          : /Linux/.test(ua)
            ? "Linux"
            : "unknown system";
  return `${browser} on ${os}`;
}

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export function Settings({ me }: { me: Me | null | undefined }) {
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setSessions((await api<{ sessions: Session[] }>("/api/auth/sessions")).sessions);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not load your devices.");
    }
  }, []);

  useEffect(() => {
    if (me) void load();
  }, [me, load]);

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
        <h1>Settings</h1>
        <p>
          You are signed out. <a href="/">Sign in</a> to see your settings.
        </p>
      </main>
    );
  }

  const signOut = async (s: Session) => {
    setError(null);
    try {
      await api(`/api/auth/sessions/${s.id}`, { method: "DELETE" });
      if (s.current) {
        window.location.href = "/";
        return;
      }
      setMessage(`Signed out ${deviceLabel(s.userAgent)}.`);
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not sign that device out.");
    }
  };

  return (
    <main className="page narrow" id="main">
      <h1>Settings</h1>
      <section aria-labelledby="devices-h" className="card">
        <h2 id="devices-h">Signed-in devices</h2>
        <p className="muted small">If you see a device you do not recognise, sign it out.</p>
        <div role="status" aria-live="polite" className="small">
          {message}
        </div>
        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}
        {sessions === null ? (
          <p aria-live="polite">Loading…</p>
        ) : (
          <ul className="sessions">
            {sessions.map((s) => (
              <li key={s.id}>
                <div>
                  <strong>{deviceLabel(s.userAgent)}</strong>
                  {s.current && <span className="pill pill-working tag">This device</span>}
                  <div className="muted small">
                    Signed in {when(s.createdAt)} · last active {when(s.lastSeenAt)}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn"
                  onClick={() => void signOut(s)}
                  aria-label={`Sign out ${deviceLabel(s.userAgent)}${s.current ? " (this device)" : ""}`}
                >
                  Sign out
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
