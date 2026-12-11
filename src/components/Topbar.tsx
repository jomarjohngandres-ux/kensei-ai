import { useEffect, useRef, useState } from "react";
import { API_BASE } from "../lib/config";
import type { Prefs } from "../lib/prefs";
import type { Provider } from "../lib/models";
import type { Mode } from "../../shared/types";
import { Icon } from "./Icons";

type Status = "online" | "offline" | "degraded" | "unconfigured";
function useStatus(): Status {
  const [s, setS] = useState<Status>(API_BASE ? "online" : "unconfigured");
  useEffect(() => {
    if (!API_BASE) return;
    let alive = true;
    const check = async () => {
      if (!navigator.onLine) return alive && setS("offline");
      try { const r = await fetch(`${API_BASE}/api/health`, { cache: "no-store" }); alive && setS(r.ok ? "online" : "degraded"); } catch { alive && setS("degraded"); }
    };
    check();
    const t = setInterval(check, 60_000);
    addEventListener("online", check); addEventListener("offline", check);
    return () => { alive = false; clearInterval(t); removeEventListener("online", check); removeEventListener("offline", check); };
  }, []);
  return s;
}
const LABEL: Record<Status, string> = { online: "Online", offline: "Offline", degraded: "Backend unreachable", unconfigured: "Backend not connected" };

export default function Topbar({ prefs, setPrefs, providers, modelsErr, openNav, openModels }: { prefs: Prefs; setPrefs: (p: Prefs) => void; providers: Provider[]; modelsErr: string; openNav: () => void; openModels: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const status = useStatus();
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", h); document.addEventListener("keydown", k);
    return () => { document.removeEventListener("mousedown", h); document.removeEventListener("keydown", k); };
  }, [open]);
  const avail = providers.filter((p) => p.available);
  const label = prefs.pinned ? prefs.pinned.model : `Auto · ${prefs.mode[0].toUpperCase() + prefs.mode.slice(1)}`;
  const fullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.())?.catch?.(() => {});

  return (
    <header className="topbar">
      <button className="icon-btn only-mobile" aria-label="Open menu" onClick={openNav}><Icon name="menu" /></button>
      <div className="model-sel" ref={ref}>
        <button className="pill" onClick={() => setOpen((v) => !v)} aria-haspopup="listbox" aria-expanded={open}><Icon name="sparkle" size={16} /><span className="ellipsis">{label}</span><Icon name="chev" size={16} /></button>
        {open && (
          <div className="menu down model-menu" role="listbox">
            <div className="menu-label">Automatic</div>
            {(["fast", "balanced", "advanced"] as Mode[]).map((m) => (
              <button key={m} role="option" aria-selected={!prefs.pinned && prefs.mode === m} className={!prefs.pinned && prefs.mode === m ? "on" : ""}
                onClick={() => { setPrefs({ ...prefs, mode: m, pinned: undefined }); setOpen(false); }}>
                <span><b>Auto · {m[0].toUpperCase() + m.slice(1)}</b><small>{m === "fast" ? "Lowest latency" : m === "balanced" ? "Default" : "Most capable"}</small></span>
                {!prefs.pinned && prefs.mode === m && <Icon name="check" size={16} />}
              </button>
            ))}
            {avail.map((p) => (
              <div key={p.id}>
                <div className="menu-label">{p.name}{p.key_source === "user" ? " · your key" : ""}</div>
                {p.models.slice(0, 6).map((m) => {
                  const on = prefs.pinned?.provider === p.id && prefs.pinned.model === m;
                  return <button key={m} role="option" aria-selected={on} className={on ? "on" : ""} onClick={() => { setPrefs({ ...prefs, pinned: { provider: p.id, model: m } }); setOpen(false); }}><span className="ellipsis">{m}</span>{on && <Icon name="check" size={16} />}</button>;
                })}
              </div>
            ))}
            {modelsErr && <div className="menu-note">Models unavailable: {modelsErr}</div>}
            <button className="menu-foot" onClick={() => { setOpen(false); openModels(); }}>Explore all models</button>
          </div>
        )}
      </div>
      <div className="top-right">
        <span className={`status ${status}`} role="status"><i />{LABEL[status]}</span>
        <button className="icon-btn hide-mobile" aria-label="Toggle full screen" onClick={fullscreen}><Icon name="expand" /></button>
      </div>
    </header>
  );
}
