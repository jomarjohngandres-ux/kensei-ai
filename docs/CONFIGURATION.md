# Configuration

| Where | Name | Purpose |
|---|---|---|
| Worker var | `SUPABASE_URL`, `ALLOWED_ORIGINS`, `APP_URL`, `GITHUB_REPO`, `MASTER_ADMIN_EMAIL` | Set in `worker/wrangler.toml`. `ALLOWED_ORIGINS` is the CORS allow-list. |
| Worker secret | `SUPABASE_SERVICE_ROLE_KEY` | Server-only database access |
| Worker secret | `KEY_ENCRYPTION_SECRET` | Encrypts user API keys (at least 32 characters) |
| Worker secret | `DEPLOY_HOOK_SECRET` | HMAC for the deploy webhook |
| Worker secret | `GITHUB_TOKEN` | Agent, deploy, backup and rollback commands |
| Worker secret | `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN` | Optional notifications |
| Worker secret | `*_API_KEY` | Optional platform AI keys |
| GitHub variable | `KENSEI_API_BASE` | Worker URL, injected into the frontend build |
| Frontend (public) | Supabase URL and publishable key | In `src/lib/config.ts`. These are safe to be public because database rules protect the data. |

## Routing (changed live, no redeploy)
- `/kensei router` shows the routing for each mode.
- `/kensei router set fast groq:<model>,pollinations:openai-fast` sets the order for a mode. Use model ids exactly as listed under Settings → Model for that provider (fetched live).
- `/kensei fallback set pollinations,groq` sets the providers allowed as fallbacks.
- `/kensei limits set rpm 30` and `/kensei limits set daily 300` change the per-user limits.

Recommended setup: add a free-tier Groq or Gemini key as a platform key, put it first in the `fast` mode, and keep Pollinations as the fallback. The anonymous Pollinations tier returned HTTP 429 after a few requests in testing.

## Gmail notifications
1. In Google Cloud Console, create an OAuth client (type: Web) and enable the Gmail API.
2. Use the OAuth Playground with your own client and the scope `https://www.googleapis.com/auth/gmail.send`, signed in as `jomarjohngandres@gmail.com`. Exchange the code for a refresh token.
3. Set the three `GMAIL_*` Worker secrets.
4. Run `/kensei notify test`, then `/kensei notify on`.

Events: `deploy_success`, `deploy_failed`, `critical_error`, `security_alert`, `release_available`, `backend_outage`, `admin_action`. Each event type sends at most one email every 10 minutes, except deploys.

## Administrators
- Only the Master Administrator can grant admin, using `/kensei permissions grant user@example.com` or Admin → Users. The person must have signed up and verified their email first.
- Admins can view analytics and manage normal users. They can't deploy, change code, routing, limits or providers, or affect the master account.
