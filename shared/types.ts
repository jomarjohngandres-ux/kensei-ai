export type Role = "USER" | "ADMIN" | "MASTER_ADMIN";
export type Mode = "fast" | "balanced" | "advanced";
export interface ChatMessage { role: "system" | "user" | "assistant"; content: string }
export interface Candidate { provider: string; model: string }
export interface RouterSettings {
  modes: Record<Mode, Candidate[]>;
  fallback: string[];
  slow_ttft_ms: number;
}
/** Events the worker streams to the browser (one JSON object per SSE `data:` line). */
export type StreamEvent =
  | { type: "meta"; provider: string; model: string; key_source: "platform" | "user"; reason: string; dropped_messages: number; recommendation?: string }
  | { type: "delta"; text: string }
  | { type: "fallback"; from: Candidate; to: Candidate; error: string }
  | { type: "done"; ttft_ms: number; latency_ms: number; completion_chars: number }
  | { type: "error"; error: string; status?: number };
