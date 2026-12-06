import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./lib/supabase";
import { api } from "./lib/api";
import { API_BASE } from "./lib/config";
import AuthScreen from "./components/AuthScreen";
import Chat from "./components/Chat";
import Sidebar, { type View } from "./components/Sidebar";
import Topbar from "./components/Topbar";
import { Logo } from "./components/Icons";
import type { Role } from "../shared/types";
import { loadPrefs, savePrefs, type Prefs } from "./lib/prefs";
import { listConversations, type ConvIndex } from "./lib/history";
import type { Provider } from "./lib/models";

const Settings = lazy(() => import("./components/Settings"));
const Dashboard = lazy(() => import("./components/Dashboard"));
const ExploreModels = lazy(() => import("./components/ExploreModels"));
const ImageStudio = lazy(() => import("./components/ImageStudio"));
const VoiceAssistant = lazy(() => import("./components/VoiceAssistant"));
const Library = lazy(() => import("./components/Library"));

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [recovery, setRecovery] = useState(false);
  const [role, setRole] = useState<Role>("USER");
  const [view, setView] = useState<View>("home");
  const [prefs, setPrefsState] = useState<Prefs>(loadPrefs);
  const [list, setList] = useState<ConvIndex[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [chatNonce, setChatNonce] = useState(0);
  const [draft, setDraft] = useState<string | undefined>();
  const [providers, setProviders] = useState<Provider[]>([]);
  const [modelsErr, setModelsErr] = useState("");
  const [navOpen, setNavOpen] = useState(false);
  const setPrefs = (p: Prefs) => { setPrefsState(p); savePrefs(p); };
  const refreshList = useCallback(() => { listConversations().then(setList); }, []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((ev, s) => { setSession(s); if (ev === "PASSWORD_RECOVERY") setRecovery(true); });
    return () => data.subscription.unsubscribe();
  }, []);
  useEffect(() => {
    if (!session) return;
    refreshList();
    if (!API_BASE) return;
    api<{ role: Role }>("/api/me").then((m) => setRole(m.role)).catch(() => setRole("USER"));
    api<{ providers: Provider[] }>("/api/models").then((r) => setProviders(r.providers)).catch((e) => setModelsErr(e.message));
  }, [session?.user.id]);

  if (session === undefined) return <div className="splash"><Logo size={44} /></div>;
  if (!session || recovery) return <AuthScreen recovery={recovery} onDone={() => setRecovery(false)} />;

  const go = (v: View) => { setView(v); setNavOpen(false); };
  const newChat = (text?: string) => { setActiveId(null); setDraft(text); setChatNonce((n) => n + 1); go("home"); };
  const openChat = (id: string) => { setActiveId(id); setDraft(undefined); setChatNonce((n) => n + 1); go("home"); };
  const meta = session.user.user_metadata ?? {};
  const name: string = meta.full_name || meta.name || (session.user.email ?? "User").split("@")[0];

  return (
    <div className={`app ${navOpen ? "nav-open" : ""}`}>
      <Sidebar view={view} go={go} list={list} activeId={activeId} openChat={openChat} newChat={() => newChat()}
        refreshList={refreshList} onCleared={() => { setActiveId(null); setChatNonce((n) => n + 1); }}
        name={name} email={session.user.email ?? ""} role={role} close={() => setNavOpen(false)} />
      <div className="scrim" onClick={() => setNavOpen(false)} />
      <div className="main-col">
        <Topbar prefs={prefs} setPrefs={setPrefs} providers={providers} modelsErr={modelsErr} openNav={() => setNavOpen(true)} openModels={() => go("models")} />
        {!API_BASE && <div className="banner">Backend not connected yet. Chat needs the KENSEI API Worker URL (repository variable <code>KENSEI_API_BASE</code>).</div>}
        <main className="main">
          {view === "home" && <Chat key={chatNonce} convId={activeId} initialDraft={draft} name={name} prefs={prefs} setPrefs={setPrefs}
            onSaved={(id) => { setActiveId(id); refreshList(); }} go={go} newChat={newChat} />}
          <Suspense fallback={<div className="loading">Loading…</div>}>
            {view === "models" && <ExploreModels providers={providers} error={modelsErr} prefs={prefs} setPrefs={setPrefs} onUse={() => go("home")} />}
            {view === "image" && <ImageStudio />}
            {view === "voice" && <VoiceAssistant prefs={prefs} />}
            {view === "library" && <Library list={list} openChat={openChat} refreshList={refreshList} />}
            {view === "settings" && <Settings prefs={prefs} setPrefs={setPrefs} email={session.user.email ?? ""} role={role} />}
            {view === "dashboard" && <Dashboard role={role} />}
          </Suspense>
        </main>
      </div>
    </div>
  );
}
