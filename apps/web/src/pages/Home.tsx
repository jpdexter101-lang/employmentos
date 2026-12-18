import { Setup } from "./Setup.tsx";
import { AiStatus } from "../AiStatus.tsx";
import { demoUrl } from "../demo.ts";
import { useId, useRef, useState } from "react";
import { api, ApiError, type Me } from "../api.ts";

export function Home({ me }: { me: Me | null | undefined }) {
  if (me === undefined) {
    return (
      <main className="page narrow" id="main">
        <p aria-live="polite">Loading…</p>
      </main>
    );
  }
  return me ? <Setup me={me} returning={<SignedIn me={me} />} /> : <SignInForm />;
}

function SignedIn({ me }: { me: Me }) {
  const [busy, setBusy] = useState(false);
  const signOut = async () => {
    setBusy(true);
    await api("/api/auth/logout", { body: {} }).catch(() => undefined);
    window.location.href = "/";
  };
  return (
    <main className="page narrow" id="main">
      <h1>Welcome</h1>
      <AiStatus />
      <p>
        You are signed in as <strong>{me.email}</strong>.
      </p>
      <div className="card">
        <h2>Build your career profile</h2>
        <p className="muted">
          Add work, projects and skills to your profile. Use the same confirmed facts for job matching and resume drafts.
        </p>
        <p className="actions">
          <a className="btn btn-primary" href="/profile">
            Go to my profile
          </a>
          <a className="btn" href="/setup">Edit setup</a>
          <a className="btn" href="/jobs">Find jobs</a>
          <a className="btn" href="/resume">My resume</a>
        </p>
      </div>
      <p className="actions">
        <a className="btn" href={demoUrl}>Open demo</a>
        <a className="btn" href="/settings">
          Your devices
        </a>
        <button type="button" className="btn" onClick={() => void signOut()} disabled={busy}>
          {busy ? "Signing out…" : "Sign out"}
        </button>
      </p>
    </main>
  );
}

function SignInForm() {
  const id = useId();
  const emailId = `${id}-email`;
  const errorId = `${id}-error`;
  const inputRef = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) {
      setError("Type your email address.");
      inputRef.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api("/api/auth/email-link", { body: { email } });
      setSentTo(email.trim());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Try again.");
      inputRef.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  if (sentTo) {
    return (
      <main className="page narrow" id="main">
        <h1>Check the Dev inbox</h1>
        <p role="status">
          We created a sign-in link for <strong>{sentTo}</strong>. It works once and expires in 15 minutes.
        </p>
        <p>Choose the newest message for your address, then select Sign in. No email leaves this PC.</p>
        <a className="btn btn-primary" href="/test-grounds#dev-inbox">Open the Dev inbox</a>
        <p>
          <button type="button" className="link-btn" onClick={() => setSentTo(null)}>
            Use a different email
          </button>
        </p>
      </main>
    );
  }

  return (
    <main className="page narrow" id="main">
      <h1>Sign in to your workspace</h1>
      <AiStatus />
      <p className="muted">Use the same test address each time. Anyone with access to this PC's Dev inbox can open local sign-in links.</p>
      <form className="card form" onSubmit={(e) => void submit(e)} noValidate>
        <label htmlFor={emailId}>Email address</label>
        <input
          ref={inputRef}
          id={emailId}
          type="email"
          inputMode="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          aria-required="true"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
        />
        {error && (
          <p id={errorId} className="field-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Sending…" : "Create a sign-in link"}
        </button>
      </form>
      <section className="card demo-start">
        <h2>Explore with a sample profile</h2>
        <p>Compare jobs, edit a resume and prepare an application. No email needed. Refresh to reset.</p>
        <a className="btn btn-primary" href={demoUrl}>Open demo</a>
        <p><a href="/?demo=1#/setup">Try setup with sample data</a></p>
      </section>
    </main>
  );
}
