import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encryptSecret, decryptSecret } from "../worker/src/crypto";
import { extractJSON } from "../worker/src/complete";
import { isProtected } from "../worker/src/agent";
import { runCommand } from "../worker/src/commands";
import { handleChat } from "../worker/src/chat";
import { handleKeys } from "../worker/src/keys";
import { DB } from "../worker/src/db";
import type { AuthUser } from "../worker/src/auth";

const env: any = { SUPABASE_URL: "https://db.test", SUPABASE_SERVICE_ROLE_KEY: "srk", KEY_ENCRYPTION_SECRET: "k".repeat(40), ALLOWED_ORIGINS: "https://app.test", MASTER_ADMIN_EMAIL: "jomarjohngandres@gmail.com" };
const ctx: any = { waitUntil: (p: Promise<any>) => { pending.push(p); } };
let pending: Promise<any>[] = [];
const user = (role: AuthUser["role"], id = "11111111-1111-1111-1111-111111111111"): AuthUser => ({ id, email: `${role.toLowerCase()}@x.test`, emailVerified: true, role, disabled: false });

type Handler = (url: URL, init: RequestInit) => Response | Promise<Response> | undefined;
let handlers: Handler[] = [];
const dbCalls: { method: string; url: string; body?: any }[] = [];
beforeEach(() => {
  handlers = []; dbCalls.length = 0; pending = [];
  vi.stubGlobal("fetch", async (input: any, init: RequestInit = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    if (url.host === "db.test") {
      dbCalls.push({ method: init.method ?? "GET", url: url.pathname + url.search, body: init.body ? JSON.parse(String(init.body)) : undefined });
      if (url.pathname.includes("/rpc/")) return Response.json([]);
      if ((init.method ?? "GET") === "GET") return Response.json([]);
      return new Response(null, { status: 201 });
    }
    for (const h of handlers) { const r = await h(url, init); if (r) return r; }
    return new Response("not mocked " + url, { status: 599 });
  });
});
afterEach(() => vi.unstubAllGlobals());

