import type { Env } from "./env";
import { DB } from "./db";
import { authenticate, audit } from "./auth";
import { corsHeaders, json } from "./http";
import { handleChat } from "./chat";
import { handleKeys, handleModels } from "./keys";
import { handleAdmin } from "./admin";
import { runCommand } from "./commands";
import { notify } from "./notify";
import { allow } from "./ratelimit";

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const cors = corsHeaders(req, env.ALLOWED_ORIGINS ?? "");
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const db = new DB(env);
    const started = Date.now();
    try {
      if (path === "/api/health") return json({ ok: true, time: new Date().toISOString() }, 200, cors);
      if (path === "/api/hooks/deploy" && req.method === "POST") return deployHook(req, env, db, ctx);

      const ip = req.headers.get("cf-connecting-ip") ?? "unknown";
      if (!allow(`ip:${ip}`, 120)) return json({ error: "Too many requests" }, 429, cors);

      const user = await authenticate(req, env, db);
      if (!user) return json({ error: "Sign in required" }, 401, cors);
      if (user.disabled) return json({ error: "This account is disabled." }, 403, cors);
      if (!user.emailVerified) return json({ error: "Verify your email address to continue." }, 403, cors);

      let res: Response;
      if (path === "/api/me") res = json({ id: user.id, email: user.email, role: user.role }, 200, cors);
      else if (path === "/api/chat" && req.method === "POST") return handleChat(req, env, ctx, user, cors);
      else if (path === "/api/models") res = await handleModels(env, db, user, cors);
      else if (path === "/api/usage/me") res = json({ rows: await db.rpc("kensei_user_usage", { p_user: user.id, days: 30 }) }, 200, cors);
      else if (path.startsWith("/api/keys")) res = await handleKeys(req, env, db, user, path, cors);
      else if (path.startsWith("/api/admin/")) res = await handleAdmin(req, env, db, user, path, cors);
      else if (path === "/api/command" && req.method === "POST") {
        const b: any = await req.json().catch(() => ({}));
        const r = await runCommand(String(b.input ?? ""), env, db, user, req, ctx);
        res = json(r.body, r.status, cors);
      } else res = json({ error: "Not found" }, 404, cors);
      res.headers.set("server-timing", `app;dur=${Date.now() - started}`);
      return res;
    } catch (e: any) {
      const msg = String(e?.message ?? e).slice(0, 1000);
      ctx.waitUntil(db.insert("error_events", { source: `worker:${path}`, message: msg }).catch(() => {}));
      ctx.waitUntil(notify(env, db, "critical_error", `Worker error on ${path}`, msg));
      return json({ error: "Internal error" }, 500, cors);
    }
  },
};

/** Called by GitHub Actions after deploy + live verification. HMAC-signed with DEPLOY_HOOK_SECRET. */
async function deployHook(req: Request, env: Env, db: DB, ctx: ExecutionContext): Promise<Response> {
  if (!env.DEPLOY_HOOK_SECRET) return json({ error: "disabled" }, 404);
  const raw = await req.text();
  const sig = req.headers.get("x-kensei-signature") ?? "";
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.DEPLOY_HOOK_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const hex = sig.replace(/^sha256=/, "");
  const bytes = new Uint8Array((hex.match(/.{2}/g) ?? []).map((h) => parseInt(h, 16)));
  if (!bytes.length || !(await crypto.subtle.verify("HMAC", key, bytes, new TextEncoder().encode(raw)))) return json({ error: "bad signature" }, 401);
  const b = JSON.parse(raw) as { status: "success" | "failure"; version: string; sha: string; run_url?: string; target?: string };
  const ok = b.status === "success";
  if (ok) {
    await db.upsert("app_settings", { key: "version", value: { current: b.version, sha: b.sha, deployed_at: new Date().toISOString() }, updated_at: new Date().toISOString() }, "key");
    await db.update("releases", `commit_sha=eq.${b.sha}`, { status: "deployed", deployed_at: new Date().toISOString() }).catch(() => {});
  } else {
    await db.update("releases", `commit_sha=eq.${b.sha}`, { status: "failed" }).catch(() => {});
    await db.insert("error_events", { source: "deploy", message: `Deploy failed for v${b.version} (${b.sha.slice(0, 7)})`, details: b });
  }
  await audit(db, null, ok ? "deploy.success" : "deploy.failed", b.version, b, req);
  ctx.waitUntil(notify(env, db, ok ? "deploy_success" : "deploy_failed", ok ? `Deployed v${b.version}` : `Deploy FAILED v${b.version}`, `${b.target ?? "app"} ${b.status} at ${b.sha}\n${b.run_url ?? ""}`));
  return json({ ok: true });
}
