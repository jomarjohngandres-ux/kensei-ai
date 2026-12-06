import { COMMAND_ROLES, PRESETS, hasRole, parseCommand } from "../../shared/permissions";
import { compare, format, next, parse, type Bump } from "../../shared/version";
import type { Candidate, Mode, RouterSettings } from "../../shared/types";
import type { Env } from "./env";
import { DB, getSetting, invalidateSetting } from "./db";
import { audit, forgetAuthCache, type AuthUser } from "./auth";
import { GitHub } from "./github";
import { PROVIDERS, platformKey } from "./providers";
import { snapshot } from "./health";
import { analyze, proposeChange, repoSnapshot, versionInfo } from "./agent";
import { gmailConfigured, notify } from "./notify";
import { DEFAULT_ROUTER } from "./chat";
import { SSEParser, deltaText } from "../../shared/sse";

export interface CommandResult { ok: boolean; text: string; data?: unknown; setMode?: Mode }

const HELP: [string, string][] = [
  ["status", "Application health"], ["help", "This list"],
  ["fast-mode | balanced-mode | advanced-mode", "Switch response mode"],
  ["benchmark", "Measure real provider latency and DB latency"], ["diagnose", "Errors and bottlenecks (last 24h)"],
  ["models", "Configured routing models"], ["router [set <mode> p:model,...]", "Inspect / set routing"],
  ["providers", "Provider availability"], ["fallback [set p1,p2]", "Approved fallback providers"],
  ["usage", "Usage statistics (24h)"], ["limits [set rpm <n> | set daily <n>]", "Usage limits"],
  ["inspect", "Repository structure, commits, CI"], ["improve | speed-up | ultra-speed [focus]", "AI analysis report (read-only)"],
  ["optimize | fix | update <instruction>", "Generate change → branch + draft PR"],
  ["upgrade <version> [notes]", "Prepare a release PR"], ["test", "Run CI on main"],
  ["approve <pr>", "Approve a proposed PR"], ["deploy <pr>", "Merge an approved PR whose checks passed"],
  ["backup", "Tag current main"], ["rollback [tag]", "Redeploy a previous tag + PR to restore main"],
  ["security", "Security audit"], ["audit", "Admin action log"],
  ["permissions [grant|revoke <email>]", "Roles (only master grants admin)"],
  ["notify [on|off|test]", "Gmail notifications"],
  ["version | next-version", "Current version / next patch, minor, major"],
  ["patch-update | minor-update | major-update [instruction]", "Prepare next semantic version PR"],
  ["update-all | ultimate-update | improve-everything | ai-brain-upgrade | modernize", "Full agent update → versioned PR"],
  ["fix-all | fix-chat | fix-api | fix-login | fix-buttons | fix-settings | fix-mobile | fix-voice | fix-upload | fix-loading", "Root-cause fix → patch PR"],
  ["diagnose-all | full-diagnostic", "Diagnose + inspect + security"], ["security-scan", "Security audit"], ["performance-test", "Live benchmark"],
  ["release-notes | release-history", "Unreleased changes / past versions"],
];

export async function runCommand(input: string, env: Env, db: DB, user: AuthUser, req: Request, ctx: ExecutionContext): Promise<{ status: number; body: CommandResult }> {
  const cmd = parseCommand(input);
  if (!cmd) return { status: 400, body: { ok: false, text: "Not a /kensei command." } };
  const need = COMMAND_ROLES[cmd.name];
  if (!need) return { status: 404, body: { ok: false, text: `Unknown command \`${cmd.name}\`. Try \`/kensei help\`.` } };
  if (!hasRole(user.role, need)) {
    await audit(db, user, "command.denied", cmd.name, { required: need }, req);
    if (need !== "USER") ctx.waitUntil(notify(env, db, "security_alert", "Privileged command denied", `${user.email} (${user.role}) tried /kensei ${cmd.name}.`));
    return { status: 403, body: { ok: false, text: `\`/kensei ${cmd.name}\` requires ${need}.` } };
  }
  const privileged = need !== "USER";
  const started = Date.now();
  try {
    const res = await dispatch(cmd.name, cmd.args, cmd.rest, env, db, user, req, ctx);
    if (privileged) {
      await audit(db, user, `command.${cmd.name}`, cmd.rest || null, { ok: res.ok, ms: Date.now() - started }, req);
      if (need === "MASTER_ADMIN") ctx.waitUntil(notify(env, db, "admin_action", `/kensei ${cmd.name}`, `${user.email} ran /kensei ${cmd.name} ${cmd.rest}\nResult: ${res.ok ? "ok" : "failed"}`));
    }
    return { status: 200, body: res };
  } catch (e: any) {
    const msg = String(e?.message ?? e);
    await audit(db, user, `command.${cmd.name}.error`, cmd.rest || null, { error: msg.slice(0, 500) }, req);
    await db.insert("error_events", { source: `command:${cmd.name}`, message: msg.slice(0, 1000) }).catch(() => {});
    return { status: 500, body: { ok: false, text: `Command failed: ${msg}` } };
  }
}

