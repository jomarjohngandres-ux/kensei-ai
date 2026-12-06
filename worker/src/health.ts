import { recordHealth, type HealthStat } from "../../shared/router";
import type { DB } from "./db";

/** Per-isolate live health, seeded from the last 15 minutes of real usage in Postgres. */
const live = new Map<string, HealthStat>();
let seededAt = 0;

export async function getHealth(db: DB): Promise<Map<string, HealthStat>> {
  if (Date.now() - seededAt > 60_000) {
    seededAt = Date.now();
    try {
      const rows = await db.rpc<any[]>("kensei_model_stats", { window_minutes: 15 });
      for (const r of rows) {
        const k = `${r.provider}:${r.model}`;
        const cur = live.get(k);
        if (!cur || cur.samples < 3) live.set(k, { ...(cur ?? { consecutiveFailures: 0 }), samples: Number(r.requests), ewmaTtft: r.p50_ttft_ms ?? cur?.ewmaTtft });
      }
    } catch { /* stats are an optimization; never block chat on them */ }
  }
  return live;
}
export function noteResult(key: string, ok: boolean, ttft?: number) {
  live.set(key, recordHealth(live.get(key), ok, ttft));
}
export function snapshot() { return Object.fromEntries(live); }
