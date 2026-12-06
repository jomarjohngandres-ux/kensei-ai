import { useEffect, useState } from "react";
import { api, runCommand } from "../lib/api";
import { Markdown } from "../components/Markdown";
import type { Role } from "../../shared/types";

type Tab = "overview" | "users" | "releases" | "errors" | "audit" | "console";
const fmt = (n: any) => (n == null ? "—" : Math.round(Number(n)).toLocaleString());

export default function AdminDashboard({ role }: { role: Role }) {
  const [tab, setTab] = useState<Tab>("overview");
  const master = role === "MASTER_ADMIN";
  return (
    <div className="page admin">
      <h2>Admin <small>{role}</small></h2>
      <div className="tabs">{(["overview", "users", "releases", "errors", "audit", "console"] as Tab[]).map((t) => <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>{t}</button>)}</div>
      {tab === "overview" && <Overview master={master} />}
      {tab === "users" && <Users master={master} />}
      {tab === "releases" && <Rows path="/api/admin/releases" cols={["version", "status", "pr_number", "branch", "created_at", "deployed_at"]} />}
      {tab === "errors" && <Errors />}
      {tab === "audit" && <Rows path="/api/admin/audit" cols={["created_at", "actor_email", "action", "target", "ip"]} />}
      {tab === "console" && <Console />}
    </div>
  );
}

function Overview({ master }: { master: boolean }) {
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState("");
  const load = () => api("/api/admin/overview").then(setD).catch((e) => setErr(e.message));
  useEffect(() => { load(); const t = setInterval(load, 30_000); return () => clearInterval(t); }, []);
  if (err) return <p className="err">{err}</p>;
  if (!d) return <p className="loading">Loading real data…</p>;
  const o = d.overview;
  const setting = (k: string) => d.settings.find((s: any) => s.key === k)?.value;
  const maint = setting("maintenance") ?? { enabled: false, message: "" };
  const toggleMaint = async () => { await api("/api/admin/settings/maintenance", { method: "PUT", body: JSON.stringify({ ...maint, enabled: !maint.enabled }) }); load(); };
  const notif = setting("notifications") ?? { enabled: false, events: [] };
  const toggleNotif = async () => { await api("/api/admin/settings/notifications", { method: "PUT", body: JSON.stringify({ ...notif, enabled: !notif.enabled }) }); load(); };
  return (
    <>
      <div className="stats">
        {[["Users", o.users_total], ["Admins", o.admins], ["Requests 24h", o.requests_24h], ["Errors 24h", o.errors_24h], ["Active users 24h", o.active_users_24h], ["On user keys", o.user_key_requests_24h], ["App errors 24h", o.app_errors_24h]].map(([l, v]) => <div className="stat" key={l}><b>{fmt(v)}</b><span>{l}</span></div>)}
      </div>
      <section className="panel">
        <h3>Model performance (24h, real requests)</h3>
        {d.stats.length === 0 ? <p>No requests recorded yet.</p> : (
          <table><thead><tr><th>Model</th><th>Req</th><th>Err</th><th>p50 TTFT</th><th>p95 TTFT</th><th>p50 total</th></tr></thead>
            <tbody>{d.stats.map((s: any) => <tr key={s.provider + s.model}><td>{s.provider}:{s.model}</td><td>{s.requests}</td><td>{s.errors}</td><td>{fmt(s.p50_ttft_ms)} ms</td><td>{fmt(s.p95_ttft_ms)} ms</td><td>{fmt(s.p50_latency_ms)} ms</td></tr>)}</tbody></table>
        )}
      </section>
      <section className="panel">
        <h3>System</h3>
        <p>Version: <b>{setting("version")?.current ?? "unknown"}</b> · GitHub automation: {d.integrations.github ? "connected" : "not configured"} · Gmail: {d.integrations.gmail ? "configured" : "not configured"}</p>
        <p>Maintenance mode: <b>{maint.enabled ? "ON" : "off"}</b> <button onClick={toggleMaint}>{maint.enabled ? "Turn off" : "Turn on"}</button></p>
        {master && <p>Gmail notifications: <b>{notif.enabled ? "ON" : "off"}</b> <button onClick={toggleNotif}>{notif.enabled ? "Turn off" : "Turn on"}</button></p>}
        <h3>Recent CI / deploy runs</h3>
        {d.runs.length === 0 ? <p>None (or GitHub not configured).</p> : <ul>{d.runs.map((r: any) => <li key={r.url}><a href={r.url} target="_blank" rel="noreferrer">{r.name}</a> — {r.status}/{r.conclusion ?? "…"} · {r.sha?.slice(0, 7)}</li>)}</ul>}
      </section>
    </>
  );
}