async function dispatch(name: string, args: string[], rest: string, env: Env, db: DB, user: AuthUser, req: Request, ctx: ExecutionContext): Promise<CommandResult> {
  const gh = new GitHub(env);
  const isMaster = user.role === "MASTER_ADMIN";
  const router = () => getSetting<RouterSettings>(db, "router", DEFAULT_ROUTER);
  switch (name) {
    case "version": {
      if (!gh.configured) { const v = await getSetting(db, "version", { current: "unknown" }); return { ok: true, text: `KENSEI AI v${v.current}` }; }
      const vi = await versionInfo(gh);
      return { ok: true, text: `KENSEI AI **v${format(vi.current)}** (package.json ${vi.pkg ?? "?"}, latest release tag ${vi.tags.map(parse).filter(Boolean).sort((a, b) => compare(a!, b!)).map((v) => `v${format(v!)}`).pop() ?? "none"})` };
    }
    case "next-version": {
      const vi = await versionInfo(gh);
      const n = (b: Bump) => `v${format(next(vi.current, b, vi.tags))}`;
      return { ok: true, text: `Current v${format(vi.current)} → patch ${n("patch")}, minor ${n("minor")}, major ${n("major")}.` };
    }
    case "release-history": {
      const [vi, rel] = await Promise.all([versionInfo(gh), db.select<any>("releases", "select=version,status,pr_number,created_at,deployed_at&order=created_at.desc&limit=30")]);
      return { ok: true, text: `**Released tags**: ${vi.tags.join(", ") || "none yet"}\n\n**Release records**\n${rel.map((r) => `- v${r.version} — ${r.status}${r.pr_number ? ` (PR #${r.pr_number})` : ""} ${r.deployed_at ? `deployed ${r.deployed_at.slice(0, 16)}` : r.created_at.slice(0, 16)}`).join("\n") || "none"}` };
    }
    case "release-notes": {
      const vi = await versionInfo(gh);
      const latest = vi.tags.map(parse).filter(Boolean).sort((a, b) => compare(a!, b!)).pop();
      const base = latest ? `v${format(latest)}` : null;
      const commits: any[] = base ? (await gh.api<any>(`/compare/${base}...${await gh.defaultBranch()}`)).commits : await gh.commits(30);
      return { ok: true, text: `**Unreleased changes since ${base ?? "the beginning"}** (${commits.length} commits)\n${commits.map((c) => `- ${c.commit.message.split("\n")[0]} (${c.sha.slice(0, 7)})`).join("\n") || "none"}` };
    }
    case "patch-update": case "minor-update": case "major-update": {
      const bumpKind = name.split("-")[0] as Bump;
      const p = await proposeChange(env, db, user, name, rest || `Prepare a ${bumpKind} release: make the most valuable safe ${bumpKind === "patch" ? "bug fixes" : bumpKind === "minor" ? "backward-compatible feature improvements" : "architectural improvements"} you can verify in the code.`, bumpKind);
      return proposalResult(p);
    }
    case "diagnose-all": case "full-diagnostic": {
      const parts = await Promise.all(["diagnose", "security", ...(gh.configured ? ["inspect"] : [])].map((c) => dispatch(c, [], "", env, db, user, req, ctx).catch((e) => ({ ok: false, text: `${c}: ${e.message}` }))));
      return { ok: parts.every((x) => x.ok), text: parts.map((x) => x.text).join("\n\n---\n\n") };
    }
    case "security-scan": return dispatch("security", args, rest, env, db, user, req, ctx);
    case "performance-test": return dispatch("benchmark", args, rest, env, db, user, req, ctx);
    case "help": {
      const rows = HELP.filter(([c]) => hasRole(user.role, COMMAND_ROLES[c.split(/[ |]/)[0]] ?? "MASTER_ADMIN"));
      return { ok: true, text: `**KENSEI commands** (your role: ${user.role})\n\n${rows.map(([c, d]) => `- \`/kensei ${c}\` — ${d}`).join("\n")}` };
    }
    case "fast-mode": return { ok: true, text: "Fast Mode on: lowest-latency model, short context.", setMode: "fast" };
    case "balanced-mode": return { ok: true, text: "Balanced Mode on.", setMode: "balanced" };
    case "advanced-mode": return { ok: true, text: "Advanced Mode on: most capable configured model, larger context.", setMode: "advanced" };

    case "status": {
      const t0 = Date.now();
      const dbOk = await db.select("app_settings", "key=eq.version&select=value").then(() => true).catch(() => false);
      const dbMs = Date.now() - t0;
      const [version, maint] = await Promise.all([getSetting(db, "version", { current: "unknown" }), getSetting(db, "maintenance", { enabled: false })]);
      const h = snapshot();
      const lines = [
        `**KENSEI AI ${version.current}** — ${maint.enabled ? "maintenance mode" : "online"}`,
        `- Database: ${dbOk ? `ok (${dbMs} ms)` : "unreachable"}`,
        `- Providers seen by this server: ${Object.keys(h).length ? Object.entries(h).map(([k, v]) => `${k} ${v.consecutiveFailures ? `failing×${v.consecutiveFailures}` : "ok"}${v.ewmaTtft ? ` ~${Math.round(v.ewmaTtft)}ms TTFT` : ""}`).join(", ") : "no traffic yet"}`,
      ];
      if (hasRole(user.role, "ADMIN")) lines.push(`- GitHub automation: ${gh.configured ? "configured" : "not configured"}`, `- Gmail notifications: ${gmailConfigured(env) ? "configured" : "not configured"}`);
      return { ok: dbOk, text: lines.join("\n") };
    }

    case "models": case "router": {
      const r = await router();
      if (args[0] === "set") {
        if (!isMaster) return { ok: false, text: "Only the Master Administrator can change routing." };
        const mode = args[1] as Mode;
        if (!["fast", "balanced", "advanced"].includes(mode)) return { ok: false, text: "Usage: /kensei router set <fast|balanced|advanced> provider:model,provider:model" };
        const list: Candidate[] = (args[2] ?? "").split(",").filter(Boolean).map((s) => { const i = s.indexOf(":"); return { provider: s.slice(0, i), model: s.slice(i + 1) }; });
        const bad = list.filter((c) => !PROVIDERS[c.provider] || !c.model);
        if (!list.length || bad.length) return { ok: false, text: `Invalid entries: ${bad.map((b) => `${b.provider}:${b.model}`).join(", ") || "none given"}` };
        r.modes[mode] = list;
        await saveSetting(db, user, "router", r);
        return { ok: true, text: `Routing for ${mode} set to ${list.map((c) => `${c.provider}:${c.model}`).join(" → ")}.` };
      }
      const h = snapshot();
      const fmt = (c: Candidate) => { const s = h[`${c.provider}:${c.model}`]; return `\`${c.provider}:${c.model}\`${s?.ewmaTtft ? ` (~${Math.round(s.ewmaTtft)} ms)` : ""}${PROVIDERS[c.provider]?.keyless || platformKey(env, PROVIDERS[c.provider]) ? "" : " — needs key"}`; };
      return { ok: true, data: r, text: `**Routing** (slow threshold ${r.slow_ttft_ms} ms)\n${(Object.keys(r.modes) as Mode[]).map((m) => `- ${m}: ${r.modes[m].map(fmt).join(" → ")}`).join("\n")}\n- fallback providers: ${r.fallback.join(", ")}\n\nModels are verified live per provider in Settings → Models.` };
    }
    case "fallback": {
      const r = await router();
      if (args[0] === "set") {
        const list = (args[1] ?? "").split(",").filter((p) => PROVIDERS[p.split(":")[0]]);
        r.fallback = list;
        await saveSetting(db, user, "router", r);
        return { ok: true, text: `Approved fallback providers: ${list.join(", ") || "none"}.` };
      }
      return { ok: true, text: `Approved fallback providers: ${r.fallback.join(", ") || "none"}. Set with \`/kensei fallback set p1,p2\`.` };
    }
    case "providers": {
      const keyCounts = await db.select<any>("user_api_keys", "select=provider").catch(() => []);
      return { ok: true, text: `**Providers**\n${Object.values(PROVIDERS).map((p) => `- ${p.name} (\`${p.id}\`): ${p.keyless ? "keyless" : platformKey(env, p) ? "platform key set" : "no platform key"}; ${keyCounts.filter((k: any) => k.provider === p.id).length} user key(s)`).join("\n")}\n\nPlatform keys are Cloudflare secrets: \`npx wrangler secret put GROQ_API_KEY\`. They are never stored in the database or browser.` };
    }
    case "limits": {
      const l = await getSetting(db, "limits", { requests_per_minute: 20, platform_requests_per_day: 200 });
      if (args[0] === "set" && (args[1] === "rpm" || args[1] === "daily") && Number(args[2]) > 0) {
        if (args[1] === "rpm") l.requests_per_minute = Math.min(600, Number(args[2])); else l.platform_requests_per_day = Math.min(100_000, Number(args[2]));
        await saveSetting(db, user, "limits", l);
      }
      return { ok: true, text: `Limits: ${l.requests_per_minute} requests/minute per user, ${l.platform_requests_per_day} free platform requests/day per user. Admins and user-owned keys are not capped by the daily limit.` };
    }
    case "usage": {
      const [ov, stats] = await Promise.all([db.rpc("kensei_overview"), db.rpc<any[]>("kensei_model_stats", { window_minutes: 1440 })]);
      return { ok: true, data: { overview: ov, stats }, text: `**Usage (24h)**: ${ov.requests_24h} requests, ${ov.errors_24h} errors, ${ov.active_users_24h} active users, ${ov.user_key_requests_24h} on user keys.\n${statsTable(stats)}` };
    }
    case "benchmark": return benchmark(env, db, await router());
    case "diagnose": {
      const since = new Date(Date.now() - 86_400_000).toISOString();
      const [errs, stats, runs] = await Promise.all([
        db.select<any>("usage_events", `status=eq.error&created_at=gt.${since}&select=provider,model,error&order=created_at.desc&limit=200`),
        db.rpc<any[]>("kensei_model_stats", { window_minutes: 1440 }),
        gh.configured ? gh.runs("per_page=10").catch(() => []) : Promise.resolve([]),
      ]);
      const groups = new Map<string, number>();
      for (const e of errs) { const k = `${e.provider}:${e.model} — ${String(e.error).slice(0, 80)}`; groups.set(k, (groups.get(k) ?? 0) + 1); }
      const r = await router();
      const slow = stats.filter((s) => (s.p50_ttft_ms ?? 0) > r.slow_ttft_ms);
      return { ok: true, text: [
        "**Diagnosis (24h)**",
        `Provider errors: ${errs.length}`, ...[...groups].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, n]) => `- ${n}× ${k}`),
        `Slow models (p50 TTFT > ${r.slow_ttft_ms} ms): ${slow.map((s) => `${s.provider}:${s.model} ${Math.round(s.p50_ttft_ms)}ms`).join(", ") || "none"}`,
        `Recent CI/deploy failures: ${runs.filter((x: any) => x.conclusion === "failure").map((x: any) => `${x.name} #${x.run_number}`).join(", ") || "none"}`,
      ].join("\n") };
    }

    case "inspect": {
      const snap = await repoSnapshot(gh);
      const [commits, runs] = await Promise.all([gh.commits(5), gh.runs("per_page=5").catch(() => [])]);
      const dirs = new Map<string, number>();
      for (const t of snap.tree) { const d = t.path.includes("/") ? t.path.split("/")[0] : "(root)"; dirs.set(d, (dirs.get(d) ?? 0) + (t.size ?? 0)); }
      return { ok: true, text: [
        `**Repository ${gh.repo}@${snap.branch}** (${snap.sha.slice(0, 7)}) — ${snap.tree.length} source files`,
        ...[...dirs].sort((a, b) => b[1] - a[1]).map(([d, s]) => `- ${d}: ${(s / 1024).toFixed(1)} KB`),
        "", "Recent commits:", ...commits.map((c: any) => `- ${c.sha.slice(0, 7)} ${c.commit.message.split("\n")[0]}`),
        "", "Recent runs:", ...runs.map((r: any) => `- ${r.name}: ${r.status}/${r.conclusion ?? "—"}`),
      ].join("\n") };
    }
    case "improve": case "speed-up": case "ultra-speed": {
      const focus = rest || (name === "improve" ? "overall code quality, bugs, UX and mobile compatibility" : "performance: first-token latency, streaming, bundle size, rendering, network calls, DB queries");
      const stats = await db.rpc("kensei_model_stats", { window_minutes: 1440 }).catch(() => []);
      return { ok: true, text: await analyze(env, db, focus, { stats, health: snapshot() }) };
    }
    case "fix-all": case "fix-chat": case "fix-api": case "fix-login": case "fix-buttons": case "fix-settings": case "fix-mobile":
    case "fix-voice": case "fix-upload": case "fix-loading": case "improve-everything": case "ai-brain-upgrade": case "modernize":
    case "update-all": case "ultimate-update": {
      const preset = PRESETS[name];
      const p = await proposeChange(env, db, user, name, rest ? `${preset.instruction} Additional focus: ${rest}` : preset.instruction, preset.bump);
      return proposalResult(p);
    }
    case "optimize": case "fix": case "update": {
      const instruction = rest || (name === "optimize" ? "Apply the single highest-impact performance optimization you can verify from the code." : "");
      if (!instruction) return { ok: false, text: `Usage: /kensei ${name} <what to change>` };
      const p = await proposeChange(env, db, user, name, instruction, name === "fix" ? "patch" : "auto");
      return proposalResult(p);
    }
    case "upgrade": {
      const want = parse((args[0] ?? "").split(".").length === 2 ? `${args[0]}.0` : args[0] ?? "");
      if (!want) return { ok: false, text: "Usage: /kensei upgrade <version, e.g. 4.1 or 5.0> [what to include]" };
      const vi = await versionInfo(gh);
      const kind: Bump | undefined = (["patch", "minor", "major"] as Bump[]).find((b) => format(next(vi.current, b, vi.tags)) === format(want));
      if (!kind) return { ok: false, text: `v${format(want)} is not a valid next version after v${format(vi.current)}. Valid: ${(["patch", "minor", "major"] as Bump[]).map((b) => `v${format(next(vi.current, b, vi.tags))}`).join(", ")}.` };
      const p = await proposeChange(env, db, user, `release-${format(want)}`, args.slice(1).join(" ") || `Prepare release v${format(want)} with the most valuable safe improvements you can verify.`, kind);
      return proposalResult(p);
    }
    case "test": {
      await gh.dispatch("ci.yml", await gh.defaultBranch());
      const runs = await gh.runs("per_page=5&event=workflow_dispatch").catch(() => []);
      return { ok: true, text: `CI started on the default branch. Recent runs:\n${runs.map((r: any) => `- ${r.name} #${r.run_number}: ${r.status}/${r.conclusion ?? "—"} ${r.html_url}`).join("\n")}` };
    }
    case "approve": {
      const n = Number(args[0]);
      if (!n) return { ok: false, text: "Usage: /kensei approve <pr number>" };
      const pr = await gh.pr(n);
      if (pr.state !== "open") return { ok: false, text: `PR #${n} is ${pr.state}.` };
      if (pr.draft) await gh.readyForReview(pr.node_id);
      const existing = await db.select<any>("releases", `pr_number=eq.${n}&select=id`);
      if (existing[0]) await db.update("releases", `pr_number=eq.${n}`, { status: "approved", approved_by: user.id });
      else await db.insert("releases", { version: `pr-${n}`, branch: pr.head.ref, pr_number: n, commit_sha: pr.head.sha, status: "approved", approved_by: user.id, created_by: user.id });
      return { ok: true, text: `PR #${n} approved by ${user.email}. Run \`/kensei deploy ${n}\` once all checks are green.` };
    }
    case "deploy": {
      const n = Number(args[0]);
      if (!n) return { ok: false, text: "Usage: /kensei deploy <approved pr number>" };
      const rel = (await db.select<any>("releases", `pr_number=eq.${n}&select=status,version`))[0];
      if (rel?.status !== "approved") return { ok: false, text: `PR #${n} is not approved. Run \`/kensei approve ${n}\` after reviewing it.` };
      const pr = await gh.pr(n);
      const checks = await gh.checks(pr.head.sha);
      const runs: any[] = checks.check_runs ?? [];
      const pending = runs.filter((c) => c.status !== "completed");
      const failed = runs.filter((c) => c.status === "completed" && !["success", "skipped", "neutral"].includes(c.conclusion));
      if (!runs.length) return { ok: false, text: "No CI checks found on this PR yet. Wait for CI to start." };
      if (pending.length) return { ok: false, text: `Waiting on checks: ${pending.map((c) => c.name).join(", ")}.` };
      if (failed.length) return { ok: false, text: `Blocked — failing checks: ${failed.map((c) => c.name).join(", ")}. Broken updates cannot reach production.` };
      const backupTag = `backup-${new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12)}`;
      await gh.createTag(backupTag, await gh.headSha(pr.base.ref));
      const m = await gh.merge(n, pr.title);
      await db.update("releases", `pr_number=eq.${n}`, { commit_sha: m.sha });
      return { ok: true, text: `Merged PR #${n} (${m.sha.slice(0, 7)}). Backup tag \`${backupTag}\` points at the previous release. The deploy workflow is now building; it verifies the live /version.json and reports back (Gmail if enabled). Roll back with \`/kensei rollback ${backupTag}\`.` };
    }
    case "backup": {
      const branch = await gh.defaultBranch();
      const sha = await gh.headSha(branch);
      const tag = `backup-${new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12)}`;
      await gh.createTag(tag, sha);
      return { ok: true, text: `Backup tag \`${tag}\` created at ${sha.slice(0, 7)}. Database: enable Supabase daily backups / PITR in the dashboard.` };
    }
    case "rollback": {
      const tags = await gh.tags(30);
      const tag = args[0] ?? tags.find((t: any) => t.name.startsWith("backup-"))?.name;
      const t = tags.find((x: any) => x.name === tag);
      if (!t) return { ok: false, text: `Tag not found. Available: ${tags.slice(0, 10).map((x: any) => x.name).join(", ") || "none"}` };
      await gh.dispatch("deploy.yml", `refs/tags/${tag}`);
      const branch = await gh.defaultBranch();
      const rb = `kensei/rollback-${tag}`;
      await gh.createBranch(rb, await gh.headSha(branch));
      await gh.commitTreeOf(rb, t.commit.sha, `Rollback to ${tag}\n\nCo-authored-by: Perplexity <noreply@perplexity.ai>`);
      const pr = await gh.openPR(rb, branch, `[KENSEI rollback] Restore ${tag}`, `Restores the source tree to \`${tag}\` (${t.commit.sha.slice(0, 7)}). The deployed site was already redeployed from the tag; merge this so the next push does not re-deploy the broken version.`, false);
      await db.insert("releases", { version: tag, branch: rb, pr_number: pr.number, commit_sha: t.commit.sha, status: "approved", approved_by: user.id, created_by: user.id, notes: "rollback" });
      return { ok: true, text: `Redeploying \`${tag}\` now via GitHub Actions. Opened PR [#${pr.number}](${pr.html_url}) to restore main — run \`/kensei deploy ${pr.number}\` after CI passes.` };
    }

    case "security": {
      const admins = await db.select<any>("profiles", "role=in.(ADMIN,MASTER_ADMIN)&select=email,role");
      const denied = await db.count("audit_log", `action=eq.command.denied&created_at=gt.${new Date(Date.now() - 86_400_000).toISOString()}`);
      const checks: [string, boolean, string][] = [
        ["Master admin is verified in DB", admins.some((a) => a.role === "MASTER_ADMIN"), "Sign up and verify jomarjohngandres@gmail.com"],
        ["Encryption secret length ≥ 32", (env.KEY_ENCRYPTION_SECRET ?? "").length >= 32, "wrangler secret put KEY_ENCRYPTION_SECRET"],
        ["CORS restricted (no wildcard)", !!env.ALLOWED_ORIGINS && !env.ALLOWED_ORIGINS.includes("*"), "Set ALLOWED_ORIGINS"],
        ["Deploy hook signed", !!env.DEPLOY_HOOK_SECRET, "wrangler secret put DEPLOY_HOOK_SECRET"],
        ["GitHub token configured", gh.configured, "Fine-grained PAT, this repo only"],
      ];
      const info = [`Gmail notifications: ${gmailConfigured(env) ? "OAuth refresh token configured (no password stored)" : "not configured (optional)"}`];
      return { ok: checks.every((c) => c[1]), text: `**Security audit**\n${checks.map(([n, ok, fix]) => `- ${ok ? "PASS" : "FAIL"} ${n}${ok ? "" : ` — ${fix}`}`).join("\n")}\n${info.map((i) => `- INFO ${i}`).join("\n")}\n- Privileged roles: ${admins.map((a) => `${a.email} (${a.role})`).join(", ") || "none"}\n- Denied privileged commands (24h): ${denied}\n- Dependency audit + secret scan run in CI on every PR.` };
    }
    case "audit": {
      const rows = await db.select<any>("audit_log", "select=created_at,actor_email,action,target&order=created_at.desc&limit=30");
      return { ok: true, data: rows, text: `**Audit log (latest 30)**\n${rows.map((r) => `- ${r.created_at.slice(0, 19).replace("T", " ")} ${r.actor_email ?? "system"} — ${r.action}${r.target ? ` (${String(r.target).slice(0, 60)})` : ""}`).join("\n") || "empty"}` };
    }
    case "permissions": {
      if (args[0] === "grant" || args[0] === "revoke") {
        if (!isMaster) return { ok: false, text: "Only the Master Administrator can grant or revoke administrators." };
        const email = (args[1] ?? "").toLowerCase();
        const target = (await db.select<any>("profiles", `email=eq.${encodeURIComponent(email)}&select=id,role`))[0];
        if (!target) return { ok: false, text: `${email} has not signed up yet.` };
        if (target.role === "MASTER_ADMIN") return { ok: false, text: "The Master Administrator role cannot be changed." };
        await db.update("profiles", `id=eq.${target.id}`, { role: args[0] === "grant" ? "ADMIN" : "USER", updated_at: new Date().toISOString() });
        forgetAuthCache();
        return { ok: true, text: `${email} is now ${args[0] === "grant" ? "ADMIN" : "USER"}.` };
      }
      const admins = await db.select<any>("profiles", "role=in.(ADMIN,MASTER_ADMIN)&select=email,role,created_at");
      return { ok: true, text: `**Roles**\n${admins.map((a) => `- ${a.email}: ${a.role}`).join("\n")}\n\nADMIN: view analytics, inspect, analyze, manage normal users. MASTER_ADMIN only: code changes, approvals, deploys, rollbacks, routing, limits, providers, granting admins. The master account cannot be demoted, disabled or deleted (enforced by a database trigger).` };
    }
    case "notify": {
      const prefs = await getSetting(db, "notifications", { enabled: false, events: [] as string[] });
      if (args[0] === "on" || args[0] === "off") { prefs.enabled = args[0] === "on"; await saveSetting(db, user, "notifications", prefs); }
      if (args[0] === "test") {
        const prev = prefs.enabled; prefs.enabled = true; prefs.events = [...new Set([...prefs.events, "admin_action"])];
        await saveSetting(db, user, "notifications", prefs);
        const r = await notify(env, db, "admin_action", "Test notification", "Gmail notifications for KENSEI AI are working.");
        if (!prev) { prefs.enabled = false; await saveSetting(db, user, "notifications", prefs); }
        return { ok: r === "sent", text: r === "sent" ? `Test email sent to ${env.MASTER_ADMIN_EMAIL}.` : `Not sent (${r}). ${gmailConfigured(env) ? "" : "Set GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET and GMAIL_REFRESH_TOKEN secrets."}` };
      }
      return { ok: true, text: `Gmail notifications: ${prefs.enabled ? "ON" : "OFF"} (${gmailConfigured(env) ? "configured" : "not configured"}). Events: ${prefs.events.join(", ")}.` };
    }
  }
  return { ok: false, text: "Not implemented" };
}

