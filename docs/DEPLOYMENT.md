# Deploying KENSEI AI 4.0

The frontend runs on GitHub Pages and the backend on Cloudflare Workers. The database and auth run on Supabase (project `kensei-ai`, ref `nnmsgelytgvvcjvnzznj`, Singapore region). The schema is already applied.

## 1. Supabase (one time)
1. Dashboard → Authentication → URL Configuration:
   - Site URL: `https://jomarjohngandres-ux.github.io/kensei-ai/`
   - Redirect URLs: add the same URL and `http://localhost:5173/`.
2. Authentication → Providers → Email: keep **Confirm email** ON.
3. Project Settings → API: copy the **service_role** key. It's needed for step 2 and must never be put in the frontend.
4. Optional: Authentication → Emails → configure custom SMTP. The built-in sender is heavily rate-limited.
5. Sign up in the app as `jomarjohngandres@gmail.com` and click the verification email. The database then assigns `MASTER_ADMIN` automatically.

## 2. Cloudflare Worker (backend)

### Recommended: deploy from GitHub Actions (no local tools)
1. Cloudflare dashboard → Workers & Pages: open it once so your `workers.dev` subdomain exists.
2. Cloudflare → My Profile → API Tokens → Create Token → template **Edit Cloudflare Workers**. Copy the token and your Account ID.
3. GitHub → repo Settings → Secrets and variables → Actions → New repository secret:
   - `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`
   - `SUPABASE_SERVICE_ROLE_KEY` (Supabase → Project Settings → API keys → service_role / secret key)
   - `KEY_ENCRYPTION_SECRET` and `DEPLOY_HOOK_SECRET` (random; generate once, never rotate the encryption secret)
   - Optional: `KENSEI_GITHUB_TOKEN` (the code agent's PAT, synced to the Worker as `GITHUB_TOKEN`), Gmail OAuth secrets, platform AI keys (`GROQ_API_KEY`, `GEMINI_API_KEY`, ...)
4. Variables tab: `DEPLOY_WORKER` = `true`.
5. Actions → Deploy → Run workflow. The Worker deploys, its secrets sync, it is health-checked, and the site is rebuilt pointing at it.

Without any AI keys, chat uses the free keyless Pollinations provider.

### Manual alternative (wrangler on your computer)
```bash
npm ci
npx wrangler login
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY --config worker/wrangler.toml
npx wrangler secret put KEY_ENCRYPTION_SECRET --config worker/wrangler.toml   # openssl rand -base64 48
npx wrangler secret put DEPLOY_HOOK_SECRET --config worker/wrangler.toml      # openssl rand -hex 32
npx wrangler secret put GITHUB_TOKEN --config worker/wrangler.toml            # see below
npm run worker:deploy
```
Note the URL it prints, e.g. `https://kensei-ai-api.<your-subdomain>.workers.dev`.

GITHUB_TOKEN: create a fine-grained personal access token limited to `jomarjohngandres-ux/kensei-ai` with Contents (read/write), Pull requests (read/write) and Actions (read/write).

Optional platform AI keys (you pay for these; users can bring their own instead): `GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `DEEPSEEK_API_KEY`, `MISTRAL_API_KEY`, `TOGETHER_API_KEY`.

**Important:** never rotate `KEY_ENCRYPTION_SECRET` without re-encrypting keys. Changing it makes every saved user key unreadable.

## 3. GitHub
1. Settings → Pages → Source: **GitHub Actions**.
2. Settings → Secrets and variables → Actions:
   - Variable `KENSEI_API_BASE` = your Worker URL (no trailing slash)
   - Secret `DEPLOY_HOOK_SECRET` = same value as the Worker secret
   - Optional, to deploy the Worker from CI: variable `DEPLOY_WORKER=true`, plus secrets `CLOUDFLARE_API_TOKEN` (Workers edit) and `CLOUDFLARE_ACCOUNT_ID`
3. Settings → Branches → protect `main`: require the `typecheck-test-build` and `security-audit` checks.

## 4. Release flow
1. Merge to `main`.
2. The deploy workflow runs CI, builds and deploys Pages (and the Worker if enabled).
3. It polls the live `/version.json` until it reports the new commit.
4. It tags `v<version>`, skipping the tag if it already exists.
5. It calls the signed `/api/hooks/deploy` webhook, which records the release and sends Gmail if enabled.

If verification fails, nothing is tagged and the release is marked failed.

To roll back, run `/kensei rollback <tag>`. It redeploys that tag right away and opens a PR so `main` matches the restored version.
