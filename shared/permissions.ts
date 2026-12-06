import type { Role } from "./types";

const RANK: Record<Role, number> = { USER: 0, ADMIN: 1, MASTER_ADMIN: 2 };
export const hasRole = (role: Role | undefined, min: Role) => !!role && RANK[role] >= RANK[min];

/**
 * Minimum role per /kensei command. Enforced server-side in the worker.
 * Anything that changes code, deploys, rolls back, or changes providers/limits is MASTER_ADMIN only.
 */
export const COMMAND_ROLES: Record<string, Role> = {
  help: "USER", status: "USER",
  "fast-mode": "USER", "balanced-mode": "USER", "advanced-mode": "USER",
  models: "ADMIN", router: "ADMIN", usage: "ADMIN", benchmark: "ADMIN", diagnose: "ADMIN",
  inspect: "ADMIN", improve: "ADMIN", "speed-up": "ADMIN", test: "ADMIN", audit: "ADMIN",
  security: "ADMIN", permissions: "ADMIN",
  optimize: "MASTER_ADMIN", "ultra-speed": "MASTER_ADMIN", fix: "MASTER_ADMIN", update: "MASTER_ADMIN",
  upgrade: "MASTER_ADMIN", approve: "MASTER_ADMIN", deploy: "MASTER_ADMIN", backup: "MASTER_ADMIN",
  rollback: "MASTER_ADMIN", providers: "MASTER_ADMIN", limits: "MASTER_ADMIN", fallback: "MASTER_ADMIN",
  notify: "MASTER_ADMIN",
  // Versioning & continuous improvement
  version: "USER", "next-version": "ADMIN", "release-notes": "ADMIN", "release-history": "ADMIN",
  "patch-update": "MASTER_ADMIN", "minor-update": "MASTER_ADMIN", "major-update": "MASTER_ADMIN",
  "update-all": "MASTER_ADMIN", "ultimate-update": "MASTER_ADMIN", "improve-everything": "MASTER_ADMIN",
  "ai-brain-upgrade": "MASTER_ADMIN", modernize: "MASTER_ADMIN",
  "fix-all": "MASTER_ADMIN", "fix-chat": "MASTER_ADMIN", "fix-api": "MASTER_ADMIN", "fix-login": "MASTER_ADMIN",
  "fix-buttons": "MASTER_ADMIN", "fix-settings": "MASTER_ADMIN", "fix-mobile": "MASTER_ADMIN", "fix-voice": "MASTER_ADMIN",
  "fix-upload": "MASTER_ADMIN", "fix-loading": "MASTER_ADMIN",
  "diagnose-all": "ADMIN", "full-diagnostic": "ADMIN", "security-scan": "ADMIN", "performance-test": "ADMIN",
};

/** Preset instructions for the code agent. Each one still produces a reviewed PR, never a direct deploy. */
export const PRESETS: Record<string, { bump: "patch" | "minor" | "major" | "auto"; instruction: string }> = {
  "fix-all": { bump: "patch", instruction: "Find and fix the most severe real bugs across chat, login, settings, navigation, buttons, API calls and loading states. Fix root causes." },
  "fix-chat": { bump: "patch", instruction: "Find and fix bugs in the chat flow: sending, streaming rendering, stop/cancel, regenerate, history persistence, error display." },
  "fix-api": { bump: "patch", instruction: "Find and fix bugs in API connections: worker endpoints, error handling, timeouts, retries, CORS, provider calls." },
  "fix-login": { bump: "patch", instruction: "Find and fix bugs in sign up, sign in, email verification, password reset and session refresh." },
  "fix-buttons": { bump: "patch", instruction: "Find buttons or controls that do nothing, are disabled incorrectly, or lack feedback, and fix them." },
  "fix-settings": { bump: "patch", instruction: "Find and fix bugs in the settings screen: response mode, model selection, API key add/change/delete/test." },
  "fix-mobile": { bump: "patch", instruction: "Fix mobile layout problems: viewport, safe areas, keyboard overlap, tap targets, overflow on small screens." },
  "fix-voice": { bump: "patch", instruction: "Find and fix bugs in voice input (browser speech recognition) and text-to-speech, with graceful fallback when unsupported." },
  "fix-upload": { bump: "patch", instruction: "Find and fix bugs in file/image attachment and upload handling, including size limits and error messages." },
  "fix-loading": { bump: "patch", instruction: "Fix loading problems: slow startup, missing spinners, stuck loading states, unhandled promise rejections." },
  "improve-everything": { bump: "auto", instruction: "Make the highest-impact, verifiable improvements across reliability, UX, speed and security. Prefer small safe changes." },
  "ai-brain-upgrade": { bump: "minor", instruction: "Improve answer quality through real system changes: better system prompt (Tagalog/English, coding, math, citing sources only when available), smarter context retention, better error recovery. Do not claim the model itself is smarter." },
  modernize: { bump: "minor", instruction: "Modernize the interface: cleaner layout, accessible contrast, responsive design, smooth but cheap animations. Keep all features working." },
  "update-all": { bump: "auto", instruction: "Scan the application and prepare a complete update: fix bugs, improve speed, mobile and security." },
  "ultimate-update": { bump: "auto", instruction: "Ultimate update: fix broken/unresponsive features (chat, login, settings, navigation, API), improve streaming speed, model selection, mobile/desktop layout, security, and voice/image/document features where present. Fix root causes; keep changes reviewable." },
};

export function parseCommand(input: string): { name: string; args: string[]; rest: string } | null {
  const m = input.trim().match(/^\/kensei(?:\s+(\S+))?(?:\s+([\s\S]*))?$/i);
  if (!m) return null;
  const name = (m[1] ?? "help").toLowerCase();
  const rest = (m[2] ?? "").trim();
  return { name, args: rest ? rest.split(/\s+/) : [], rest };
}

/** Rules for changing another user's role. Only the master can grant or revoke ADMIN. */
export function canChangeRole(actor: Role, targetCurrent: Role, targetNew: Role): boolean {
  if (targetCurrent === "MASTER_ADMIN" || targetNew === "MASTER_ADMIN") return false;
  return actor === "MASTER_ADMIN";
}
export function canDisableUser(actor: Role, target: Role): boolean {
  if (target === "MASTER_ADMIN") return false;
  if (target === "ADMIN") return actor === "MASTER_ADMIN";
  return hasRole(actor, "ADMIN");
}
