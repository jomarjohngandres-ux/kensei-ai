import type { Env } from "./env";
import { DB, getSetting } from "./db";

let tokenCache: { token: string; exp: number } | null = null;
const lastSent = new Map<string, number>();

export function gmailConfigured(env: Env) { return !!(env.GMAIL_CLIENT_ID && env.GMAIL_CLIENT_SECRET && env.GMAIL_REFRESH_TOKEN); }

async function accessToken(env: Env): Promise<string> {
  if (tokenCache && Date.now() < tokenCache.exp) return tokenCache.token;
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env.GMAIL_CLIENT_ID!, client_secret: env.GMAIL_CLIENT_SECRET!, refresh_token: env.GMAIL_REFRESH_TOKEN!, grant_type: "refresh_token" }),
  });
  if (!r.ok) throw new Error(`gmail token: ${r.status}`);
  const j: any = await r.json();
  tokenCache = { token: j.access_token, exp: Date.now() + (j.expires_in - 60) * 1000 };
  return j.access_token;
}

/**
 * Sends a notification to the master admin ONLY if Gmail OAuth secrets are configured AND the event
 * is enabled in app_settings.notifications. Same event type is throttled to once per 10 minutes
 * (except deployments).
 */
export async function notify(env: Env, db: DB, event: string, subject: string, body: string): Promise<"sent" | "skipped" | "failed"> {
  if (!gmailConfigured(env)) return "skipped";
  const prefs = await getSetting(db, "notifications", { enabled: false, events: [] as string[] });
  if (!prefs.enabled || !prefs.events.includes(event)) return "skipped";
  const throttle = event.startsWith("deploy") ? 0 : 600_000;
  if (Date.now() - (lastSent.get(event) ?? 0) < throttle) return "skipped";
  lastSent.set(event, Date.now());
  try {
    const raw = [
      `To: ${env.MASTER_ADMIN_EMAIL}`, `From: ${env.MASTER_ADMIN_EMAIL}`,
      `Subject: =?UTF-8?B?${b64u(`[KENSEI AI] ${subject}`)}?=`, "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=UTF-8", "", body,
    ].join("\r\n");
    const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method: "POST", headers: { authorization: `Bearer ${await accessToken(env)}`, "content-type": "application/json" },
      body: JSON.stringify({ raw: b64u(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") }),
    });
    return r.ok ? "sent" : "failed";
  } catch { return "failed"; }
}
function b64u(s: string) { return btoa(unescape(encodeURIComponent(s))); }
