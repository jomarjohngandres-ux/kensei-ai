# Performance Report — KENSEI ULTRA SPEED (v4.0.0)

All numbers below were measured in this session. The Worker ran in Cloudflare's local runtime (`wrangler dev`) against the live Pollinations API.

## Five biggest bottlenecks found

| # | Bottleneck | Evidence | Fix |
|---|---|---|---|
| 1 | **The app couldn't run.** No `src/` folder, so `vite build` failed. | `index.html` loads a file that doesn't exist | Complete, buildable app plus backend |
| 2 | **A single free provider with no timeout or failover.** | Pollinations direct: first token 0.5–2.2 s normally, **one 43 s stall**, and **HTTP 429** after a few anonymous calls | Per-mode first-token timeout (10/20/45 s), circuit breaker (3 failures → 60 s cool-down), automatic failover before the first token, latency-aware routing |
| 3 | **Unbounded context on every request** | The whole history was uploaded each turn | Per-mode budgets (6k/16k/48k characters), trimmed in the browser and again on the server. Dropped messages are reported in the reply. |
| 4 | **Re-render and Markdown parse on every token** | A React state update per token, plus parsing the whole message each time | Tokens batched per animation frame, plain text while streaming, memoized Markdown after. IndexedDB writes debounced to 400 ms. |
| 5 | **Heavy startup and precache** | The old PWA allowed precaching files up to 8 MB (WebLLM) | Code splitting with lazy Settings and Admin, about 131 KB gzipped of JS on first load (index 7 KB, React 45 KB, Supabase 55 KB, Markdown 24 KB), 446 KB total precache, `version.json` never cached |

## Measured results (through the Worker, live AI)
| Test | First visible token | Complete |
|---|---|---|
| curl → Worker → Pollinations (fast mode, Tagalog) | 1,356 ms | 1,532 ms |
| Browser UI → Worker → Pollinations (balanced) | 1,619 ms | 2.0 s |
| Worker time to response headers (streaming starts) | — | 27 ms |
| Database round trip (benchmark command, local mock) | — | 1 ms |

Repeat `/kensei benchmark` after deploying to get production numbers. Results are saved and feed the router's latency estimates.

## Other optimizations
- Settings cached for 30 s and auth lookups cached for 30 s per Worker instance. Dashboard and router stats are computed in one SQL function call (`kensei_model_stats`, `kensei_overview`) using indexes on `created_at`, `user_id` and `(provider, model, created_at)`.
- Usage logging runs after the response is sent (`ctx.waitUntil`), so it adds no delay.
- Duplicate requests are blocked (request-id claim → HTTP 409) and the send button is guarded. Stop cancels the upstream AI request.
- The client retries once after a network failure before the first token. It shows an offline message, and reasoning-only stream chunks are ignored.
- Preconnect to Supabase, and model lists cached for 10 minutes.

## Recommendation
Adding one fast platform key (Groq or Gemini free tier) and making it first in `fast` mode is the single highest-impact change still open. Pollinations' anonymous tier rate-limits quickly.
