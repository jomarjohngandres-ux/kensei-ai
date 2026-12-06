import type { Env } from "./env";
import { DB, getSetting } from "./db";
import { PROVIDERS, platformKey } from "./providers";
import { planRoute } from "../../shared/router";
import type { ChatMessage, Mode, RouterSettings } from "../../shared/types";
import { getHealth, noteResult } from "./health";
import { DEFAULT_ROUTER } from "./chat";

/** Non-streaming completion using platform providers (used by the admin agent). Reports the model used. */
export async function complete(env: Env, db: DB, messages: ChatMessage[], mode: Mode = "advanced", timeoutMs = 90_000): Promise<{ text: string; provider: string; model: string }> {
  const router = await getSetting<RouterSettings>(db, "router", DEFAULT_ROUTER);
  const available = new Set(Object.values(PROVIDERS).filter((p) => p.keyless || platformKey(env, p)).map((p) => p.id));
  const plan = planRoute({ mode, settings: router, available, health: await getHealth(db), allowFallback: true });
  const errors: string[] = [];
  for (const c of plan.order) {
    const p = PROVIDERS[c.provider];
    const key = platformKey(env, p);
    const t0 = Date.now();
    try {
      const r = await fetch(p.chatUrl, {
        method: "POST", signal: AbortSignal.timeout(timeoutMs),
        headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify({ model: c.model, messages, stream: false }),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j: any = await r.json();
      const text = j?.choices?.[0]?.message?.content ?? "";
      if (!text) throw new Error("empty response");
      noteResult(`${c.provider}:${c.model}`, true, Date.now() - t0);
      return { text, provider: c.provider, model: c.model };
    } catch (e: any) {
      noteResult(`${c.provider}:${c.model}`, false);
      errors.push(`${c.provider}:${c.model} ${e.message ?? e}`);
    }
  }
  throw new Error(`No provider completed the request: ${errors.join("; ")}`);
}

/** Pulls the first JSON object/array out of a model reply (handles ```json fences). */
export function extractJSON<T = any>(text: string): T {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const src = fenced ? fenced[1] : text;
  const start = src.search(/[\[{]/);
  if (start < 0) throw new Error("No JSON in model reply");
  const open = src[start], close = open === "{" ? "}" : "]";
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < src.length; i++) {
    const ch = src[i];
    if (inStr) { if (esc) esc = false; else if (ch === "\\") esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === open) depth++;
    else if (ch === close && --depth === 0) return JSON.parse(src.slice(start, i + 1));
  }
  throw new Error("Unterminated JSON in model reply");
}
