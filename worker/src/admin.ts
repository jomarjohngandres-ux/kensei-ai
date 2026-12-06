import { canChangeRole, canDisableUser, hasRole } from "../../shared/permissions";
import type { Role } from "../../shared/types";
import type { Env } from "./env";
import { DB, invalidateSetting } from "./db";
import { audit, forgetAuthCache, type AuthUser } from "./auth";
import { json } from "./http";
import { snapshot } from "./health";
import { GitHub } from "./github";
import { gmailConfigured } from "./notify";

const MASTER_SETTINGS = new Set(["router", "limits", "notifications", "version"]);

/** Dashboard API. Every route re-checks the role from the database-backed session. */
export async function handleAdmin(req: Request, env: Env, db: DB, user: AuthUser, path: string, cors: HeadersInit): Promise<Response> {
  if (!hasRole(user.role, "ADMIN")) { await audit(db, user, "admin.denied", path, {}, req); return json({ error: "Forbidden" }, 403, cors); }
  const url = new URL(req.url);

  if (req.method === "GET" && path === "/api/admin/overview") {
    const gh = new GitHub(env);
    const [overview, stats, settings, runs] = await Promise.all([
      db.rpc("kensei_overview"),
      db.rpc<any[]>("kensei_model_stats", { window_minutes: Number(url.searchParams.get("minutes") ?? 1440) }),
      db.select("app_settings", "select=key,value,updated_at"),
      gh.configured ? gh.runs("per_page=8").catch(() => []) : Promise.resolve([]),
    ]);
    return json({ overview, stats, health: snapshot(), settings, runs: runs.map((r: any) => ({ name: r.name, status: r.status, conclusion: r.conclusion, url: r.html_url, created_at: r.created_at, sha: r.head_sha })), integrations: { github: gh.configured, gmail: gmailConfigured(env) }, you: { email: user.email, role: user.role } }, 200, cors);
  }
  if (req.method === "GET" && path === "/api/admin/users") {
    const q = (url.searchParams.get("q") ?? "").toLowerCase().replace(/[^a-z0-9@._+-]/g, "");
    const rows = await db.select("profiles", `select=id,email,role,disabled,created_at&order=created_at.desc&limit=200${q ? `&email=ilike.*${q}*` : ""}`);
    return json({ users: rows }, 200, cors);
  }
  const um = path.match(/^\/api\/admin\/users\/([0-9a-f-]{36})$/);
  if (req.method === "PATCH" && um) {
    const b: any = await req.json().catch(() => ({}));
    const target = (await db.select<any>("profiles", `id=eq.${um[1]}&select=id,email,role,disabled`))[0];
    if (!target) return json({ error: "Not found" }, 404, cors);
    const patch: any = { updated_at: new Date().toISOString() };
    if (b.role !== undefined) {
      if (!["USER", "ADMIN"].includes(b.role) || !canChangeRole(user.role, target.role as Role, b.role)) return json({ error: "Only the Master Administrator can grant or revoke admin, and the master role cannot change." }, 403, cors);
      patch.role = b.role;
    }
    if (b.disabled !== undefined) {
      if (!canDisableUser(user.role, target.role)) return json({ error: "Not allowed to disable this account." }, 403, cors);
      patch.disabled = !!b.disabled;
    }
    await db.update("profiles", `id=eq.${target.id}`, patch);
    forgetAuthCache();
    await audit(db, user, "user.updated", target.email, { from: { role: target.role, disabled: target.disabled }, to: patch }, req);
    return json({ ok: true }, 200, cors);
  }
  if (req.method === "GET" && path === "/api/admin/audit") {
    return json({ rows: await db.select("audit_log", "select=created_at,actor_email,action,target,details,ip&order=created_at.desc&limit=200") }, 200, cors);
  }
  if (req.method === "GET" && path === "/api/admin/errors") {
    const [app, provider] = await Promise.all([
      db.select("error_events", "select=created_at,source,message&order=created_at.desc&limit=100"),
      db.select("usage_events", "status=eq.error&select=created_at,provider,model,error&order=created_at.desc&limit=100"),
    ]);
    return json({ app, provider }, 200, cors);
  }
  if (req.method === "GET" && path === "/api/admin/releases") {
    return json({ rows: await db.select("releases", "select=*&order=created_at.desc&limit=100") }, 200, cors);
  }
  const sm = path.match(/^\/api\/admin\/settings\/([a-z_]+)$/);
  if (req.method === "PUT" && sm) {
    const key = sm[1];
    if (key === "maintenance" ? !hasRole(user.role, "ADMIN") : !MASTER_SETTINGS.has(key) || user.role !== "MASTER_ADMIN") {
      return json({ error: "Only the Master Administrator can change this setting." }, 403, cors);
    }
    const value = await req.json().catch(() => null);
    if (value === null || typeof value !== "object") return json({ error: "Invalid value" }, 400, cors);
    await db.upsert("app_settings", { key, value, updated_by: user.id, updated_at: new Date().toISOString() }, "key");
    invalidateSetting(key);
    await audit(db, user, "setting.updated", key, { value }, req);
    return json({ ok: true }, 200, cors);
  }
  return json({ error: "Not found" }, 404, cors);
}
