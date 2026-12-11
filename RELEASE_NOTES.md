# KENSEI AI Release Notes

## v4.0.2 — 2026-12-11 (patch)

One-click backend deployment from GitHub Actions. App code, API contracts and data are unchanged.

### New
- The Deploy workflow now deploys the Cloudflare Worker first, uploads its secrets from GitHub encrypted secrets (only the ones you set), and health-checks `/api/health`.
- The site is then built against the deployed Worker URL automatically. `KENSEI_API_BASE` is only needed for a custom domain.
- The workflow stops with a clear error naming any missing required secret.

### Fixed
- The live site was built without a backend URL, so chat, sign-in features and `/kensei` commands could not reach the API.

## v4.0.1 — 2026-12-06 (patch)

Minimal pure black UI redesign. Backend, API contracts, authentication and stored data are unchanged.

### New
- Pure black theme (#000 / #0A0A0A / #111 cards / #252525 borders, white primary buttons). No neon, gradients or glow effects.
- Sidebar navigation: Home, Explore Models, Image Studio, Voice Assistant, Library, Settings, Dashboard, Recent Chats (with Clear All) and a user profile menu.
- Top bar with a model selector (Auto Fast/Balanced/Advanced or a pinned model) and a live backend status indicator.
- Welcome screen with quick actions: Ask Anything, Create Images, Write Code, Study Assistant, Voice Assistant.
- Chat: copy and regenerate buttons, file and image attachments (text/code files are sent to the model; images are shown but the backend has no vision input yet), voice input.
- Explore Models page, Image Studio (keyless Pollinations image generation with a local gallery), Voice Assistant (speech in, spoken answers out), Library (search chats and images), Dashboard (personal usage; admin panel for admins).
- Monochrome K logo and app icon.
- Responsive layout with a slide-out menu on phones and tablets.

### Fixed
- The final reply metadata (timing, "stopped") could be saved to history before it rendered.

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
