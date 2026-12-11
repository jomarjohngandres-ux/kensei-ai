import { lazy, Suspense, useEffect, useState } from "react";
import { api } from "../lib/api";
import { API_BASE } from "../lib/config";
import { listConversations, listImages } from "../lib/history";
import type { Role } from "../../shared/types";
const AdminDashboard = lazy(() => import("../admin/AdminDashboard"));

export default function Dashboard({ role }: { role: Role }) {
  const [usage, setUsage] = useState<any[] | null>(null);
  const [err, setErr] = useState("");
  const [local, setLocal] = useState({ chats: 0, images: 0 });
  useEffect(() => {
    Promise.all([listConversations(), listImages()]).then(([c, i]) => setLocal({ chats: c.length, images: i.length }));
    if (API_BASE) api<{ rows: any[] }>("/api/usage/me").then((r) => setUsage(Array.isArray(r.rows) ? r.rows : [])).catch((e) => setErr(e.message));
  }, []);
  const total = usage?.reduce((n, r) => n + Number(r.requests), 0) ?? null;
  const models = usage ? new Set(usage.map((r) => `${r.provider}:${r.model}`)).size : null;
  const isAdmin = role === "ADMIN" || role === "MASTER_ADMIN";
  return (
    <div className="page">
      <div className="page-head"><h2>Dashboard</h2><p className="muted">Your activity on KENSEI AI.</p></div>
      <div className="stats">
        {([["Requests (30 days)", total], ["Models used", models], ["Saved chats", local.chats], ["Images created", local.images]] as [string, number | null][]).map(([l, v]) => <div className="stat" key={l}><b>{v == null ? "—" : v.toLocaleString()}</b><span>{l}</span></div>)}
      </div>
      {err && <p className="err small">Usage unavailable: {err}</p>}
      {!API_BASE && <p className="muted small">Server usage appears once the backend is connected.</p>}
      {usage && usage.length > 0 && (
        <section className="card scroll"><h3>Recent usage</h3>
          <table><thead><tr><th>Day</th><th>Model</th><th>Key</th><th>Requests</th></tr></thead>
            <tbody>{usage.slice(0, 30).map((r, i) => <tr key={i}><td>{r.day}</td><td>{r.provider}:{r.model}</td><td>{r.key_source}</td><td>{r.requests}</td></tr>)}</tbody></table>
        </section>
      )}
      {isAdmin && <Suspense fallback={<div className="loading">Loading admin…</div>}><AdminDashboard role={role} /></Suspense>}
    </div>
  );
}
