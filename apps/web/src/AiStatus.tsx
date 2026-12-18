import { useEffect, useState } from "react";
import { api } from "./api.ts";

type State = "checking" | "waiting" | "configured" | "unknown";

// Test Grounds reports a missing provider as a passing check with waiting=true.
// Configuration alone does not prove that a live model call succeeded.
export function AiStatus() {
  const [state, setState] = useState<State>("checking");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setState("checking");
    api<{ live: { name: string; ok: boolean; waiting?: boolean }[] }>("/api/test-grounds")
      .then(({ live }) => {
        const ai = live.find(check => check.name === "AI connection");
        if (active) setState(ai?.waiting ? "waiting" : ai?.ok ? "configured" : "unknown");
      })
      .catch(() => { if (active) setState("unknown"); });
    return () => { active = false; };
  }, [attempt]);

  const copy = {
    checking: "Checking AI configuration...",
    waiting: "AI is off. You can enter facts manually and search employer listings. Personal uploads will wait for AI.",
    configured: "AI is configured. Uploaded resume text can go to the AI provider for analysis. This check does not test a live call.",
    unknown: "Could not check AI configuration. Check again before uploading personal files.",
  };
  return (
    <div className="connection-note small">
      <span role="status">{copy[state]}</span>{" "}
      <button type="button" className="link-btn" disabled={state === "checking"} onClick={() => setAttempt(n => n + 1)}>
        Check again
      </button>
    </div>
  );
}