function proposalResult(p: Awaited<ReturnType<typeof proposeChange>>): CommandResult {
  const r = p.report;
  const l = (xs?: string[]) => (xs?.length ? xs.join("; ") : "none reported");
  return { ok: true, data: p, text: [
    `**Update prepared: v${p.previous} → v${p.version}** (${p.bump}, risk ${p.risk ?? "?"})`,
    `- Draft PR: [#${p.pr}](${p.url}) on \`${p.branch}\``,
    `- Bugs discovered: ${l(r.bugs_found)}`, `- Bugs fixed: ${l(r.bugs_fixed)}`, `- AI improvements: ${l(r.ai_improvements)}`,
    `- New features: ${l(r.new_features)}`, `- Performance: ${l(r.performance)}`, `- Security: ${l(r.security)}`,
    `- Files modified: ${p.files.map((f) => `\`${f}\``).join(", ")}`,
    `- Test results: CI running now (typecheck, unit tests, build, dependency audit, secret scan) — see PR checks`,
    `- Backup: created automatically when you deploy`, `- Deployment: not deployed (awaiting your approval)`,
    `- Generated by ${p.model}. These claims come from the model; verify them in the diff.`,
    "", `Next: review the diff, then \`/kensei approve ${p.pr}\` → \`/kensei deploy ${p.pr}\`.`,
  ].join("\n") };
}