function Users({ master }: { master: boolean }) {
  const [rows, setRows] = useState<any[]>([]);
  const [q, setQ] = useState("");
  const [msg, setMsg] = useState("");
  const load = () => api<{ users: any[] }>(`/api/admin/users?q=${encodeURIComponent(q)}`).then((r) => setRows(r.users)).catch((e) => setMsg(e.message));
  useEffect(() => { load(); }, []);
  const patch = async (id: string, body: object) => { setMsg(""); try { await api(`/api/admin/users/${id}`, { method: "PATCH", body: JSON.stringify(body) }); load(); } catch (e: any) { setMsg(e.message); } };
  return (
    <section className="panel">
      <form className="row" onSubmit={(e) => { e.preventDefault(); load(); }}><input placeholder="Search email" value={q} onChange={(e) => setQ(e.target.value)} /><button>Search</button></form>
      {msg && <p className="err">{msg}</p>}
      <table><thead><tr><th>Email</th><th>Role</th><th>Status</th><th>Actions</th></tr></thead>
        <tbody>{rows.map((u) => (
          <tr key={u.id}><td>{u.email}</td><td>{u.role}</td><td>{u.disabled ? "disabled" : "active"}</td>
            <td>{u.role !== "MASTER_ADMIN" && <>
              {master && <button onClick={() => patch(u.id, { role: u.role === "ADMIN" ? "USER" : "ADMIN" })}>{u.role === "ADMIN" ? "Revoke admin" : "Make admin"}</button>}{" "}
              {(master || u.role === "USER") && <button className="danger" onClick={() => patch(u.id, { disabled: !u.disabled })}>{u.disabled ? "Enable" : "Disable"}</button>}
            </>}{u.role === "MASTER_ADMIN" && <small>protected</small>}</td></tr>
        ))}</tbody></table>
    </section>
  );
}

function Rows({ path, cols }: { path: string; cols: string[] }) {
  const [rows, setRows] = useState<any[] | null>(null);
  useEffect(() => { api<{ rows: any[] }>(path).then((r) => setRows(r.rows)).catch(() => setRows([])); }, [path]);
  if (!rows) return <p className="loading">Loading…</p>;
  return <section className="panel scroll"><table><thead><tr>{cols.map((c) => <th key={c}>{c}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i}>{cols.map((c) => <td key={c}>{String(r[c] ?? "—").slice(0, 80)}</td>)}</tr>)}</tbody></table>{rows.length === 0 && <p>No records yet.</p>}</section>;
}

function Errors() {
  const [d, setD] = useState<any>(null);
  useEffect(() => { api("/api/admin/errors").then(setD).catch(() => setD({ app: [], provider: [] })); }, []);
  if (!d) return <p className="loading">Loading…</p>;
  return (
    <section className="panel scroll">
      <h3>Application errors</h3>
      {d.app.length === 0 ? <p>None.</p> : <ul>{d.app.map((e: any, i: number) => <li key={i}><small>{e.created_at.slice(0, 19)}</small> <b>{e.source}</b> {e.message}</li>)}</ul>}
      <h3>Provider errors</h3>
      {d.provider.length === 0 ? <p>None.</p> : <ul>{d.provider.map((e: any, i: number) => <li key={i}><small>{e.created_at.slice(0, 19)}</small> <b>{e.provider}:{e.model}</b> {e.error}</li>)}</ul>}
    </section>
  );
}

function Console() {
  const [input, setInput] = useState("/kensei status");
  const [out, setOut] = useState<{ cmd: string; text: string; ok: boolean }[]>([]);
  const [busy, setBusy] = useState(false);
  const run = async (e: React.FormEvent) => {
    e.preventDefault(); if (busy) return; setBusy(true);
    const r = await runCommand(input);
    setOut((o) => [{ cmd: input, text: r.text, ok: r.ok }, ...o]); setBusy(false);
  };
  return (
    <section className="panel">
      <form className="row" onSubmit={run}><input value={input} onChange={(e) => setInput(e.target.value)} /><button className="primary" disabled={busy}>{busy ? "Running…" : "Run"}</button></form>
      <div className="quick">{["status", "version", "benchmark", "diagnose-all", "router", "usage", "security", "audit", "release-history", "help"].map((c) => <button key={c} onClick={() => setInput(`/kensei ${c}`)}>{c}</button>)}</div>
      {out.map((o, i) => <div key={i} className={`msg assistant${o.ok ? "" : " error"}`}><div className="meta">{o.cmd}</div><Markdown text={o.text} /></div>)}
    </section>
  );
}
