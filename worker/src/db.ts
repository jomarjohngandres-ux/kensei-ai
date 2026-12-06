import type { Env } from "./env";

/** Minimal PostgREST client using the service role. Never exposed to the browser. */
export class DB {
  constructor(private env: Env) {}
  private headers(extra: Record<string, string> = {}) {
    return {
      apikey: this.env.SUPABASE_SERVICE_ROLE_KEY,
      authorization: `Bearer ${this.env.SUPABASE_SERVICE_ROLE_KEY}`,
      "content-type": "application/json",
      ...extra,
    };
  }
  async select<T = any>(table: string, query: string): Promise<T[]> {
    const r = await fetch(`${this.env.SUPABASE_URL}/rest/v1/${table}?${query}`, { headers: this.headers() });
    if (!r.ok) throw new Error(`db select ${table}: ${r.status} ${await r.text()}`);
    return r.json();
  }
  async insert(table: string, row: object | object[], returning = false): Promise<any> {
    const r = await fetch(`${this.env.SUPABASE_URL}/rest/v1/${table}`, {
      method: "POST",
      headers: this.headers({ prefer: returning ? "return=representation" : "return=minimal" }),
      body: JSON.stringify(row),
    });
    if (!r.ok) throw new Error(`db insert ${table}: ${r.status} ${await r.text()}`);
    return returning ? r.json() : null;
  }
  async upsert(table: string, row: object, onConflict: string): Promise<void> {
    const r = await fetch(`${this.env.SUPABASE_URL}/rest/v1/${table}?on_conflict=${onConflict}`, {
      method: "POST",
      headers: this.headers({ prefer: "resolution=merge-duplicates,return=minimal" }),
      body: JSON.stringify(row),
    });
    if (!r.ok) throw new Error(`db upsert ${table}: ${r.status} ${await r.text()}`);
  }
  async update(table: string, query: string, patch: object): Promise<void> {
    const r = await fetch(`${this.env.SUPABASE_URL}/rest/v1/${table}?${query}`, {
      method: "PATCH", headers: this.headers({ prefer: "return=minimal" }), body: JSON.stringify(patch),
    });
    if (!r.ok) throw new Error(`db update ${table}: ${r.status} ${await r.text()}`);
  }
  async remove(table: string, query: string): Promise<void> {
    const r = await fetch(`${this.env.SUPABASE_URL}/rest/v1/${table}?${query}`, { method: "DELETE", headers: this.headers() });
    if (!r.ok) throw new Error(`db delete ${table}: ${r.status} ${await r.text()}`);
  }
  async rpc<T = any>(fn: string, args: object = {}): Promise<T> {
    const r = await fetch(`${this.env.SUPABASE_URL}/rest/v1/rpc/${fn}`, {
      method: "POST", headers: this.headers(), body: JSON.stringify(args),
    });
    if (!r.ok) throw new Error(`db rpc ${fn}: ${r.status} ${await r.text()}`);
    return r.json();
  }
  async count(table: string, query: string): Promise<number> {
    const r = await fetch(`${this.env.SUPABASE_URL}/rest/v1/${table}?${query}&select=id`, {
      method: "HEAD", headers: this.headers({ prefer: "count=exact", range: "0-0" }),
    });
    const cr = r.headers.get("content-range") ?? "*/0";
    return Number(cr.split("/")[1] ?? 0);
  }
}

/** Settings are read on most requests; cache per isolate for 30s. */
const settingsCache = new Map<string, { at: number; value: any }>();
export async function getSetting<T = any>(db: DB, key: string, fallback: T): Promise<T> {
  const hit = settingsCache.get(key);
  if (hit && Date.now() - hit.at < 30_000) return hit.value;
  try {
    const rows = await db.select<{ value: T }>("app_settings", `key=eq.${encodeURIComponent(key)}&select=value`);
    const value = rows[0]?.value ?? fallback;
    settingsCache.set(key, { at: Date.now(), value });
    return value;
  } catch {
    return hit?.value ?? fallback;
  }
}
export function invalidateSetting(key: string) { settingsCache.delete(key); }
