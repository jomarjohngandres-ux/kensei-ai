import { SSEParser } from "../../shared/sse";
import type { Candidate, ChatMessage, Mode, StreamEvent } from "../../shared/types";
import { trimContext } from "../../shared/context";
import { API_BASE } from "./config";
import { supabase } from "./supabase";

async function token(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new Error("Not signed in");
  return data.session.access_token;
}

export async function api<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(API_BASE + path, {
    ...init,
    headers: { authorization: `Bearer ${await token()}`, ...(init.body ? { "content-type": "application/json" } : {}), ...(init.headers ?? {}) },
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error ?? j.text ?? `HTTP ${r.status}`), { status: r.status, body: j });
  return j as T;
}

export interface StreamOptions { messages: ChatMessage[]; mode: Mode; pinned?: Candidate; allowFallback: boolean; signal: AbortSignal; onEvent: (e: StreamEvent) => void }

/**
 * Streams a chat completion. Trims context client-side first (smaller upload, faster TTFT),
 * retries once on a network failure before any token arrives, and supports cancellation.
 */
export async function streamChat(o: StreamOptions): Promise<void> {
  const { messages } = trimContext(o.messages, o.mode);
  const requestId = crypto.randomUUID();
  const body = JSON.stringify({ messages, mode: o.mode, pinned: o.pinned, allowFallback: o.allowFallback, requestId });
  let attempt = 0;
  let gotData = false;
  for (;;) {
    try {
      const r = await fetch(`${API_BASE}/api/chat`, {
        method: "POST", signal: o.signal, body,
        headers: { authorization: `Bearer ${await token()}`, "content-type": "application/json" },
      });
      if (!r.ok || !r.body) {
        const j = await r.json().catch(() => ({}));
        o.onEvent({ type: "error", error: j.error ?? `HTTP ${r.status}`, status: r.status });
        return;
      }
      const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
      const parser = new SSEParser();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        for (const p of parser.push(value)) {
          try { gotData = true; o.onEvent(JSON.parse(p)); } catch { /* ignore malformed */ }
        }
      }
      return;
    } catch (e: any) {
      if (o.signal.aborted) return;
      if (!gotData && attempt++ < 1 && navigator.onLine !== false) { await new Promise((r) => setTimeout(r, 600)); continue; }
      o.onEvent({ type: "error", error: navigator.onLine === false ? "You are offline." : `Network error: ${e?.message ?? e}` });
      return;
    }
  }
}

export interface CommandReply { ok: boolean; text: string; setMode?: Mode; data?: any }
export const runCommand = (input: string): Promise<CommandReply> => api<CommandReply>("/api/command", { method: "POST", body: JSON.stringify({ input }) })
  .catch((e: any): CommandReply => ({ ok: false, text: String(e.body?.text ?? e.message) }));