function sse(chunks: string[], delayMs = 0) {
  const enc = new TextEncoder();
  return new Response(new ReadableStream({ async start(c) { for (const t of chunks) { if (delayMs) await new Promise((r) => setTimeout(r, delayMs)); c.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`)); } c.enqueue(enc.encode("data: [DONE]\n\n")); c.close(); } }), { headers: { "content-type": "text/event-stream" } });
}
async function readEvents(res: Response) {
  const text = await res.text();
  await Promise.all(pending);
  return text.split("\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)));
}
const chatReq = (body: object) => new Request("https://api.test/api/chat", { method: "POST", body: JSON.stringify(body) });

describe("API key isolation (crypto)", () => {
  it("round-trips for the owner and fails for any other user", async () => {
    const a = await encryptSecret(env.KEY_ENCRYPTION_SECRET, "user-a", "sk-secret-123456");
    expect(await decryptSecret(env.KEY_ENCRYPTION_SECRET, "user-a", a.ciphertext, a.iv)).toBe("sk-secret-123456");
    await expect(decryptSecret(env.KEY_ENCRYPTION_SECRET, "user-b", a.ciphertext, a.iv)).rejects.toBeTruthy();
    expect(a.ciphertext).not.toContain("secret");
  });
  it("every key query is scoped to the caller and plaintext is never stored", async () => {
    const db = new DB(env);
    const u = user("USER");
    await handleKeys(new Request("https://api.test/api/keys", { method: "PUT", body: JSON.stringify({ provider: "groq", apiKey: "gsk_abcdefghijkl" }) }), env, db, u, "/api/keys", {});
    await handleKeys(new Request("https://api.test/api/keys"), env, db, u, "/api/keys", {});
    await handleKeys(new Request("https://api.test/api/keys/groq", { method: "DELETE" }), env, db, u, "/api/keys/groq", {});
    const keyCalls = dbCalls.filter((c) => c.url.includes("user_api_keys"));
    expect(keyCalls.length).toBe(3);
    expect(keyCalls[0].body.user_id).toBe(u.id);
    expect(JSON.stringify(keyCalls[0].body)).not.toContain("gsk_abcdefghijkl");
    for (const c of keyCalls.slice(1)) expect(c.url).toContain(`user_id=eq.${u.id}`);
  });
});

describe("streaming chat engine", () => {
  it("streams deltas with meta and done, and reports the model used", async () => {
    handlers.push((u) => (u.host === "text.pollinations.ai" ? sse(["Hello", " world"]) : undefined));
    const res = await handleChat(chatReq({ messages: [{ role: "user", content: "hi" }], mode: "fast" }), env, ctx, user("USER"), {});
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const ev = await readEvents(res);
    expect(ev[0]).toMatchObject({ type: "meta", provider: "pollinations", model: "openai-fast" });
    expect(ev.filter((e) => e.type === "delta").map((e) => e.text).join("")).toBe("Hello world");
    expect(ev.at(-1)).toMatchObject({ type: "done", completion_chars: 11 });
    expect(dbCalls.some((c) => c.url.startsWith("/rest/v1/usage_events") && c.method === "POST" && c.body.status === "ok")).toBe(true);
  });
  it("falls back to the next provider before the first token when one fails", async () => {
    env.GROQ_API_KEY = "platform";
    dbCalls.length = 0;
    // router setting returns groq first, pollinations fallback
    const realFetch = globalThis.fetch as any;
    vi.stubGlobal("fetch", async (input: any, init: RequestInit = {}) => {
      const url = new URL(typeof input === "string" ? input : input.url);
      if (url.host === "db.test" && url.search.includes("key=eq.router")) return Response.json([{ value: { modes: { fast: [{ provider: "groq", model: "m1" }], balanced: [{ provider: "groq", model: "m1" }], advanced: [{ provider: "groq", model: "m1" }] }, fallback: ["pollinations", "groq"], slow_ttft_ms: 4000 } }]);
      if (url.host === "api.groq.com") return new Response("overloaded", { status: 503 });
      if (url.host === "text.pollinations.ai") return sse(["ok"]);
      return realFetch(input, init);
    });
    const { invalidateSetting } = await import("../worker/src/db");
    invalidateSetting("router");
    const res = await handleChat(chatReq({ messages: [{ role: "user", content: "hi" }], mode: "balanced", requestId: "fb1" }), env, ctx, user("USER"), {});
    const ev = await readEvents(res);
    delete env.GROQ_API_KEY; invalidateSetting("router");
    expect(ev.find((e) => e.type === "fallback")).toMatchObject({ from: { provider: "groq" }, to: { provider: "pollinations" } });
    expect(ev.at(-1).type).toBe("done");
  });
  it("does not silently replace a pinned model", async () => {
    env.GROQ_API_KEY = "platform";
    handlers.push((u) => (u.host === "api.groq.com" ? new Response("down", { status: 500 }) : undefined));
    handlers.push((u) => (u.host === "text.pollinations.ai" ? sse(["should not be used"]) : undefined));
    const res = await handleChat(chatReq({ messages: [{ role: "user", content: "hi" }], pinned: { provider: "groq", model: "m1" }, allowFallback: false, requestId: "pin1" }), env, ctx, user("USER"), {});
    const ev = await readEvents(res);
    delete env.GROQ_API_KEY;
    expect(ev.some((e) => e.type === "delta")).toBe(false);
    expect(ev.at(-1).type).toBe("error");
  });
  it("rejects duplicate concurrent requests", async () => {
    handlers.push((u) => (u.host === "text.pollinations.ai" ? sse(["a", "b", "c"], 20) : undefined));
    const body = { messages: [{ role: "user", content: "hi" }], requestId: "dup-1" };
    const first = await handleChat(chatReq(body), env, ctx, user("USER"), {});
    const second = await handleChat(chatReq(body), env, ctx, user("USER"), {});
    expect(second.status).toBe(409);
    await readEvents(first);
  });
  it("validates input", async () => {
    expect((await handleChat(chatReq({ messages: [] }), env, ctx, user("USER"), {})).status).toBe(400);
  });
});

describe("command authorization", () => {
  it("denies privileged commands to normal users and admins, and audits the denial", async () => {
    const req = new Request("https://api.test/api/command", { method: "POST" });
    for (const [role, cmd] of [["USER", "/kensei deploy 1"], ["USER", "/kensei benchmark"], ["ADMIN", "/kensei rollback"], ["ADMIN", "/kensei ultimate-update"], ["ADMIN", "/kensei permissions grant a@b.c"]] as const) {
      const r = await runCommand(cmd, env, new DB(env), user(role), req, ctx);
      if (cmd.includes("permissions")) { expect(r.body.text).toMatch(/Only the Master Administrator/); continue; }
      expect(r.status).toBe(403);
    }
    expect(dbCalls.filter((c) => c.url.startsWith("/rest/v1/audit_log") && c.body?.action === "command.denied").length).toBeGreaterThanOrEqual(4);
  });
  it("lets users run safe commands", async () => {
    const r = await runCommand("/kensei fast-mode", env, new DB(env), user("USER"), new Request("https://x"), ctx);
    expect(r.body).toMatchObject({ ok: true, setMode: "fast" });
    const h = await runCommand("/kensei help", env, new DB(env), user("USER"), new Request("https://x"), ctx);
    expect(h.body.text).not.toMatch(/deploy/);
  });
  it("reports GitHub not configured instead of pretending", async () => {
    const r = await runCommand("/kensei inspect", env, new DB(env), user("MASTER_ADMIN"), new Request("https://x"), ctx);
    expect(r.body.ok).toBe(false);
    expect(r.body.text).toMatch(/GitHub is not configured/);
  });
});

describe("agent safety", () => {
  it("never edits CI, wrangler config or applied migrations", () => {
    expect(isProtected(".github/workflows/deploy.yml")).toBe(true);
    expect(isProtected("worker/wrangler.toml")).toBe(true);
    expect(isProtected("supabase/migrations/0001_kensei_core.sql")).toBe(true);
    expect(isProtected("src/App.tsx")).toBe(false);
  });
  it("extracts JSON from fenced model output", () => {
    expect(extractJSON('Sure!\n```json\n{"a": "x}y", "b": [1]}\n```')).toEqual({ a: "x}y", b: [1] });
  });
});
