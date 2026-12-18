import { Setup } from "./pages/Setup.tsx";
import { demoUrl, inDemo, screenLink } from "./demo.ts";
import { Icon } from "./Icon.tsx";
import { useEffect, useState } from "react";
import { api, getMe, type Me } from "./api.ts";
import { Apply } from "./pages/Apply.tsx";
import { ConfirmSignIn } from "./pages/ConfirmSignIn.tsx";
import { Home } from "./pages/Home.tsx";
import { Jobs } from "./pages/Jobs.tsx";
import { Profile } from "./pages/Profile.tsx";
import { Resume } from "./pages/Resume.tsx";
import { Settings } from "./pages/Settings.tsx";
import { TestGrounds } from "./TestGrounds.tsx";

/** Tiny path router: every page is a real URL, links are plain anchors. */
export function Shell() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [hash, setHash] = useState(inDemo ? location.hash : "");
  const path = inDemo ? hash.slice(1).split("?")[0] || "/jobs" : location.pathname;
  useEffect(() => {
    if (!inDemo) return;
    const navigate = () => setHash(location.hash);
    window.addEventListener("hashchange", navigate);
    return () => window.removeEventListener("hashchange", navigate);
  }, []);
  useEffect(() => {
    if (!inDemo) return;
    window.scrollTo(0, 0);
    const main = document.querySelector("main");
    if (main) {
      main.tabIndex = -1;
      main.focus({ preventScroll: true });
    }
  }, [hash, me]);

  useEffect(() => {
    getMe()
      .then(setMe)
      .catch(() => setMe(null));
  }, []);

  let page: React.ReactNode;
  if (inDemo && !["/profile", "/resume", "/jobs", "/apply", "/setup"].includes(path)) page = <Jobs me={me} />;
  else if (path === "/test-grounds") page = <TestGrounds />;
  else if (path === "/signin/confirm") page = <ConfirmSignIn />;
  else if (path === "/setup") page = me ? <Setup me={me} /> : <Home me={me} />;
  else if (path === "/profile") page = <Profile me={me} />;
  else if (path === "/resume") page = <Resume me={me} />;
  else if (path === "/jobs") page = <Jobs me={me} />;
  else if (path === "/apply") page = <Apply me={me} />;
  else if (path === "/settings") page = <Settings me={me} />;
  else if (path === "/") page = <Home me={me} />;
  else
    page = (
      <main className="page" id="main">
        <h1>Page not found</h1>
        <p>
          <a href="/">Go to the home page</a>
        </p>
      </main>
    );

  return (
    <>
      <a className="skip-link" href="#main" onClick={inDemo ? e => { e.preventDefault(); document.getElementById("main")?.focus(); } : undefined}>
        Skip to content
      </a>
      {me ? (
        <div className="workspace">
          <Navigation path={path} />
          <div className="workspace-content">
            {inDemo && (
              <div className="demo-strip" role="region" aria-label="Demo controls">
                <span><strong>Demo</strong> &middot; Sample data only. Nothing is sent.</span>
                <a href={demoUrl} onClick={e => { e.preventDefault(); location.reload(); }}>Reset</a>
                <a href="/">Exit demo</a>
              </div>
            )}
            <div key={inDemo ? hash : path}>{page}</div>
          </div>
        </div>
      ) : (
        <>
          <header className="appbar">
            <a href="/" className="brand">EmploymentOS</a>
            {path !== "/" && <a href={demoUrl} className="demo-link">Open demo</a>}
            <a href="/test-grounds">Test Grounds</a>
          </header>
          {page}
        </>
      )}
    </>
  );
}

const links = [
  { href: "/profile", label: "My profile", icon: "M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21v-2a8 5 0 0 1 16 0v2" },
  { href: "/resume", label: "My resume", icon: "M5 3h9l5 5v13H5ZM14 3v6h5M9 13h6M9 17h4" },
  { href: "/jobs", label: "Find jobs", icon: "M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5" },
];

function Navigation({ path }: { path: string }) {
  const [error, setError] = useState(false);
  const logout = async () => {
    try {
      await api("/api/auth/logout", { body: {} });
      window.location.assign("/");
    } catch {
      setError(true);
    }
  };
  return (
    <header className="rail">
      <div className="wordmark">
        <Icon path="M3 7l9-5 9 5-9 5ZM3 12l9 5 9-5M3 17l9 5 9-5" />
        EmploymentOS
      </div>
      <nav aria-label="Main">
        {links.map(({href, label, icon}) => (
          <a key={href} href={screenLink(href)} aria-current={path === href ? "page" : path === "/apply" && href === "/jobs" ? "location" : undefined}>
            <Icon path={icon} />{label}
          </a>
        ))}
        <div className="settings-anchor">
          <button type="button" popoverTarget="settings-panel">
            <Icon path="M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z" />
            Settings
          </button>
          <div id="settings-panel" popover="auto">
            <a href="/test-grounds">Test Grounds</a>
            {inDemo ? <a href="/">Exit demo</a> : <button type="button" onClick={() => void logout()}>Sign out</button>}
            {error && <p role="alert">Could not sign out. Try again.</p>}
          </div>
        </div>
      </nav>
      <a className="grounds" href="/test-grounds">
        <Icon path="M9 3h6M10 3v7L4 20h16l-6-10V3M8 14h8" />Test Grounds
      </a>
    </header>
  );
}
