import { trimContext } from "../../shared/context";
import { SSEParser, deltaText } from "../../shared/sse";
import { keyOf, planRoute } from "../../shared/router";
import type { Candidate, ChatMessage, Mode, RouterSettings, StreamEvent } from "../../shared/types";
import { hasRole } from "../../shared/permissions";
import type { Env } from "./env";
import { DB, getSetting } from "./db";
import type { AuthUser } from "./auth";
import { PROVIDERS, platformKey } from "./providers";
import { getHealth, noteResult } from "./health";
import { allow, claim, release } from "./ratelimit";
import { decryptSecret } from "./crypto";
import { json } from "./http";

export const DEFAULT_ROUTER: RouterSettings = {
  modes: { fast: [{ provider: "pollinations", model: "openai-fast" }], balanced: [{ provider: "pollinations", model: "openai-fast" }], advanced: [{ provider: "pollinations", model: "openai-fast" }] },
  fallback: ["pollinations"], slow_ttft_ms: 4000,
};
const FIRST_TOKEN_TIMEOUT: Record<Mode, number> = { fast: 10_000, balanced: 20_000, advanced: 45_000 };
const SYSTEM_PROMPT = "You are KENSEI AI, a fast, accurate assistant created by Jomar Andres. Answer directly and clearly. Use Markdown when it helps.";
const dailyCache = new Map<string, { at: number; n: number }>();

interface ChatBody { messages: ChatMessage[]; mode?: Mode; pinned?: Candidate; allowFallback?: boolean; requestId?: string }

