import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { supabase } from "../lib/supabase";
import type { Prefs } from "../lib/prefs";
import type { Role } from "../../shared/types";

interface Provider { id: string; name: string; available: boolean; key_source: "user" | "platform" | null; models: string[]; error?: string }
interface Key { provider: string; label: string | null; last4: string; default_model: string | null; updated_at: string }

export default function Settings({ prefs, setPrefs, email, role }: { prefs: Prefs; setPrefs: (p: Prefs) => void; email: string; role: Role }) {
  const [providers, setProviders] = useState<Provider[]>([]);
  const [keys, setKeys] = useState<Key[]>([]);
  const [usage, setUsage] = useState<any[]>([]);
  const [form, setForm] = useState({ provider: "groq", apiKey: "", label: "" });
  const [msg, setMsg] = useState("");
  const [testing, setTesting] = useState<string | null>(null);

  const reload = () => {
    api<{ providers: Provider[] }>("/api/models").then((r) => setProviders(r.providers)).catch((e) => setMsg(e.message));
    api<{ keys: Key[] }>("/api/keys").then((r) => setKeys(r.keys)).catch(() => {});
    api<{ rows: any[] }>("/api/usage/me").then((r) => setUsage(Array.isArray(r.rows) ? r.rows : [])).catch(() => {});
  };
  useEffect(reload, []);

  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setMsg("");
    try { await api("/api/keys", { method: "PUT", body: JSON.stringify(form) }); setForm({ ...form, apiKey: "", label: "" }); setMsg("Key saved (encrypted on the server)."); reload(); }
    catch (err: any) { setMsg(err.message); }
  };
  const test = async (provider: string, apiKey?: string) => {
    setTesting(provider); setMsg("");
    try { const r = await api<any>("/api/keys/test", { method: "POST", body: JSON.stringify({ provider, apiKey }) }); setMsg(r.ok ? `${provider}: connected in ${r.latency_ms} ms, ${r.model_count} models available.` : `${provider}: ${r.error}`); }
    catch (err: any) { setMsg(err.message); } finally { setTesting(null); }
  };
  const remove = async (provider: string) => { if (!confirm(`Delete your ${provider} key?`)) return; await api(`/api/keys/${provider}`, { method: "DELETE" }); reload(); };
  const pinnedProvider = providers.find((p) => p.id === prefs.pinned?.provider);
  const keyable = providers.filter((p) => p.id !== "pollinations");
  const totalReq = usage.reduce((n, r) => n + Number(r.requests), 0);

  return (
    <div className="page">
      <h2>Settings</h2>
      <section className="panel">
        <h3>Account</h3>
        <p>{email} · role <b>{role}</b></p>
        <button onClick={() => supabase.auth.signOut()}>Sign out</button>
      </section>

      <section className="panel">
        <h3>Response mode</h3>
        <div className="seg">{(["fast", "balanced", "advanced"] as const).map((m) => <button key={m} className={prefs.mode === m ? "on" : ""} onClick={() => setPrefs({ ...prefs, mode: m })}>{m}</button>)}</div>
        <p className="fine">Fast: lowest measured latency, short context. Balanced: default. Advanced: most capable configured model, longest context.</p>
        <h3>Model</h3>
        <div className="row">
          <select value={prefs.pinned?.provider ?? ""} onChange={(e) => { const p = providers.find((x) => x.id === e.target.value); setPrefs({ ...prefs, pinned: p ? { provider: p.id, model: p.models[0] ?? "" } : undefined }); }}>
            <option value="">Automatic (smart router)</option>
            {providers.filter((p) => p.available).map((p) => <option key={p.id} value={p.id}>{p.name}{p.key_source === "user" ? " — your key" : ""}</option>)}
          </select>
          {pinnedProvider && (
            <select value={prefs.pinned?.model} onChange={(e) => setPrefs({ ...prefs, pinned: { provider: pinnedProvider.id, model: e.target.value } })}>
              {pinnedProvider.models.map((m) => <option key={m}>{m}</option>)}
            </select>
          )}
        </div>
        {pinnedProvider?.error && <p className="err">Could not list models: {pinnedProvider.error}</p>}
        <label className="check"><input type="checkbox" checked={prefs.allowFallback} onChange={(e) => setPrefs({ ...prefs, allowFallback: e.target.checked })} /> If my selected model fails, allow a fallback to another available model (always shown in the reply)</label>
      </section>

      <section className="panel">
        <h3>Your API keys</h3>
        <p className="fine">Keys are encrypted with AES-256-GCM on the server and are never sent back to the browser. Usage on your own key is billed by that provider to you.</p>
        {keys.map((k) => (
          <div className="keyrow" key={k.provider}>
            <span><b>{k.provider}</b> ••••{k.last4} {k.label && <small>({k.label})</small>}</span>
            <span><button onClick={() => test(k.provider)} disabled={testing === k.provider}>{testing === k.provider ? "Testing…" : "Test"}</button> <button onClick={() => setForm({ ...form, provider: k.provider })}>Change</button> <button className="danger" onClick={() => remove(k.provider)}>Delete</button></span>
          </div>
        ))}
        <form className="row wrap" onSubmit={save}>
          <select value={form.provider} onChange={(e) => setForm({ ...form, provider: e.target.value })}>{keyable.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          <input type="password" autoComplete="off" placeholder="API key" value={form.apiKey} onChange={(e) => setForm({ ...form, apiKey: e.target.value })} required />
          <input placeholder="Label (optional)" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />
          <button type="button" onClick={() => test(form.provider, form.apiKey)} disabled={!form.apiKey}>Test</button>
          <button className="primary">Save</button>
        </form>
        {msg && <p role="status">{msg}</p>}
      </section>

      <section className="panel">
        <h3>Your usage (30 days)</h3>
        <p>{totalReq} requests</p>
        <table><thead><tr><th>Day</th><th>Model</th><th>Key</th><th>Requests</th></tr></thead>
          <tbody>{usage.slice(0, 30).map((r, i) => <tr key={i}><td>{r.day}</td><td>{r.provider}:{r.model}</td><td>{r.key_source}</td><td>{r.requests}</td></tr>)}</tbody></table>
      </section>
    </div>
  );
}
