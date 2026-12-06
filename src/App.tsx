import { lazy, Suspense, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./lib/supabase";
import { api } from "./lib/api";
import { API_BASE, APP_VERSION } from "./lib/config";
import AuthScreen from "./components/AuthScreen";
import Chat from "./components/Chat";
import type { Role } from "../shared/types";
import { loadPrefs, savePrefs, type Prefs } from "./lib/prefs";

const Settings = lazy(() => import("./components/Settings"));
const AdminDashboard = lazy(() => import("./admin/AdminDashboard"));

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [recovery, setRecovery] = useState(false);
  const [role, setRole] = useState<Role>("USER");
  const [view, setView] = useState<"chat" | "settings" | "admin">("chat");
  const [prefs, setPrefsState] = useState<Prefs>(loadPrefs);
  const setPrefs = (p: Prefs) => { setPrefsState(p); savePrefs(p); };

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((ev, s) => { setSession(s); if (ev === "PASSWORD_RECOVERY") setRecovery(true); });
    return () => data.subscription.unsubscribe();
  }, []);
  useEffect(() => {
    if (!session || !API_BASE) return;
    api<{ role: Role }>("/api/me").then((m) => setRole(m.role)).catch(() => setRole("USER"));
  }, [session?.user.id]);

  if (session === undefined) return <div className="splash"><div className="logo">剣</div></div>;
  if (!session || recovery) return <AuthScreen recovery={recovery} onDone={() => setRecovery(false)} />;
  const isAdmin = role === "ADMIN" || role === "MASTER_ADMIN";

  return (
    <div className="app">
      <header className="topbar">
        <button className="brand" onClick={() => setView("chat")}><span className="logo sm">剣</span> KENSEI AI <small>v{APP_VERSION}</small></button>
        <div className="modes" role="radiogroup" aria-label="Response mode">
          {(["fast", "balanced", "advanced"] as const).map((m) => (
            <button key={m} role="radio" aria-checked={prefs.mode === m} className={prefs.mode === m ? "on" : ""} onClick={() => setPrefs({ ...prefs, mode: m })}>{m[0].toUpperCase() + m.slice(1)}</button>
          ))}
        </div>
        <nav>
          {isAdmin && <button className={view === "admin" ? "on" : ""} onClick={() => setView("admin")}>Admin</button>}
          <button className={view === "settings" ? "on" : ""} onClick={() => setView("settings")}>Settings</button>
        </nav>
      </header>
      {!API_BASE && <div className="banner">Backend URL not configured. Set the <code>KENSEI_API_BASE</code> repository variable and redeploy (see docs/CONFIGURATION.md).</div>}
      <main className="main">
        {view === "chat" && <Chat prefs={prefs} setPrefs={setPrefs} />}
        <Suspense fallback={<div className="loading">Loading…</div>}>
          {view === "settings" && <Settings prefs={prefs} setPrefs={setPrefs} email={session.user.email ?? ""} role={role} />}
          {view === "admin" && isAdmin && <AdminDashboard role={role} />}
        </Suspense>
      </main>
    </div>
  );
}
