# KENSEI AI 4.0 — Your Intelligence. Your World.

**v4.0 architecture:** React PWA (GitHub Pages) → Cloudflare Worker (`worker/`) → AI providers, with Supabase for auth and the database.
Start with [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). See also [CONFIGURATION](docs/CONFIGURATION.md), [SECURITY](docs/SECURITY_REPORT.md), [PERFORMANCE](docs/PERFORMANCE_REPORT.md) and [RELEASE_NOTES](RELEASE_NOTES.md).

```bash
npm ci
npm run check        # typecheck + tests + build
npm run dev          # frontend (set VITE_API_BASE)
npm run worker:dev   # backend
```
Type `/kensei help` in chat to list the commands available to your role.

---
## Legacy notes (v0.3)

Local-first AI chat PWA. React + TypeScript + Vite, WebLLM (on-device inference via WebGPU), IndexedDB, service worker.

## Run
    npm install
    npm run dev          # http://localhost:5173
    npm run build && npm run preview

## Use
- Models → Download a model (one-time, cached; then works fully offline).
- Settings → Mode: Automatic (online when connected, falls back to the loaded local model), Online, or Offline.
- Online default: Pollinations' keyless OpenAI-compatible endpoint (free, may change/limit). Any OpenAI-compatible URL + optional key works.
- "Web" toggle: fetches real Wikipedia results and passes verified links to the model. It is not full web/news search.

## Install
- PWA: deploy, open in Chrome/Edge, "Install app" (Android and Windows).
- Free hosting: Cloudflare Pages or GitHub Pages (build command `npm run build`, output `dist`).
- Android APK (Capacitor): 
      npm i @capacitor/core @capacitor/cli @capacitor/android
      npx cap init "Kensei Chat" com.kensei.chat --web-dir dist
      npm run build && npx cap add android && npx cap sync && npx cap open android   # Build > Build APK in Android Studio
  Note: WebGPU in Android WebView is inconsistent; the PWA in Chrome (Android 12+) is the most reliable route for local models.

## Features (v0.2)
Chat (stream/stop/regenerate/edit/pin/rename/archive/search/export/import), offline + online + automatic AI, image attach/camera/gallery with albums, viewer, download, share, vision (online, or offline with the Phi-3.5 Vision model), keyless image generation, text-file attachments, voice input (browser speech API), Wikipedia research with real links, splash, onboarding, themes/fonts/compact/animations, optional sync to your own URL.

## Limits
- Local models need WebGPU, 0.4-3.9 GB download and 2-8 GB free RAM; small models are weaker and know nothing current.
- Engine is WebLLM only (no llama.cpp/ONNX). Research is Wikipedia, not full web/news search.
- Image generation, the default online chat, and speech recognition rely on third-party/browser services that may change or be unavailable offline.
- Sync needs an endpoint you host. API keys typed in Settings stay on-device; for shared deployments, proxy through your own backend.
- Verify model IDs against `webllm.prebuiltAppConfig.model_list` for your installed version. Not yet tested on devices.

## Studio (v0.3)
Word, Excel, PowerPoint, webpage, script, thumbnail and voice-over tools. The active AI (online or local) returns structured JSON/HTML; the files are built in your browser (docx, SheetJS, pptxgenjs). Small local models often produce invalid JSON; use a larger model or online mode. Voice over uses the device speech engine (play only, no audio file export). Default theme is true black; change background/accent in Settings.

## Get downloadable apps (Android APK, Windows, macOS, Linux)
1. Push this folder to a GitHub repo.
2. GitHub > Actions > "Build apps" > Run workflow (or push a tag like `v1.0.0`).
3. When it finishes, open the repo's Releases page (tagged builds) or the run's Artifacts: KenseiChat-android.apk, .exe, .dmg, .AppImage. That page is your download link.
Notes: APK is debug-signed (allow unknown sources). macOS/Windows builds are unsigned (OS warnings). iOS cannot be built here: needs a Mac, Xcode and an Apple Developer account; on iPhone use Safari > Share > Add to Home Screen.

## Humanizer
Rewrites pasted AI text in Formal, Professional, Casual, Critical, Simple words, Student or Teacher voice (Light/Medium/Heavy), using the active AI. The built-in detector is an offline, English-only heuristic (sentence variety, stock phrases, contractions, openers, em-dashes): an estimate, not proof.
