import type { Env } from "./env";
import type { DB } from "./db";
import type { AuthUser } from "./auth";
import { audit } from "./auth";
import { encryptSecret, decryptSecret } from "./crypto";
import { PROVIDERS, listModels, platformKey } from "./providers";
import { json } from "./http";

/** Every query is scoped by the authenticated user's id. Plaintext keys are never returned. */
export async function handleKeys(req: Request, env: Env, db: DB, user: AuthUser, path: string, cors: HeadersInit): Promise<Response> {
  if (req.method === "GET" && path === "/api/keys") {
    const rows = await db.select("user_api_keys", `user_id=eq.${user.id}&select=provider,label,last4,default_model,updated_at&order=provider`);
    return json({ keys: rows }, 200, cors);
  }
  if (req.method === "PUT" && path === "/api/keys") {
    const b: any = await req.json().catch(() => ({}));
    const provider = String(b.provider ?? "");
    const apiKey = String(b.apiKey ?? "").trim();
    if (!PROVIDERS[provider] || PROVIDERS[provider].keyless) return json({ error: "Unknown provider" }, 400, cors);
    if (apiKey.length < 8 || apiKey.length > 512 || /\s/.test(apiKey)) return json({ error: "That does not look like a valid API key" }, 400, cors);
    const { ciphertext, iv } = await encryptSecret(env.KEY_ENCRYPTION_SECRET, user.id, apiKey);
    await db.upsert("user_api_keys", {
      user_id: user.id, provider, label: String(b.label ?? "").slice(0, 60) || null, ciphertext, iv,
      last4: apiKey.slice(-4), default_model: b.default_model ? String(b.default_model).slice(0, 120) : null,
      updated_at: new Date().toISOString(),
    }, "user_id,provider");
    await audit(db, user, "user_key.saved", provider, {}, req);
    return json({ ok: true }, 200, cors);
  }
  const del = path.match(/^\/api\/keys\/([a-z0-9_-]+)$/);
  if (req.method === "DELETE" && del) {
    await db.remove("user_api_keys", `user_id=eq.${user.id}&provider=eq.${del[1]}`);
    await audit(db, user, "user_key.deleted", del[1], {}, req);
    return json({ ok: true }, 200, cors);
  }
  if (req.method === "POST" && path === "/api/keys/test") {
    const b: any = await req.json().catch(() => ({}));
    const p = PROVIDERS[String(b.provider ?? "")];
    if (!p) return json({ error: "Unknown provider" }, 400, cors);
    let key: string | undefined = b.apiKey ? String(b.apiKey) : undefined;
    if (!key && !p.keyless) {
      const rows = await db.select<any>("user_api_keys", `user_id=eq.${user.id}&provider=eq.${p.id}&select=ciphertext,iv`);
      if (!rows[0]) return json({ error: "No saved key for this provider" }, 404, cors);
      key = await decryptSecret(env.KEY_ENCRYPTION_SECRET, user.id, rows[0].ciphertext, rows[0].iv);
    }
    const t0 = Date.now();
    try {
      const models = await listModels(p, key);
      return json({ ok: true, latency_ms: Date.now() - t0, model_count: models.length, models: models.slice(0, 200) }, 200, cors);
    } catch (e: any) {
      return json({ ok: false, latency_ms: Date.now() - t0, error: String(e.message ?? e) }, 200, cors);
    }
  }
  return json({ error: "Not found" }, 404, cors);
}

const modelCache = new Map<string, { at: number; models: string[] | null; error?: string }>();
/** Lists providers usable by this user and their live model lists (platform lists cached 10 min). */
export async function handleModels(env: Env, db: DB, user: AuthUser, cors: HeadersInit): Promise<Response> {
  const own = await db.select<any>("user_api_keys", `user_id=eq.${user.id}&select=provider,ciphertext,iv`).catch(() => []);
  const out = await Promise.all(Object.values(PROVIDERS).map(async (p) => {
    const mine = own.find((k: any) => k.provider === p.id);
    const pk = platformKey(env, p);
    const available = !!(p.keyless || pk || mine);
    if (!available) return { id: p.id, name: p.name, available, key_source: null, models: [] };
    const cacheKey = mine ? `${user.id}:${p.id}` : p.id;
    let hit = modelCache.get(cacheKey);
    if (!hit || Date.now() - hit.at > 600_000) {
      try {
        const key = mine ? await decryptSecret(env.KEY_ENCRYPTION_SECRET, user.id, mine.ciphertext, mine.iv) : pk;
        hit = { at: Date.now(), models: await listModels(p, key) };
      } catch (e: any) { hit = { at: Date.now(), models: null, error: String(e.message ?? e) }; }
      modelCache.set(cacheKey, hit);
    }
    return { id: p.id, name: p.name, available, key_source: mine ? "user" : "platform", models: hit.models ?? [], error: hit.error };
  }));
  return json({ providers: out }, 200, cors);
}
