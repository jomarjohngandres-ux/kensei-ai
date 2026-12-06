# KENSEI AI Release Notes

## v4.0.0 — 2026-12-06 (major)

KENSEI AI ULTIMATE 4.0 — Ultra Speed engine, secure backend, and controlled self-improvement.

### Fixed
- The repository could not build: `index.html` loaded `/src/main.tsx` but no `src/` folder was committed. A complete, buildable app is now included.
- `package.json` pointed `main` at `electron/main.cjs`, which had been deleted.
- Two high-severity dependency advisories (`xlsx`, `image-size` via `pptxgenjs`) are resolved. Production `npm audit` reports 0 vulnerabilities.
- Router bug found by the new tests: a free fallback provider that wasn't used in any mode was never tried.

### New
- Cloudflare Worker backend (`worker/`) with streaming chat (SSE), an intelligent model router, provider failover, per-user rate limits and daily quotas.
- FAST / BALANCED / ADVANCED response modes. A model you pick yourself is never replaced silently.
- Supabase Auth: sign-up with email verification, sign-in, password reset, PKCE sessions.
- Master Administrator role, assigned by a database trigger only to the verified `jomarjohngandres@gmail.com`. That account can't be demoted, disabled or deleted.
- Admins can be added only by the Master Administrator.
- User API keys: add, change, delete and test them. Keys are encrypted with AES-256-GCM using a per-user derived key and are never returned to the browser.
- Admin dashboard (overview, users, releases, errors, audit log, command console) showing real data only.
- 60+ `/kensei` commands, all authorized server-side and audit-logged.
- Controlled AI code agent: proposes changes on a branch as a draft PR, gated by CI, master approval and a backup tag, with rollback.
- Automatic semantic versioning (patch/minor/major). Versions never reset or duplicate, and a release is tagged only after the live site is verified.
- Optional Gmail notifications through an OAuth refresh token (no passwords).
- CI: typecheck, 29 unit and integration tests, build, worker bundle, dependency audit, secret scan, and a check that no secrets appear in the frontend bundle.

### Not carried over
- On-device WebLLM, Studio (Word/Excel/PowerPoint), Humanizer and image generation from v0.3 are not included, because their source code was never committed to this repository. Their dependencies are kept; add the original `src/` files back to restore them.