export async function handleChat(req: Request, env: Env, ctx: ExecutionContext, user: AuthUser, cors: HeadersInit): Promise<Response> {
  const db = new DB(env);
  let body: ChatBody;
  try { body = await req.json(); } catch { return json({ error: "Invalid JSON" }, 400, cors); }
  const mode: Mode = body.mode === "fast" || body.mode === "advanced" ? body.mode : "balanced";
  if (!Array.isArray(body.messages) || body.messages.length === 0) return json({ error: "messages required" }, 400, cors);

  const [maintenance, limits, router, userKeys, health] = await Promise.all([
    getSetting(db, "maintenance", { enabled: false, message: "" }),
    getSetting(db, "limits", { requests_per_minute: 20, platform_requests_per_day: 200 }),
    getSetting<RouterSettings>(db, "router", DEFAULT_ROUTER),
    db.select<{ provider: string; ciphertext: string; iv: string }>("user_api_keys", `user_id=eq.${user.id}&select=provider,ciphertext,iv`).catch(() => []),
    getHealth(db),
  ]);
  if (maintenance.enabled && !hasRole(user.role, "ADMIN")) return json({ error: maintenance.message || "KENSEI AI is under maintenance." }, 503, cors);
  if (!hasRole(user.role, "ADMIN") && !allow(`chat:${user.id}`, limits.requests_per_minute)) return json({ error: "Rate limit reached. Please wait a minute." }, 429, cors);

  const userKeyProviders = new Set(userKeys.map((k) => k.provider));
  const available = new Set(Object.values(PROVIDERS).filter((p) => p.keyless || platformKey(env, p) || userKeyProviders.has(p.id)).map((p) => p.id));
  if (body.pinned && !available.has(body.pinned.provider)) return json({ error: `Provider ${body.pinned.provider} has no API key configured.` }, 400, cors);

  const plan = planRoute({ mode, settings: router, available, health, pinned: body.pinned, allowFallback: !!body.allowFallback });
  if (plan.order.length === 0) return json({ error: "No AI provider is available. Add an API key in Settings." }, 503, cors);

  // Daily platform quota (only applies when the platform pays or provides the keyless default).
  const willUsePlatform = !userKeyProviders.has(plan.order[0].provider);
  if (willUsePlatform && !hasRole(user.role, "ADMIN")) {
    const c = dailyCache.get(user.id);
    let n = c && Date.now() - c.at < 30_000 ? c.n : await db.count("usage_events", `user_id=eq.${user.id}&key_source=eq.platform&created_at=gt.${new Date(Date.now() - 86_400_000).toISOString()}`);
    if (n >= limits.platform_requests_per_day) return json({ error: "Daily free limit reached. Add your own API key in Settings to continue." }, 429, cors);
    dailyCache.set(user.id, { at: Date.now(), n: n + 1 });
  }

  const requestId = (body.requestId || crypto.randomUUID()).slice(0, 64);
  if (!claim(`${user.id}:${requestId}`)) return json({ error: "Duplicate request" }, 409, cors);

  const { messages, dropped } = trimContext([{ role: "system", content: SYSTEM_PROMPT }, ...body.messages.filter((m) => m.role !== "system")], mode);
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const enc = new TextEncoder();
  let clientGone = false;
  const send = async (e: StreamEvent) => {
    if (clientGone) return;
    try { await writer.write(enc.encode(`data: ${JSON.stringify(e)}\n\n`)); } catch { clientGone = true; }
  };

  const run = async () => {
    const started = Date.now();
    try {
      for (let i = 0; i < plan.order.length; i++) {
        const cand = plan.order[i];
        const prov = PROVIDERS[cand.provider];
        if (!prov) continue;
        const own = userKeys.find((k) => k.provider === cand.provider);
        const apiKey = own ? await decryptSecret(env.KEY_ENCRYPTION_SECRET, user.id, own.ciphertext, own.iv) : platformKey(env, prov);
        const keySource = own ? "user" : "platform";
        const upstreamAbort = new AbortController();
        const onClientAbort = () => upstreamAbort.abort();
        req.signal?.addEventListener?.("abort", onClientAbort);
        const firstTimer = setTimeout(() => upstreamAbort.abort(), FIRST_TOKEN_TIMEOUT[mode]);
        const t0 = Date.now();
        let ttft = -1, chars = 0, status = "ok", errMsg: string | undefined;
        try {
          const r = await fetch(prov.chatUrl, {
            method: "POST", signal: upstreamAbort.signal,
            headers: { "content-type": "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
            body: JSON.stringify({ model: cand.model, messages, stream: true }),
          });
          if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}: ${(await r.text().catch(() => "")).slice(0, 200)}`);
          await send({ type: "meta", provider: cand.provider, model: cand.model, key_source: keySource, reason: i === 0 ? plan.reason : "fallback", dropped_messages: dropped, recommendation: plan.recommendation });
          const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
          const parser = new SSEParser();
          let finished = false;
          while (!finished) {
            const { value, done } = await reader.read();
            if (done) break;
            for (const p of parser.push(value)) {
              const t = deltaText(p);
              if (t === null) { finished = true; reader.cancel().catch(() => {}); break; }
              if (!t) continue;
              if (ttft < 0) { ttft = Date.now() - t0; clearTimeout(firstTimer); }
              chars += t.length;
              await send({ type: "delta", text: t });
            }
            if (clientGone) { upstreamAbort.abort(); status = "cancelled"; break; }
          }
          if (ttft < 0 && status === "ok") throw new Error("Provider returned an empty response");
        } catch (e: any) {
          status = clientGone || req.signal?.aborted ? "cancelled" : "error";
          errMsg = upstreamAbort.signal.aborted && status === "error" ? `No response within ${FIRST_TOKEN_TIMEOUT[mode] / 1000}s` : String(e?.message ?? e).slice(0, 300);
        } finally {
          clearTimeout(firstTimer);
          req.signal?.removeEventListener?.("abort", onClientAbort);
        }
        const latency = Date.now() - t0;
        if (status !== "cancelled") noteResult(keyOf(cand), status === "ok", ttft >= 0 ? ttft : undefined);
        ctx.waitUntil(db.insert("usage_events", {
          user_id: user.id, provider: cand.provider, model: cand.model, mode, key_source: keySource,
          ttft_ms: ttft >= 0 ? ttft : null, latency_ms: latency,
          prompt_chars: messages.reduce((n, m) => n + m.content.length, 0), completion_chars: chars, status, error: errMsg ?? null,
        }).catch(() => {}));
        if (status === "ok") { await send({ type: "done", ttft_ms: ttft, latency_ms: Date.now() - started, completion_chars: chars }); return; }
        if (status === "cancelled") return;
        // Only fail over if nothing was streamed yet; otherwise the answer would be spliced from two models.
        const next = plan.order[i + 1];
        if (chars > 0 || !next) { await send({ type: "error", error: errMsg ?? "Provider error" }); return; }
        await send({ type: "fallback", from: cand, to: next, error: errMsg ?? "error" });
      }
      await send({ type: "error", error: "All providers failed" });
    } finally {
      release(`${user.id}:${requestId}`);
      try { await writer.close(); } catch {}
    }
  };
  ctx.waitUntil(run());
  return new Response(readable, {
    headers: { ...cors, "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" },
  });
}
