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

Filled in at the end of this pass.

## Deliberately not done, and why

Recorded here rather than quietly skipped, because "we didn't" and "it isn't worth it" are different statements.