async function saveSetting(db: DB, user: AuthUser, key: string, value: unknown) {
  await db.upsert("app_settings", { key, value, updated_by: user.id, updated_at: new Date().toISOString() }, "key");
  invalidateSetting(key);
}

function statsTable(stats: any[]) {
  if (!stats.length) return "No requests recorded yet.";
  const f = (n: any) => (n == null ? "—" : `${Math.round(n)}`);
  return ["| Model | Requests | Errors | p50 TTFT ms | p95 TTFT ms | p50 total ms |", "|---|---|---|---|---|---|",
    ...stats.map((s) => `| ${s.provider}:${s.model} | ${s.requests} | ${s.errors} | ${f(s.p50_ttft_ms)} | ${f(s.p95_ttft_ms)} | ${f(s.p50_latency_ms)} |`)].join("\n");
}

/** Real measurements: each configured candidate gets a short uncached prompt; plus a DB round trip. */
async function benchmark(env: Env, db: DB, router: RouterSettings): Promise<CommandResult> {
  const seen = new Set<string>();
  const cands = Object.values(router.modes).flat().filter((c) => (seen.has(`${c.provider}:${c.model}`) ? false : (seen.add(`${c.provider}:${c.model}`), true)));
  const t0 = Date.now();
  await db.select("app_settings", "key=eq.version&select=key");
  const dbMs = Date.now() - t0;
  const results = await Promise.all(cands.map(async (c) => {
    const p = PROVIDERS[c.provider];
    const key = p && platformKey(env, p);
    if (!p || (!p.keyless && !key)) return { c, error: "no platform key" };
    const s = Date.now();
    try {
      const r = await fetch(p.chatUrl, {
        method: "POST", signal: AbortSignal.timeout(30_000),
        headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify({ model: c.model, stream: true, messages: [{ role: "user", content: `Reply with the word OK. (${crypto.randomUUID()})` }] }),
      });
      if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
      const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
      const parser = new SSEParser();
      let ttft = -1;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        let end = false;
        for (const pl of parser.push(value)) { const t = deltaText(pl); if (t === null) { end = true; break; } if (t && ttft < 0) ttft = Date.now() - s; }
        if (end) { reader.cancel().catch(() => {}); break; }
      }
      const total = Date.now() - s;
      await db.insert("usage_events", { provider: c.provider, model: c.model, mode: "benchmark", key_source: "platform", ttft_ms: ttft >= 0 ? ttft : null, latency_ms: total, status: ttft >= 0 ? "ok" : "error", completion_chars: 0, prompt_chars: 0 });
      return { c, ttft, total };
    } catch (e: any) { return { c, error: String(e.message ?? e) }; }
  }));
  return { ok: true, data: { dbMs, results }, text: `**Benchmark** (measured now)\n- Database round trip: ${dbMs} ms\n${results.map((r: any) => `- ${r.c.provider}:${r.c.model}: ${r.error ? `error — ${r.error}` : `first token ${r.ttft} ms, complete ${r.total} ms`}`).join("\n")}` };
}
