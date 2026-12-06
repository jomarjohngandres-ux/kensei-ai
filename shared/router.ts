import type { Candidate, Mode, RouterSettings } from "./types";

export interface HealthStat { ewmaTtft?: number; samples: number; consecutiveFailures: number; lastFailureAt?: number }
export interface RouteInput {
  mode: Mode;
  settings: RouterSettings;
  /** Providers usable right now: keyless, platform key configured, or the user's own key. */
  available: Set<string>;
  health: Map<string, HealthStat>;
  /** Explicit user choice. Never replaced silently. */
  pinned?: Candidate;
  allowFallback: boolean;
  now?: number;
}
export interface RoutePlan { order: Candidate[]; reason: string; recommendation?: string }

export const CIRCUIT_FAILURES = 3;
export const CIRCUIT_COOLDOWN_MS = 60_000;
export const keyOf = (c: Candidate) => `${c.provider}:${c.model}`;

export function circuitOpen(h: HealthStat | undefined, now: number): boolean {
  return !!h && h.consecutiveFailures >= CIRCUIT_FAILURES && !!h.lastFailureAt && now - h.lastFailureAt < CIRCUIT_COOLDOWN_MS;
}

export function planRoute(input: RouteInput): RoutePlan {
  const now = input.now ?? Date.now();
  const { settings, health, available } = input;
  const ttft = (c: Candidate) => health.get(keyOf(c))?.ewmaTtft;
  const pool = dedupe([...(settings.modes[input.mode] ?? []), ...allFallbacks(settings, input.mode)])
    .filter((c) => available.has(c.provider));
  const healthy = pool.filter((c) => !circuitOpen(health.get(keyOf(c)), now));

  let order: Candidate[];
  let reason: string;
  if (input.pinned) {
    order = [input.pinned];
    reason = "user-selected model";
    if (input.allowFallback) order.push(...healthy.filter((c) => keyOf(c) !== keyOf(input.pinned!)));
  } else if (input.mode === "fast") {
    order = [...healthy].sort((a, b) => (ttft(a) ?? 2_500) - (ttft(b) ?? 2_500));
    reason = "fast mode: lowest measured first-token latency";
  } else if (input.mode === "balanced") {
    order = [...healthy].sort((a, b) => Number((ttft(a) ?? 0) > settings.slow_ttft_ms) - Number((ttft(b) ?? 0) > settings.slow_ttft_ms));
    reason = "balanced mode: configured order, slow providers demoted";
  } else {
    order = healthy;
    reason = "advanced mode: most capable configured model first";
  }
  if (order.length === 0 && pool.length > 0) {
    order = pool; // every circuit is open: still try rather than fail closed
    reason += " (all providers recently failing; retrying)";
  }

  let recommendation: string | undefined;
  const first = order[0];
  const t = first && ttft(first);
  if (first && t && t > settings.slow_ttft_ms) {
    const faster = healthy.find((c) => (ttft(c) ?? Infinity) < t * 0.6);
    if (faster) recommendation = `${keyOf(first)} is slow (~${Math.round(t)} ms to first token). ${keyOf(faster)} is responding faster (~${Math.round(ttft(faster)!)} ms).`;
  }
  return { order, reason, recommendation };
}

/** Default model for a fallback provider that is not used in any mode (keyless free tier). */
export const FALLBACK_DEFAULT_MODEL: Record<string, string> = { pollinations: "openai-fast" };

/** Fallback entries may be "provider" or "provider:model". */
function allFallbacks(s: RouterSettings, mode: Mode): Candidate[] {
  const others = (Object.keys(s.modes) as Mode[]).filter((m) => m !== mode).flatMap((m) => s.modes[m]);
  const out: Candidate[] = [];
  for (const entry of s.fallback ?? []) {
    const i = entry.indexOf(":");
    if (i > 0) { out.push({ provider: entry.slice(0, i), model: entry.slice(i + 1) }); continue; }
    const fromModes = others.filter((c) => c.provider === entry);
    if (fromModes.length) out.push(...fromModes);
    else if (FALLBACK_DEFAULT_MODEL[entry]) out.push({ provider: entry, model: FALLBACK_DEFAULT_MODEL[entry] });
  }
  return out;
}
function dedupe(list: Candidate[]): Candidate[] {
  const seen = new Set<string>();
  return list.filter((c) => (seen.has(keyOf(c)) ? false : (seen.add(keyOf(c)), true)));
}

/** Exponentially weighted moving average update after a request. */
export function recordHealth(h: HealthStat | undefined, ok: boolean, ttftMs?: number, now = Date.now()): HealthStat {
  const cur: HealthStat = h ? { ...h } : { samples: 0, consecutiveFailures: 0 };
  if (ok) {
    cur.consecutiveFailures = 0;
    if (typeof ttftMs === "number") {
      cur.ewmaTtft = cur.ewmaTtft === undefined ? ttftMs : cur.ewmaTtft * 0.7 + ttftMs * 0.3;
      cur.samples++;
    }
  } else {
    cur.consecutiveFailures++;
    cur.lastFailureAt = now;
  }
  return cur;
}
