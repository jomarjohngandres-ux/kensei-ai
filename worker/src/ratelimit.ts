/** Best-effort per-isolate sliding window. Daily quotas are enforced from the database. */
const windows = new Map<string, number[]>();
export function allow(key: string, perMinute: number, now = Date.now()): boolean {
  const arr = (windows.get(key) ?? []).filter((t) => now - t < 60_000);
  if (arr.length >= perMinute) { windows.set(key, arr); return false; }
  arr.push(now);
  windows.set(key, arr);
  if (windows.size > 10_000) windows.clear();
  return true;
}
const inflight = new Set<string>();
/** Prevents the same request id being processed twice concurrently (double-click, retry storms). */
export function claim(id: string): boolean { if (inflight.has(id)) return false; inflight.add(id); return true; }
export function release(id: string) { inflight.delete(id); }
