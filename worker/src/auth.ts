import type { Role } from "../../shared/types";
import type { Env } from "./env";
import { DB } from "./db";

export interface AuthUser { id: string; email: string; emailVerified: boolean; role: Role; disabled: boolean }

const cache = new Map<string, { at: number; user: AuthUser }>();

/**
 * Verifies the Supabase access token with Supabase Auth (signature + expiry + revocation),
 * then loads the role from the database. The role is never taken from the request.
 */
export async function authenticate(req: Request, env: Env, db: DB): Promise<AuthUser | null> {
  const h = req.headers.get("authorization") ?? "";
  const token = h.startsWith("Bearer ") ? h.slice(7) : "";
  if (!token || token.split(".").length !== 3) return null;
  const tag = await sha256(token);
  const hit = cache.get(tag);
  if (hit && Date.now() - hit.at < 30_000) return hit.user;

  const r = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: `Bearer ${token}` },
  });
  if (!r.ok) return null;
  const u = (await r.json()) as { id: string; email?: string; email_confirmed_at?: string | null };
  const rows = await db.select<{ role: Role; disabled: boolean }>("profiles", `id=eq.${u.id}&select=role,disabled`);
  const user: AuthUser = {
    id: u.id,
    email: (u.email ?? "").toLowerCase(),
    emailVerified: !!u.email_confirmed_at,
    role: rows[0]?.role ?? "USER",
    disabled: rows[0]?.disabled ?? false,
  };
  // Defense in depth: privileged roles require a verified email.
  if (!user.emailVerified && user.role !== "USER") user.role = "USER";
  if (cache.size > 5_000) cache.clear();
  cache.set(tag, { at: Date.now(), user });
  return user;
}
export function forgetAuthCache() { cache.clear(); }

export async function sha256(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function audit(db: DB, actor: AuthUser | null, action: string, target: string | null, details: object, req?: Request) {
  await db.insert("audit_log", {
    actor_id: actor?.id ?? null, actor_email: actor?.email ?? null, action, target,
    details, ip: req?.headers.get("cf-connecting-ip") ?? null,
  }).catch(() => {});
}
