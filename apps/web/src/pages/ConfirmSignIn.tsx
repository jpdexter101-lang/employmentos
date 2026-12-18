import { useState } from "react";
import { api, ApiError } from "../api.ts";

// The token travels in the #fragment, which browsers never send to servers or
// write to server logs. We read it once and wipe it from the address bar.
function takeTokenFromUrl(): string | null {
  if (window.location.pathname !== "/signin/confirm") return null;
  const token = new URLSearchParams(window.location.hash.slice(1)).get("token");
  if (token) window.history.replaceState(null, "", window.location.pathname);
  return token;
}
const initialToken = takeTokenFromUrl();

export function ConfirmSignIn() {
  const [token] = useState(initialToken);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(token ? null : "This sign-in link is incomplete.");

  // A button, not an automatic sign-in: email security scanners open links
  // by themselves, and that must not use up the link.
  const confirm = async () => {
    if (!token) return;
    setBusy(true);
    try {
      await api("/api/auth/verify", { body: { token } });
      window.location.href = "/";
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Try again.");
      setBusy(false);
    }
  };

  return (
    <main className="page narrow" id="main">
      <h1>Sign in to EmploymentOS</h1>
      {error ? (
        <>
          <p className="banner banner-bad" role="alert">
            {error}
          </p>
          <p>
            <a className="btn btn-primary" href="/">
              Get a new link
            </a>
          </p>
        </>
      ) : (
        <>
          <p>Press the button to finish signing in on this device.</p>
          <button type="button" className="btn btn-primary" onClick={() => void confirm()} disabled={busy}>
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </>
      )}
    </main>
  );
}
