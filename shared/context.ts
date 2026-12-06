import type { ChatMessage, Mode } from "./types";

/** Character budgets per mode. Smaller context = less upload + faster first token. */
export const CONTEXT_BUDGET: Record<Mode, number> = { fast: 6_000, balanced: 16_000, advanced: 48_000 };
export const MAX_MESSAGE_CHARS = 32_000;

/**
 * Keeps the system prompt and the most recent turns that fit the mode's budget.
 * Always keeps the latest user message (truncated if it alone exceeds the budget).
 * Drops empty messages. Returns how many history messages were removed.
 */
export function trimContext(messages: ChatMessage[], mode: Mode): { messages: ChatMessage[]; dropped: number } {
  const budget = CONTEXT_BUDGET[mode];
  const clean = messages
    .filter((m) => m && typeof m.content === "string" && m.content.trim() !== "")
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_MESSAGE_CHARS) }));
  const system = clean.filter((m) => m.role === "system").slice(0, 1);
  const rest = clean.filter((m) => m.role !== "system");
  let used = system.reduce((n, m) => n + m.content.length, 0);
  const kept: ChatMessage[] = [];
  for (let i = rest.length - 1; i >= 0; i--) {
    const m = rest[i];
    if (kept.length === 0) {
      const room = Math.max(1_000, budget - used);
      const content = m.content.length > room ? m.content.slice(m.content.length - room) : m.content;
      kept.unshift({ ...m, content });
      used += content.length;
      continue;
    }
    if (used + m.content.length > budget) break;
    kept.unshift(m);
    used += m.content.length;
  }
  // Never start history with an orphan assistant reply.
  while (kept.length > 1 && kept[0].role === "assistant") kept.shift();
  return { messages: [...system, ...kept], dropped: rest.length - kept.length };
}
