import type { Env } from "./env";
import type { DB } from "./db";
import type { AuthUser } from "./auth";
import { GitHub } from "./github";
import { complete, extractJSON } from "./complete";
import { classify, current, format, next, type Bump } from "../../shared/version";

const TEXT_EXT = /\.(tsx?|jsx?|css|html|json|md|ya?ml|sql|toml|cjs|mjs|svg)$/i;
const SKIP = /(^|\/)(package-lock\.json|node_modules|dist)(\/|$)/;
/** The agent may never edit CI/CD, secrets config, or database migrations that already ran. */
export const PROTECTED = [/^\.github\//, /^worker\/wrangler\.toml$/, /^supabase\/migrations\/000[12]_/, /\.env/];
export const isProtected = (p: string) => PROTECTED.some((r) => r.test(p));

export async function repoSnapshot(gh: GitHub) {
  const branch = await gh.defaultBranch();
  const sha = await gh.headSha(branch);
  const tree = (await gh.tree(sha)).filter((t) => t.type === "blob" && TEXT_EXT.test(t.path) && !SKIP.test(t.path));
  return { branch, sha, tree };
}

async function readFiles(gh: GitHub, ref: string, paths: string[], budget = 60_000) {
  const out: { path: string; content: string }[] = [];
  let used = 0;
  for (const p of paths) {
    const c = await gh.file(p, ref).catch(() => null);
    if (c === null) continue;
    if (used + c.length > budget) break;
    used += c.length;
    out.push({ path: p, content: c });
  }
  return out;
}

async function pickFiles(env: Env, db: DB, instruction: string, tree: { path: string; size?: number }[]): Promise<string[]> {
  const list = tree.map((t) => `${t.path} (${t.size ?? 0}b)`).join("\n");
  const { text } = await complete(env, db, [
    { role: "system", content: "You select source files relevant to a change request. Reply with a JSON array of at most 8 file paths taken exactly from the list. No prose." },
    { role: "user", content: `Change request: ${instruction}\n\nFiles:\n${list}` },
  ], "balanced");
  const set = new Set(tree.map((t) => t.path));
  return (extractJSON<string[]>(text) ?? []).filter((p) => typeof p === "string" && set.has(p)).slice(0, 8);
}

/** Read-only analysis. Returns a Markdown report; changes nothing. */
export async function analyze(env: Env, db: DB, focus: string, metrics: object): Promise<string> {
  const gh = new GitHub(env);
  const snap = await repoSnapshot(gh);
  const paths = await pickFiles(env, db, focus, snap.tree);
  const files = await readFiles(gh, snap.sha, paths, 50_000);
  const r = await complete(env, db, [
    { role: "system", content: "You are KENSEI's senior engineer. Analyze only the code and metrics provided. Do not invent files, metrics, or model capabilities. Output Markdown: ranked findings (file:line where possible), impact, concrete fix. Be concise." },
    { role: "user", content: `Focus: ${focus}\n\nLive metrics (JSON):\n${JSON.stringify(metrics).slice(0, 6000)}\n\n${files.map((f) => `--- ${f.path}\n${f.content}`).join("\n\n")}` },
  ], "advanced");
  return `${r.text}\n\n_Analyzed ${files.length} files at ${snap.sha.slice(0, 7)} using ${r.provider}:${r.model}._`;
}

export interface Proposal {
  title: string; summary: string; files: { path: string; content: string }[]; tests?: string[]; risk?: string;
  bugs_found?: string[]; bugs_fixed?: string[]; ai_improvements?: string[]; new_features?: string[]; performance?: string[]; security?: string[]; breaking?: boolean;
}

export async function versionInfo(gh: GitHub) {
  const branch = await gh.defaultBranch();
  const pkg = await gh.file("package.json", branch).then((t) => JSON.parse(t).version as string).catch(() => undefined);
  const tags = (await gh.tags(100)).map((t: any) => String(t.name)).filter((n) => /^v\d+\.\d+\.\d+$/.test(n));
  return { pkg, tags, current: current(pkg, tags) };
}

/**
 * Generates a change, commits it to a NEW branch and opens a DRAFT pull request.
 * Nothing reaches main until the master admin runs /kensei approve and /kensei deploy,
 * and CI (typecheck, tests, build, security audit) passes.
 */
export async function proposeChange(env: Env, db: DB, user: AuthUser, kind: string, instruction: string, bumpKind?: Bump | "auto") {
  const gh = new GitHub(env);
  const snap = await repoSnapshot(gh);
  const paths = await pickFiles(env, db, instruction, snap.tree);
  const files = await readFiles(gh, snap.sha, paths);
  const r = await complete(env, db, [
    { role: "system", content: `You are KENSEI's code agent. Produce a minimal, correct change for the request.
Find the root cause before changing code. Rules: return ONLY JSON {"title": str, "summary": markdown str, "risk": "low|medium|high", "breaking": bool,
"bugs_found": [str], "bugs_fixed": [str], "ai_improvements": [str], "new_features": [str], "performance": [str], "security": [str], "tests": [str],
"files": [{"path": str, "content": full new file content}]}.
Only list improvements you actually made in the files. Only include files you change. Keep existing behavior unless asked. Never add secrets.
Never edit .github/, worker/wrangler.toml, package.json version, RELEASE_NOTES.md or existing migrations (versioning is automatic).` },
    { role: "user", content: `Request (${kind}): ${instruction}\n\n${files.map((f) => `--- ${f.path}\n${f.content}`).join("\n\n")}` },
  ], "advanced", 120_000);
  const p = extractJSON<Proposal>(r.text);
  const changed = (p.files ?? []).filter((f) => f && typeof f.path === "string" && typeof f.content === "string" && !isProtected(f.path) && f.path !== "RELEASE_NOTES.md" && !f.path.includes("..") && f.content.length < 200_000);
  if (changed.length === 0) throw new Error("The model did not produce any applicable file changes.");

  // Deterministic versioning: never trust the model with version numbers.
  const vi = await versionInfo(gh);
  const kindOfBump: Bump = bumpKind === "auto" || !bumpKind ? classify(p) : bumpKind;
  const prev = format(vi.current);
  const newVersion = format(next(vi.current, kindOfBump, vi.tags));
  const pkgIdx = changed.findIndex((f) => f.path === "package.json");
  const pkgSrc = pkgIdx >= 0 ? changed[pkgIdx].content : await gh.file("package.json", snap.sha);
  const pkg = JSON.parse(pkgSrc); pkg.version = newVersion;
  const pkgOut = { path: "package.json", content: JSON.stringify(pkg, null, 1) + "\n" };
  if (pkgIdx >= 0) changed[pkgIdx] = pkgOut; else changed.push(pkgOut);
  const list = (title: string, xs?: string[]) => (xs && xs.length ? `### ${title}\n${xs.map((x) => `- ${x}`).join("\n")}\n` : "");
  const notes = `## v${newVersion} — ${new Date().toISOString().slice(0, 10)} (${kindOfBump})\n\n${p.title}\n\n${list("Bugs fixed", p.bugs_fixed)}${list("New features", p.new_features)}${list("AI improvements", p.ai_improvements)}${list("Performance", p.performance)}${list("Security", p.security)}`;
  const oldNotes = await gh.file("RELEASE_NOTES.md", snap.sha).catch(() => "# KENSEI AI Release Notes\n");
  const [head, ...restNotes] = oldNotes.split(/\n(?=## )/);
  changed.push({ path: "RELEASE_NOTES.md", content: [head.trimEnd(), "", notes.trimEnd(), ...restNotes].join("\n\n").replace(/\n{3,}/g, "\n\n") + "\n" });

  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12);
  const branch = `kensei/${kind}-${stamp}`;
  await gh.createBranch(branch, snap.sha);
  const sha = await gh.commitFiles(branch, `${p.title || `KENSEI ${kind}`}\n\nProposed by KENSEI agent for ${user.email}.\n\nCo-authored-by: Perplexity <noreply@perplexity.ai>`, changed);
  const sec = (t: string, xs?: string[]) => [`### ${t}`, ...(xs?.length ? xs.map((x) => `- ${x}`) : ["- none reported"]), ""];
  const pr = await gh.openPR(branch, snap.branch, `[KENSEI v${newVersion}] ${p.title}`.slice(0, 120), [
    "## Update report", "", `- Previous version: v${prev}`, `- New version: v${newVersion} (${kindOfBump})`, `- Risk: ${p.risk ?? "unknown"}`,
    "- Backup: a `backup-*` tag of current main is created automatically at deploy time",
    "- Deployment: NOT deployed. Waiting for CI and Master Administrator approval", "- Test results: see the CI checks on this PR (typecheck, unit tests, build, dependency audit, secret scan)", "",
    p.summary ?? "", "", ...sec("Bugs discovered", p.bugs_found), ...sec("Bugs fixed", p.bugs_fixed), ...sec("AI improvements", p.ai_improvements),
    ...sec("New features", p.new_features), ...sec("Performance", p.performance), ...sec("Security", p.security),
    "### Files modified", ...changed.map((f) => `- \`${f.path}\``),
    "", "### Suggested manual tests", ...(p.tests ?? []).map((t) => `- ${t}`),
    "", `Generated with ${r.provider}:${r.model}. CI must pass. Approve with \`/kensei approve ${"<PR number>"}\`, then \`/kensei deploy ${"<PR number>"}\`.`,
  ].join("\n"), true);
  await db.insert("releases", { version: newVersion, branch, pr_number: pr.number, commit_sha: sha, status: "proposed", notes: p.summary ?? null, created_by: user.id });
  return { pr: pr.number, url: pr.html_url as string, branch, files: changed.map((f) => f.path), title: p.title, risk: p.risk, model: `${r.provider}:${r.model}`, previous: prev, version: newVersion, bump: kindOfBump, report: p };
}
