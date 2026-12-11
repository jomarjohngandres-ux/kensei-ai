import { useState } from "react";
import type { Prefs } from "../lib/prefs";
import type { Provider } from "../lib/models";
import type { Mode } from "../../shared/types";
import { API_BASE } from "../lib/config";
import { Icon } from "./Icons";

export default function ExploreModels({ providers, error, prefs, setPrefs, onUse }: { providers: Provider[]; error: string; prefs: Prefs; setPrefs: (p: Prefs) => void; onUse: () => void }) {
  const [q, setQ] = useState("");
  const match = (s: string) => s.toLowerCase().includes(q.toLowerCase());
  const shown = providers.map((p) => ({ ...p, models: p.models.filter((m) => !q || match(m) || match(p.name)) })).filter((p) => p.models.length || (!q && !p.available));
  return (
    <div className="page">
      <div className="page-head"><h2>Explore Models</h2><p className="muted">Choose automatic routing or pin a specific model. Your choice is used for every new message.</p></div>
      <div className="card-grid three">
        {(["fast", "balanced", "advanced"] as Mode[]).map((m) => {
          const on = !prefs.pinned && prefs.mode === m;
          return <button key={m} className={`card select ${on ? "on" : ""}`} onClick={() => { setPrefs({ ...prefs, mode: m, pinned: undefined }); onUse(); }}>
            <b>Auto · {m[0].toUpperCase() + m.slice(1)}</b><span className="muted small">{m === "fast" ? "Lowest measured first-token latency" : m === "balanced" ? "Default routing, slow providers demoted" : "Most capable configured model first"}</span>{on && <span className="badge">Active</span>}
          </button>;
        })}
      </div>
      <div className="search-box"><Icon name="search" size={16} /><input placeholder="Search models" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search models" /></div>
      {!API_BASE ? <div className="card empty-card">Models load from the KENSEI backend, which isn't connected yet.</div>
        : error ? <div className="card empty-card err">Could not load models: {error}</div>
        : providers.length === 0 ? <div className="card empty-card">Loading models…</div>
        : shown.map((p) => (
          <section key={p.id} className="card">
            <div className="row between"><h3>{p.name}</h3><span className={`badge ${p.available ? "" : "dim"}`}>{p.available ? (p.key_source === "user" ? "Your key" : p.key_source === "platform" ? "Platform" : "Free") : "Needs API key"}</span></div>
            {p.error && <p className="err small">{p.error}</p>}
            <div className="model-list">
              {p.models.map((m) => {
                const on = prefs.pinned?.provider === p.id && prefs.pinned.model === m;
                return <button key={m} disabled={!p.available} className={`model-chip ${on ? "on" : ""}`} onClick={() => { setPrefs({ ...prefs, pinned: { provider: p.id, model: m } }); onUse(); }}>{m}{on && <Icon name="check" size={14} />}</button>;
              })}
              {!p.available && p.models.length === 0 && <span className="muted small">Add a key in Settings to use this provider.</span>}
            </div>
          </section>
        ))}
      <label className="check"><input type="checkbox" checked={prefs.allowFallback} onChange={(e) => setPrefs({ ...prefs, allowFallback: e.target.checked })} /> If a pinned model fails, allow fallback to another available model (always shown in the reply)</label>
    </div>
  );
}
