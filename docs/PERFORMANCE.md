# Performance

Every number in this file comes from `node scripts/perf-audit.mjs` against the built artifact, or from the live API
with `--api`. Nothing here is estimated. Re-run it after any change; if a claim is not in this table, it is not a
claim.

Re-run: `npm run build --workspace=@createsphere/web && node scripts/perf-audit.mjs --api`

## Baseline — before any optimisation

Measured against the build of `4bc9167` (the commit merged to `main`).

| Area | Measurement | Baseline |
| --- | --- | --- |
| **Initial JS** (blocking first paint) | 1 chunk, all static imports | **706.9 kB raw / 219.1 kB gzip / 185.7 kB brotli** |
| **Lazy route chunks** | 33 files, loaded after first paint | 165.3 kB raw / 63.2 kB gzip |
| **CSS files** | on disk | **0** — MUI styles are emotion, built at runtime and carried inside the JS |
| **Fonts** | Inter 400–800 via `fonts.googleapis.com` | 2 third-party origins, **1 render-blocking stylesheet**, then a second origin for the `.woff2` |
| **Images in artifact** | photos, icons | **0** (icons are inline SVG in the JS) |
| **Preloads / modulepreloads** | `<link rel=preload>` | **none** |
| **Third-party origins before app JS** | DNS + TLS + request | `fonts.googleapis.com`, `fonts.gstatic.com` |
| **HTML** | raw / gzip | 0.8 kB / 0.4 kB |
| **API caching** | `Cache-Control` on public GETs | **`no-store` on every endpoint** — 7 of 7 sampled |
| **API payloads** | feed 20 posts | 14.7 kB raw / 2.5 kB gzip |
| **API payloads** | communities 20 | 7.1 kB raw / 1.3 kB gzip |
| **Search** | one query, all content types | 0.7 kB raw |
| **`/openapi`** | 93 routes described | 23.6 kB raw / 1.4 kB gzip |
| **Identifying headers** | `X-Powered-By` | absent already |
| **DB writes per post** | measured earlier (`CAPACITY.md` §1a) | 12 writes / 21 statements |

### What the baseline says is actually wrong

1. **The landing page downloads 219 kB gzipped to show four cards and two buttons.** The bundle contains the
   authenticated shell, the login and registration forms, and their MUI dependencies, because all three are imported
   eagerly by `App.tsx`. A visitor who never signs in pays for all of it.
2. **A render-blocking request chain from two third-party origins** for a font, before a single pixel is drawn.
   `fonts.googleapis.com` (CSS) → `fonts.gstatic.com` (woff2) cannot start until the first hop finishes.
3. **Every API response is `no-store`,** so a returning user re-downloads lists that change once a week. There is no
   `ETag`, so not even a conditional request is possible.
4. **No static-asset caching policy in the repository.** Vite content-hashes filenames, which permits `immutable`,
   but nothing says so; the deployed default is Cloudflare's, not ours.
5. **No service worker.** A repeat visit re-fetches the HTML, the entry chunk and the font, even when nothing changed.

## After

Same commands, same machine, after the pass.

| Area | Before | After | Change |
| --- | --- | --- | --- |
| **Initial JS** (raw) | 706.9 kB | 377.3 kB | **−46.6%** |
| **Initial JS** (gzip) | 219.1 kB | 122.0 kB | **−44.3%** |
| **Initial JS** (brotli) | 185.7 kB | 106.7 kB | **−42.5%** |
| **Initial JS** (files) | 1 | 3 (`index`, `vendor-react`, `vendor-query`) | +2 requests, split for cache stability |
| **Lazy route chunks** | 33 files / 63.2 kB gz | 49 files / 169.4 kB gz | grown — the shell, both auth forms and framer-motion moved here |
| **CSS on disk** | 0 | 1 file, 1.0 kB raw / 0.34 kB gz | +0.34 kB gz, replacing a render-blocking third-party stylesheet |
| **Fonts** | Google Fonts, 2 origins, 5 weights, blocking chain | 1 self-hosted variable `woff2`, 49.1 kB, preloaded, `swap` | **2 → 0 third-party origins** |
| **Preloads** | 0 | 3 (entry chunks) + 1 font | LCP path discoverable without waiting for the stylesheet |
| **Third-party origins** | 2 | **0** | no DNS or TLS to a third party before first paint |
| **API: cacheable public GETs** | 0 of 7 | 5 of 7 (`communities`, `courses`, `resources`, `search`, `feed`, `openapi`) | `public, max-age=0, stale-while-revalidate=30` + `ETag` |
| **API: conditional GET** | impossible (no validator) | **304, 0 bytes** | verified on six endpoints |
| **API: revalidation bytes** | full body every time | `/openapi` 23.6 kB → **0**, `/feed` 14.9 kB → **0**, `/communities` 7.1 kB → **0** | body sent only when it changed |
| **API: private/personal** | `no-store` | `no-store` (unchanged) | deliberately not cached |
| **Static assets** | no policy in the repo | `/assets/*` → `max-age=31536000, immutable`; `index.html` → `max-age=0, must-revalidate` | repeat visits and deploys both correct |
| **Service worker** | none | shell precache (7 files) + cache-first hashed assets + offline shell | **repeat visit: ~0 static requests** |
| **Repeat visit (static)** | HTML + 219 kB JS + font, re-fetched | **0 requests** — served from cache | the visit that repeats is the one that costs nothing |
| **Repeat visit (API)** | full bodies | 304s with empty bodies | ~0 bytes when nothing changed |
| **After a deploy** | whole 219 kB entry re-downloaded | 65.6 kB gz (`index-*.js` only) | **−70%**; vendor hashes verified stable across an app-code edit |

