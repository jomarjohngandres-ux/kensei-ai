# Security Report — KENSEI AI 4.0.0

## Findings in the original repository
| # | Finding | Severity | Status |
|---|---|---|---|
| 1 | No backend. README advised typing API keys into the browser, which is unsafe for a shared deployment. | High | Fixed: keys are held on the Worker and encrypted |
| 2 | Production dependency advisories: `xlsx` (prototype pollution / ReDoS) and `image-size` (DoS) | High | Fixed: SheetJS 0.20.3 and an `image-size` 2.3 override. Audit: 0. |
| 3 | No authentication or roles | High | Fixed: Supabase Auth plus database-enforced roles |
| 4 | Master admin password shared in plain text in chat | High | Action required: **choose a different password** when signing up. It was never stored in code. |

## Controls in 4.0.0
- **Admin identity.** `MASTER_ADMIN` is assigned by a Postgres trigger only when the auth email matches the configured owner and `email_confirmed_at` is set. A second trigger blocks creating another master and demoting, disabling or deleting the master. These were tested in a rolled-back transaction: unverified → USER; verified → MASTER_ADMIN; demote, delete and fake master were all BLOCKED.
- **Server-side authorization.** The Worker checks every token with Supabase Auth and reads the role from the database. The role is never taken from the request. Unverified emails are rejected, and privileged roles require a verified email.
- **Command permissions.** There is a per-command role table (`shared/permissions.ts`). Denied attempts are audit-logged and can trigger a security alert email.
- **Database.** RLS is on for every table. The browser can read only its own profile row, and everything else goes through the Worker's service role. The stats functions can be run only by the service role.
- **User API keys.** AES-256-GCM with an HKDF per-user key, so a row copied to another account can't be decrypted. Only the last 4 characters are ever returned, and every query is scoped by user id. Both are covered by tests.
- **Code agent safety.** It can't edit `.github/`, `worker/wrangler.toml`, applied migrations or version numbers. It works only on new branches as draft PRs. Deploy requires master approval and green checks, and creates a backup tag first.
- **Deploy webhook.** HMAC-SHA256, verified with a constant-time comparison.
- **CORS.** An explicit allow-list; tested that an unknown origin gets no CORS headers.
- **CI.** Dependency audit, gitleaks secret scan, and a check that no secret-like strings appear in the built frontend.
- **Gmail.** OAuth refresh token as a Worker secret only, with no password or app password. Off by default.

## Residual risks and recommendations
- The per-minute rate limit is kept per Worker instance, so it's best-effort. The daily quota is enforced in the database. For strict limits, add Cloudflare Rate Limiting rules.
- Supabase's built-in email sender is heavily rate-limited; configure custom SMTP before launch.
- Turn on Supabase leaked-password protection and MFA for the master account (Dashboard → Authentication).
- Turn on Supabase point-in-time recovery (paid) or schedule `pg_dump` for database backups. `/kensei backup` tags code only.
