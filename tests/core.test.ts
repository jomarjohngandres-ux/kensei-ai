import { describe, expect, it } from "vitest";
import { trimContext, CONTEXT_BUDGET } from "../shared/context";
import { SSEParser, deltaText } from "../shared/sse";
import { planRoute, recordHealth, circuitOpen, type HealthStat } from "../shared/router";
import { COMMAND_ROLES, PRESETS, canChangeRole, canDisableUser, hasRole, parseCommand } from "../shared/permissions";
import { bump, classify, current, next, parse, format } from "../shared/version";
import type { RouterSettings } from "../shared/types";

describe("context trimming", () => {
  it("keeps system + latest message and drops old history over budget", () => {
    const msgs = [{ role: "system" as const, content: "sys" }, ...Array.from({ length: 50 }, (_, i) => ({ role: (i % 2 ? "assistant" : "user") as "user" | "assistant", content: "x".repeat(500) + i }))];
    const { messages, dropped } = trimContext(msgs, "fast");
    expect(messages[0].role).toBe("system");
    expect(messages.at(-1)!.content.endsWith("49")).toBe(true);
    expect(messages.reduce((n, m) => n + m.content.length, 0)).toBeLessThanOrEqual(CONTEXT_BUDGET.fast + 1000);
    expect(dropped).toBeGreaterThan(30);
    expect(messages[1].role).toBe("user");
  });
  it("advanced keeps more context than fast", () => {
    const msgs = Array.from({ length: 40 }, (_, i) => ({ role: (i % 2 ? "assistant" : "user") as any, content: "y".repeat(800) }));
    expect(trimContext(msgs, "advanced").messages.length).toBeGreaterThan(trimContext(msgs, "fast").messages.length);
  });
  it("drops empty messages and truncates a single huge prompt", () => {
    const { messages } = trimContext([{ role: "user", content: "" }, { role: "user", content: "z".repeat(100_000) }], "fast");
    expect(messages).toHaveLength(1);
    expect(messages[0].content.length).toBeLessThanOrEqual(CONTEXT_BUDGET.fast);
  });
});

describe("SSE parser", () => {
  it("reassembles events split across chunks", () => {
    const p = new SSEParser();
    const a = p.push('data: {"choices":[{"delta":{"content":"Hel');
    const b = p.push('lo"}}]}\n\ndata: [DONE]\n');
    expect(a).toEqual([]);
    expect(b.map(deltaText)).toEqual(["Hello", null]);
  });
  it("ignores reasoning-only deltas", () => {
    expect(deltaText('{"choices":[{"delta":{"reasoning":"thinking"}}]}')).toBe("");
  });
});

const settings: RouterSettings = {
  modes: { fast: [{ provider: "a", model: "slow" }, { provider: "b", model: "quick" }], balanced: [{ provider: "a", model: "slow" }, { provider: "b", model: "quick" }], advanced: [{ provider: "c", model: "big" }, { provider: "a", model: "slow" }] },
  fallback: ["a", "b"], slow_ttft_ms: 3000,
};
describe("model router", () => {
  const health = new Map<string, HealthStat>([["a:slow", { ewmaTtft: 5000, samples: 5, consecutiveFailures: 0 }], ["b:quick", { ewmaTtft: 400, samples: 5, consecutiveFailures: 0 }]]);
  it("fast mode picks lowest measured latency", () => {
    expect(planRoute({ mode: "fast", settings, available: new Set(["a", "b"]), health, allowFallback: true }).order[0]).toEqual({ provider: "b", model: "quick" });
  });
  it("balanced demotes slow providers", () => {
    expect(planRoute({ mode: "balanced", settings, available: new Set(["a", "b"]), health, allowFallback: true }).order[0].model).toBe("quick");
  });
  it("skips unavailable providers (no key)", () => {
    const r = planRoute({ mode: "advanced", settings, available: new Set(["a", "b"]), health, allowFallback: true });
    expect(r.order.find((c) => c.provider === "c")).toBeUndefined();
  });
  it("never replaces a pinned model unless fallback allowed", () => {
    const pinned = { provider: "a", model: "slow" };
    expect(planRoute({ mode: "fast", settings, available: new Set(["a", "b"]), health, pinned, allowFallback: false }).order).toEqual([pinned]);
    expect(planRoute({ mode: "fast", settings, available: new Set(["a", "b"]), health, pinned, allowFallback: true }).order.length).toBe(2);
  });
  it("opens circuit after repeated failures and recommends faster model", () => {
    let h: HealthStat | undefined;
    for (let i = 0; i < 3; i++) h = recordHealth(h, false, undefined, 1000);
    expect(circuitOpen(h, 2000)).toBe(true);
    expect(circuitOpen(h, 1000 + 61_000)).toBe(false);
    const m = new Map(health); m.set("b:quick", h!);
    expect(planRoute({ mode: "fast", settings, available: new Set(["a", "b"]), health: m, allowFallback: true, now: 2000 }).order.map((c) => c.model)).toEqual(["slow"]);
    const rec = planRoute({ mode: "advanced", settings: { ...settings, modes: { ...settings.modes, advanced: [{ provider: "a", model: "slow" }, { provider: "b", model: "quick" }] } }, available: new Set(["a", "b"]), health, allowFallback: true });
    expect(rec.recommendation).toMatch(/b:quick/);
  });
});