### How the numbers were produced

- `node scripts/perf-audit.mjs` for every size in the table. It walks the built ESM import graph, so "initial"
  means "must arrive before first paint", not "files that happen to exist".
- `node scripts/e2e/e2e-caching.mjs` (29 checks) for 304s, validator stability, and the private/public split —
  over real HTTP against a real Worker and D1, not against mocks.
- `node scripts/sw-test.mjs` (9 checks) for the service worker, run against a stubbed cache and network, because
  an unexercised service worker is a guess.
- The deploy-invalidation figure is a direct experiment: build, edit a heading, rebuild, diff the vendor hashes.

### What changed, and the reasoning that mattered

1. **Only the landing page is eager.** The entry chunk had been carrying the sign-in form, the sign-up form and the
   authenticated shell. Moving them behind `lazy()` took initial JS from 219 to 154 kB gz.
2. **The landing animation is CSS, not framer-motion.** ~35 kB gzipped of animation runtime to animate five
   elements once with fixed values. Same motion, same timings, same stagger — and it can honour
   `prefers-reduced-motion`, which the JS version did not.
3. **`manualChunks` for React and react-query only.** A first attempt that also split MUI made initial JS *worse*
   (118 → 176 kB, +49%): a manual rule overrides Rollup's analysis and hoisted MUI components reachable only from
   lazy routes into the eager chunk. Kept in the config as a comment so it is not re-attempted.
4. **Fonts self-hosted.** The only third-party origins in the app, and the only render-blocking request chain.
   One variable file covers five weights.
5. **Safe caching, not aggressive caching.** `max-age=0` + `stale-while-revalidate` + `ETag` means revalidation
   costs no perceived latency and no bandwidth, without letting a member see a stale list of their own communities.
   The public/private decision lives in the response helper and keys off the presence of a session cookie, so a
   route cannot opt into sharing personalised data by accident.

## Still not optimised, and why

| Item | Why not | What it would take |
| --- | --- | --- |
| **First paint still needs 122 kB gz of JS** | The app is client-rendered; the shell must parse before anything paints. This is the largest remaining lever. | Prerender the landing page and the marketing routes to static HTML at build time (SSG). No runtime cost, but it is a build-architecture change and needs care with the router and auth bootstrap. |
| **MUI + emotion inside the initial chunk** | Roughly half of the remaining bytes. Replacing componentry would change the design and touch 23 pages. | Not worth it for this product; noted rather than pretended. |
| **No `srcset` for post images** | Uploads are already re-encoded to 2048px WebP with EXIF stripped, served `immutable`, and rendered with `loading="lazy"`, `decoding="async"` and a fixed aspect box. Resized variants would need either Cloudflare Images (paid) or multi-variant uploads (a schema and pipeline change). | Upload-time variant generation in the browser (480/800/1280) plus a `variants` table, then `srcset`. Genuinely worthwhile once media volume matters. |
| **No RUM / real-device numbers** | Every figure here is artifact-based. There is no analytics, deliberately. | PostHog free tier, or spot-check with Lighthouse on the deployed origin once it exists. |
| **`/posts/:id` and comment pages not cached** | They mix public content with per-viewer state (reactions, moderation). Getting that wrong is a data-stability bug, not a slow page. | A split response: public content cached, viewer state fetched separately. |
| **Feed payload (14.9 kB / 20 posts)** | Trimming `body` would change what the client can render — the card shows the author's own words. | Server-side excerpting, which changes the API contract. |
| **Isolate microcache limited to `/openapi`** | Endpoints respond in 5–16 ms; D1 reads are not the bottleneck, and every additional cache is a new way to show someone stale data. | Revisit if the read quota ever binds. |
| **Compression** | Nothing to do: Cloudflare compresses at the edge, and this file reports brotli sizes rather than pretending gzip is the whole story. | — |
