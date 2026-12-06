import type { Env } from "./env";

export interface ProviderDef {
  id: string; name: string;
  chatUrl: string;            // OpenAI-compatible chat completions endpoint
  modelsUrl?: string;         // live model listing (no hardcoded capability claims)
  keyless?: boolean;
  envKey?: keyof Env;
}
/** All are OpenAI-compatible chat APIs. Model lists are fetched live from each provider. */
export const PROVIDERS: Record<string, ProviderDef> = {
  pollinations: { id: "pollinations", name: "Pollinations (free, keyless)", chatUrl: "https://text.pollinations.ai/openai", modelsUrl: "https://text.pollinations.ai/models", keyless: true },
  openai: { id: "openai", name: "OpenAI", chatUrl: "https://api.openai.com/v1/chat/completions", modelsUrl: "https://api.openai.com/v1/models", envKey: "OPENAI_API_KEY" },
  groq: { id: "groq", name: "Groq", chatUrl: "https://api.groq.com/openai/v1/chat/completions", modelsUrl: "https://api.groq.com/openai/v1/models", envKey: "GROQ_API_KEY" },
  openrouter: { id: "openrouter", name: "OpenRouter", chatUrl: "https://openrouter.ai/api/v1/chat/completions", modelsUrl: "https://openrouter.ai/api/v1/models", envKey: "OPENROUTER_API_KEY" },
  gemini: { id: "gemini", name: "Google Gemini", chatUrl: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", modelsUrl: "https://generativelanguage.googleapis.com/v1beta/openai/models", envKey: "GEMINI_API_KEY" },
  deepseek: { id: "deepseek", name: "DeepSeek", chatUrl: "https://api.deepseek.com/chat/completions", modelsUrl: "https://api.deepseek.com/models", envKey: "DEEPSEEK_API_KEY" },
  mistral: { id: "mistral", name: "Mistral", chatUrl: "https://api.mistral.ai/v1/chat/completions", modelsUrl: "https://api.mistral.ai/v1/models", envKey: "MISTRAL_API_KEY" },
  together: { id: "together", name: "Together AI", chatUrl: "https://api.together.xyz/v1/chat/completions", modelsUrl: "https://api.together.xyz/v1/models", envKey: "TOGETHER_API_KEY" },
};

export function platformKey(env: Env, p: ProviderDef): string | undefined {
  return p.envKey ? (env[p.envKey] as string | undefined) || undefined : undefined;
}

/** Live model list from the provider. Returns ids only; we don't claim capabilities we can't verify. */
export async function listModels(p: ProviderDef, apiKey?: string): Promise<string[]> {
  if (!p.modelsUrl) return [];
  const r = await fetch(p.modelsUrl, { headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {}, signal: AbortSignal.timeout(8_000) });
  if (!r.ok) throw new Error(`${p.id} models: HTTP ${r.status}`);
  const j: any = await r.json();
  const arr: any[] = Array.isArray(j) ? j : j.data ?? j.models ?? [];
  return arr.map((m) => String(m.id ?? m.name ?? "")).filter(Boolean).map((s) => s.replace(/^models\//, ""));
}