describe("permissions", () => {
  it("parses commands", () => {
    expect(parseCommand("/kensei deploy 12")).toEqual({ name: "deploy", args: ["12"], rest: "12" });
    expect(parseCommand("/KENSEI")?.name).toBe("help");
    expect(parseCommand("hello")).toBeNull();
  });
  it("restricts dangerous commands to master", () => {
    for (const c of ["deploy", "rollback", "update", "ultimate-update", "fix-all", "providers", "limits", "approve", "major-update"]) expect(COMMAND_ROLES[c]).toBe("MASTER_ADMIN");
    expect(hasRole("ADMIN", "MASTER_ADMIN")).toBe(false);
    expect(hasRole("USER", "ADMIN")).toBe(false);
    for (const k of Object.keys(PRESETS)) expect(COMMAND_ROLES[k]).toBe("MASTER_ADMIN");
  });
  it("protects the master account", () => {
    expect(canChangeRole("ADMIN", "USER", "ADMIN")).toBe(false);
    expect(canChangeRole("MASTER_ADMIN", "USER", "ADMIN")).toBe(true);
    expect(canChangeRole("MASTER_ADMIN", "MASTER_ADMIN", "USER")).toBe(false);
    expect(canChangeRole("MASTER_ADMIN", "USER", "MASTER_ADMIN")).toBe(false);
    expect(canDisableUser("ADMIN", "MASTER_ADMIN")).toBe(false);
    expect(canDisableUser("ADMIN", "ADMIN")).toBe(false);
    expect(canDisableUser("ADMIN", "USER")).toBe(true);
  });
});

describe("semantic versioning", () => {
  it("bumps correctly", () => {
    const v = parse("4.0.5")!;
    expect(format(bump(v, "patch"))).toBe("4.0.6");
    expect(format(bump(v, "minor"))).toBe("4.1.0");
    expect(format(bump(v, "major"))).toBe("5.0.0");
    expect(format(bump(parse("99.9.9")!, "major"))).toBe("100.0.0");
  });
  it("detects current as the highest of package.json and tags, never resets", () => {
    expect(format(current("4.0.0", ["v4.0.2", "v3.9.0", "backup-1"]))).toBe("4.0.2");
    expect(format(current("0.1.0", []))).toBe("0.1.0");
  });
  it("skips versions already taken", () => {
    expect(format(next(parse("4.0.0")!, "patch", ["v4.0.1", "v4.0.2"]))).toBe("4.0.3");
  });
  it("classifies bumps", () => {
    expect(classify({})).toBe("patch");
    expect(classify({ new_features: ["x"] })).toBe("minor");
    expect(classify({ breaking: true, new_features: ["x"] })).toBe("major");
  });
});
