# Roadmap — every action between here and launch

One file, hierarchical, status-marked. It answers four questions without you having to read code:
**what is done, what is next, what is blocked, what is broken.**

Measured from the repository, not from memory:

| Metric | Count |
|---|---|
| API routes | 93 |
| OpenAPI operations | 86 |
| Web pages | 23 |
| Migrations | 19 |
| Tables | 83 |
| Unit tests | 79 |
| E2E checks (synthetic auth + real HTTP) | 132 |
| Docs | 13 |
| Unresolved issues | 17 (see §W) |
| Tracked items | **429** — 214 done · 177 pending · 1 next · 17 partial · 17 blocked on you · 3 decisions · 5 rejected |

Run `npm run stats` after any big change; it regenerates the numbers above so this table cannot quietly rot.
Cross-check against the running Worker: `/api/v1/openapi` reports 80 paths / 86 operations, generated from the
router itself — so the route table is verified from both directions.

---

## How to read this

**Four levels of granularity:**

```
CLASS   §A  Foundations          ← the top-level category
 EPIC   FND-02  Continuous integration
  TASK  FND-02.3  Add a Playwright job to CI
   STEP  FND-02.3.a  Create playwright.config.ts with a webServer block
```

**Status legend**

| Mark | Meaning |
|---|---|
| `[x]` | Done, and verified by a test, a curl, or a grep |
| `[>]` | Next up — actively the current work |
| `[ ]` | Not started |
| `[~]` | Partially done; the note says exactly what is missing |
| `[!]` | **Blocked on you** (decision, credential, or account action) |
| `[?]` | Needs a decision before it can start |
| `[-]` | Deliberately not doing; reason given |

**Rule for keeping this file honest:** an item is `[x]` only if something *fails* when it breaks — a test, the
portability audit, CI, or a written verification step. Work that "seems fine" is `[~]`.

---

## NOW — the next actions, in order

Latest pass: the integration suites moved into the repo and into CI, search gained the other three content types,
an accessibility gate, and a moderation badge with a failing test fixed twice before it passed.

1. `[>]` **FND-02.4** Playwright, so canvas, motion and focus order stop being the untested layer.
2. `[ ]` **WEB-03.2** The manual keyboard pass in `docs/A11Y.md` — ten minutes, finds more than the linter.
3. `[ ]` **SEC-05.2** Turnstile on signup once keys exist.
4. `[ ]` **DEP-05.1** `wrangler.toml` staging and production blocks.
5. `[ ]` **LEG-01.6** Legal review of the privacy policy.
6. `[ ]` **ADM-02.2** Ledger viewer, so a member can see where their XP came from.
7. `[ ]` **MOD-04.4** Report triage filters (oldest first, by type).
8. `[ ]` **LEA-03.2** Course progress bar on the courses index.

**Blocked on you (cannot start without):** domain (§DEP-01), D1 id (§DEP-02), R2 bucket confirm (§DEP-03),
`SESSION_SECRET` (§DEP-04), Turnstile keys (§TRU-01).

---

## Gate tracker

| Gate | Name | State | Blocking |
|---|---|---|---|
| G0 | Deploy | `[!]` blocked on credentials | Everything downstream |
| G1 | Harden | `[ ]` not started | Beta |
| G2 | Close the loop | `[~]` 60% — APIs done, three UIs missing | Beta quality |
| G3 | Closed beta | `[ ]` | Monetisation decision |

---

# §A — Foundations & tooling

**FND-01 Monorepo skeleton** — `[x]`
- `[x]` 01.1 npm workspaces: `apps/web`, `services/api`, `packages/*`
- `[x]` 01.2 `tsconfig.base.json` with strict mode, project references
- `[x]` 01.3 Shared packages: `types`, `validation`, `api-client`, `ui`, `game-engine`, `shared-config`
- `[x]` 01.4 `.gitignore`, `.env.example`
- `[ ]` 01.5 Single `npm run dev` that starts API + web together (concurrently), so local setup is one command
- `[ ]` 01.6 `npm run reset:local` that drops and re-applies local migrations + seed

**FND-02 Continuous integration** — `[x]` (unit + integration + three audits)
- `[x]` 02.1 `.github/workflows/ci.yml`: install → audit → typecheck → test → build → migrate → seed idempotency
- `[x]` 02.2 Portability audit runs as a CI gate, and so does the accessibility audit
- `[x]` 02.2b **`integration` job**: boots a real Worker on a real D1 and runs nine suites (170 checks)
- `[x]` 02.2c The suites live in `scripts/e2e/` and resolve their own paths — laptops and runners agree
- `[ ]` 02.3.a Create `playwright.config.ts` with a `webServer` block for API + web
- `[ ]` 02.3.b First smoke spec: landing loads, login renders
- `[ ]` 02.3.c Upload traces on failure
- `[ ]` 02.4 `npm audit --omit=dev` as a non-blocking report, blocking on critical
- `[ ]` 02.5 Deploy job behind manual approval (never on push to main)
- `[ ]` 02.6 `npm audit` gate: report everything, block on critical

**FND-03 Portability audit** — `[x]`
- `[x]` 03.0b `npm run audit:sql` compiles all 314 static statements against the real schema in CI
- `[x]` 03.1 Detects direct D1 outside `lib/db.ts` — **fails CI**
- `[x]` 03.2 Detects R2 access outside `lib/storage.ts` — **fails CI**, proven by deliberate violation
- `[x]` 03.3 Reports KV, Queues, AI, Durable Objects, Workers-only APIs, `CF-Connecting-IP`
- `[ ]` 03.4.1 Add an `email` probe once a provider exists; seam at `lib/email.ts`
- `[ ]` 03.4.2 Add a `cron` probe so scheduled work stays in one file
- `[ ]` 03.5 Print a "lines to reimplement to leave Cloudflare" figure per seam

**FND-04 Local development** — `[x]`
- `[x]` 04.1 Miniflare-simulated D1 + R2 via `wrangler dev --local`
- `[x]` 04.2 Vite proxy `/api` → `127.0.0.1:8787`
- `[x]` 04.3 Seed loader (`scripts/seed.sql`, 18 inserts) with idempotency check
- `[ ]` 04.4 Document `DELETE FROM rate_limits` before repeated e2e runs (currently tribal knowledge)
- `[ ]` 04.5 Wrangler 3 → 4 upgrade (3.114 warns on every start)

**FND-05 Configuration** — `[~]`
- `[x]` 05.1 `Env` type covers D1, R2, session, WebAuthn, CORS, ceilings
- `[x]` 05.2 Production **throws** without `WEBAUTHN_RP_ID` / `WEBAUTHN_ORIGIN`
- `[ ]` 05.3 Validate config at boot and fail with one readable message listing every missing var
- `[ ]` 05.4 Reject placeholder `database_id` in production mode explicitly

---

# §B — Identity, sessions, recovery

**IDN-01 Passkeys** — `[x]`
- `[x]` 01.1 Registration + authentication ceremonies (`@simplewebauthn/server`)
- `[x]` 01.2 Challenge persistence with single use and expiry
- `[x]` 01.3 Signature counter tracking and replay rejection
- `[x]` 01.4 List and delete credentials
- `[x]` 01.5 RP ID + origin derived in dev, mandatory in production
- `[x]` 01.6 18 e2e checks with a synthetic authenticator
- `[ ]` 01.7 Attestation verification — `[-]` deliberately off (attestation is unverifiable for self-hosted free
  passkeys; documented as an accepted risk)
- `[ ]` 01.8 Test on physical devices: Face ID, Windows Hello, Android — **cannot be done from here**

**IDN-02 Passwords** — `[x]`
- `[x]` 02.1 Register, login, change password; scrypt cost tuned and documented
- `[x]` 02.2 Constant-time comparison; identical responses for unknown user and wrong password
- `[ ]` 02.3 Password reset by email — needs §EML-01
- `[ ]` 02.4 Breached-password check against a free k-anonymity range API (HIBP Pwned Passwords is free, no key)

**IDN-03 Sessions** — `[x]`
- `[x]` 03.1 HttpOnly, SameSite=Lax cookie; rotation on privilege change
- `[x]` 03.2 Device list + revoke one / revoke all
- `[x]` 03.3 Scope-limited recovery session (cannot browse, only recover)
- `[x]` 03.4 Server-side session table, so logout is real, not client-side
- `[ ]` 03.5 Idle timeout + absolute lifetime, configurable per env

**IDN-04 Account recovery** — `[x]`
- `[x]` 04.1 10 single-use recovery codes, hashed at rest, shown once
- `[x]` 04.2 Redeem → time-boxed elevated session → re-register a passkey
- `[x]` 04.3 Regenerate codes (invalidates old set)
- `[x]` 04.4 21 e2e checks, including reuse rejection and scope enforcement
- `[ ]` 04.5 Email-based recovery as a convenience path, **never the only path**

**IDN-05 Rate limiting & lockout** — `[~]`
- `[x]` 05.1 Per-IP + per-account buckets in D1, failing open
- `[x]` 05.2 Dedicated bucket for uploads
- `[ ]` 05.3.1 Progressive lockout after N failed logins per account
- `[ ]` 05.3.2 Notify the account owner on lockout (in-app first)

---

# §C — Communities & social core

**COM-01 Communities** — `[x]`
- `[x]` 01.1 Create, read, update; slug uniqueness; soft delete
- `[x]` 01.2 Public communities and **private groups** with membership enforcement
- `[x]` 01.3 Join policies: open, request, invite
- `[x]` 01.4 Roles: owner, moderator, member — enforced server-side
- `[x]` 01.5 Member list with keyset pagination
- `[x]` 01.6 Moderation queue for pending communities (admin side `[x]`, creation side gated `[x]`)

**COM-02 Feed** — `[x]`
- `[x]` 02.1 Keyset pagination, `LIMIT` capped, no offset drift
- `[x]` 02.2 "For you" ranking weighted by the member's onboarding interests — deterministic, no ML
- `[x]` 02.3 "Latest" ordering
- `[x]` 02.4 Community-scoped feed with private-group access checks
- `[ ]` 02.5 Cache catalogue-style feed responses at the edge where they are not personalised

**COM-03 Posts** — `[~]`
- `[x]` 03.1 Create; **edit and delete added this pass** (author or community moderator, audited)
- `[x]` 03.2 Trust-gated `pending_review` for new/low-reputation authors
- `[x]` 03.3.a Accept `mediaIds` on create/update, max 4, in display order
- `[x]` 03.3.b Reject ids that are not the caller's or are deleted — 400 with no hint about whose they are
- `[x]` 03.3.c Resolve attachments in one query per page; filter deleted objects at read time
- `[ ]` 03.4 Mention parsing + notification fan-out (write-budget aware)
- `[ ]` 03.5 Pin/unpin for moderators

**COM-04 Comments & reactions** — `[x]`
- `[x]` 04.1 Threaded comments with depth cap
- `[x]` 04.2 Reactions with unique-per-user constraints
- `[x]` 04.3 Comment moderation (hide, delete) with audit entries

---

# §D — Media

**MDI-01 Storage seam** — `[x]`
- `[x]` 01.1 `lib/storage.ts` is the only file that knows R2 exists
- `[x]` 01.2 `storageAvailable()` → readable `FEATURE_DISABLED` instead of a `TypeError`
- `[x]` 01.3 Deterministic key builder (purpose/owner/hash)

**MDI-02 Ceilings** — `[x]`
- `[x]` 02.1 8 GB platform ceiling (80% of the free 10 GB)
- `[x]` 02.2 100 MB per member
- `[x]` 02.3 5 MB per file
- `[x]` 02.4 Checked *before* write, failing closed with `QUOTA_EXCEEDED`
- `[x]` 02.5 Overridable per environment, so staging can use tiny ceilings
- `[x]` 02.6 14 unit tests covering both ceiling paths

**MDI-03 Validation** — `[x]`
- `[x]` 03.1 Magic-byte sniffing: JPEG, PNG, GIF, WebP, AVIF, PDF
- `[x]` 03.2 Declared `Content-Type` never trusted; spoofed zip rejected
- `[x]` 03.3 CSRF property preserved — form-submittable types still refused

**MDI-04 Delivery** — `[x]`
- `[x]` 04.1 Public-by-link `GET /media/:id` with immutable caching + ETag
- `[x]` 04.2 `nosniff` + sandbox CSP
- `[x]` 04.3 Soft delete removes bytes and frees the allowance
- `[ ]` 04.4.1 Serve through `/cdn-cgi/image` style transforms? — `[-]` requires a paid plan; do client-side resize
- `[ ]` 04.4.2 Generate thumbnails on upload (client-side canvas, $0) to cut bytes per page view

**MDI-05 Attachments & UI** — `[~]`
- `[x]` 05.0 API complete and e2e-verified (20 checks)
- `[x]` 05.1.a Composer picker → `uploadMedia` → previews → attach ids on submit
- `[x]` 05.1.b Per-file error messages; uploads happen before submit so a failure never costs the words
- `[x]` 05.1.c 5 MB checked client-side first, so an over-limit file costs no request
- `[x]` 05.1.d Removing an attachment deletes the orphan rather than leaving it against the allowance
- `[x]` 05.1.e Gallery renders in feed cards and on the post page, lazy-loaded with a fixed aspect box
- `[ ]` 05.2 Avatar upload in profile settings
- `[ ]` 05.3 Community banner/icon upload
- `[ ]` 05.4 `GET /media/me/usage` surfaced in profile ("x of 100 MB used")
- `[x]` 05.5 **EXIF stripping** — client-side canvas re-encode to a 2048 px edge; also cuts bytes per view
- `[x]` 05.5.b `fitWithin()` unit-tested, including extreme panoramas and nonsense input
- `[ ]` 05.5.c Server-side stripping for clients that skip the client pass (needs an image library or a transform)
- `[ ]` 05.6 Signed URLs for private-group media before any private attachment ships (issue §W-06)

---

# §E — Learning Academy

**LRN-01 Courses** — `[x]`
- `[x]` 01.1 Course + lesson CRUD, ordering, publish state
- `[x]` 01.2 Enrolment and progress persistence
- `[x]` 01.3 Lesson completion → XP via the ledger, idempotent

**LRN-02 Gaps** — `[ ]`
- `[ ]` 02.1 Quizzes with server-side answer checking
- `[ ]` 02.2 Prerequisite enforcement
- `[ ]` 02.3 Per-lesson discussion thread
- `[ ]` 02.4 Certificate generation (PDF, client-side, $0)
- `[ ]` 02.5 Course completion celebration UI

---

# §F — Creator Studio

**STD-01 Workflows** — `[x]`
- `[x]` 01.1 Project records, steps, definitions, ordered progression
- `[x]` 01.2 Guided wizard UI (`StudioWorkflow.tsx`) with validation per step
- `[x]` 01.3 Completion → XP + a shareable project page

**STD-02 Gaps** — `[ ]`
- `[ ]` 02.1 Autosave drafts (debounced, no write storm)
- `[ ]` 02.2 File attachments per step (depends on §MDI-05)
- `[ ]` 02.3 Template gallery so a blank page is never the first experience
- `[ ]` 02.4 Export a project as Markdown/PDF

---

# §G — Games

**GAM-01 Core** — `[x]`
- `[x]` 01.1 Catalogue, play page, leaderboards
- `[x]` 01.2 Server-side score validation, implausible scores rejected
- `[x]` 01.3 Results → XP with idempotency per game/day

**GAM-02 Gaps** — `[ ]`
- `[ ]` 02.1 Daily seeded puzzle so leaderboards are comparable
- `[ ]` 02.2 Anti-cheat review: replay a sample of top scores
- `[ ]` 02.3 At least three more games (engine is generic; content is the work)

---

# §H — Resources

**RES-01 Core** — `[x]`
- `[x]` 01.1 Submit, review, publish, archive
- `[x]` 01.2 Category + tag filtering, keyset pagination
- `[x]` 01.3 Admin review queue

**RES-02 Gaps** — `[ ]`
- `[ ]` 02.1 Link-health check via Cron (dead links are a trust killer)
- `[ ]` 02.2 Download/click counts
- `[ ]` 02.3 Tag input UI with suggestions

---

# §I — Progression & economy

**PRG-01 Ledger** — `[x]`
- `[x]` 01.1 Immutable XP/coin ledger with idempotency keys
- `[x]` 01.2 XP, coins and reputation are **separate systems**; reputation never purchasable
- `[x]` 01.3 Level curve with titles
- `[x]` 01.4 `weekly_active_members` written server-side on qualifying actions → the North Star needs no client tracking

**PRG-02 Gaps** — `[ ]`
- `[ ]` 02.1 Level-up celebration + what-earned-what explanation in the UI
- `[ ]` 02.2 Ledger reconciliation job (sum of entries == balances)
- `[ ]` 02.3 Admin "adjust balance" tool, itself audited and ledger-backed
- `[ ]` 02.4 Streak integrity repair job
- `[ ]` 02.5 Daily mission generation via Cron (missions today are seeded with fixed windows)

---

# §J — Discovery & search

**DSC-01 Search UI** — `[x]`
- `[x]` 01.1 `GET /search` across four content types, public, with LIKE escaping and a measured length bound
- `[x]` 01.2 Search page with counted tabs; header field on desktop, icon on mobile
- `[x]` 01.3 Debounced (350 ms) so a word is one request, not nine; shareable `?q=` URL
- `[x]` 01.4 Private groups excluded by name **and** description, proven by an e2e against a real Worker

**DSC-02 FTS5** — `[x]`
- `[x]` 02.1 `posts_fts` as FTS5 external content, porter stemming — terms only, so it cannot double storage
- `[x]` 02.2 All three triggers, proven over HTTP: insert searchable at once, update drops the old term
- `[x]` 02.3 Every token quoted and internal quotes doubled, so `C++`, `foo-bar`, `NEAR(a b)` are searched for, not parsed
- `[x]` 02.4 `bm25()` ranking; snippets returned as plain text
- `[x]` 02.5 Resources, courses and communities indexed too (migration 0019); all four share one implementation
- `[x]` 02.5b Proved by `e2e-search-sections.mjs`: cross-content matches, snippets, honest zero-state
- `[ ]` 02.6 Highlight matched terms in the UI (safe multi-node rendering, not `innerHTML`)

**DSC-03** — `[ ]`
- `[ ]` 03.1 Trending tags computed on a schedule, not per request
- `[ ]` 03.2 `sitemap.xml` + `robots.txt` for public content

---

# §K — Notifications

**NTF-01 In-app** — `[x]`
- `[x]` 01.1 List, unread count, mark read, mark all
- `[x]` 01.2 Created inside the same transaction as the triggering action

**NTF-02 Gaps** — `[ ]`
- `[ ]` 02.1 Notification preferences UI
- `[ ]` 02.2 Fan-out batching for large communities (a 5,000-member post must not write 5,000 rows)
- `[ ]` 02.3 Web Push (`pushManager` + service worker) — free, no vendor
- `[ ]` 02.4 Email digests via §EML-01, weekly only

---

# §L — Moderation & safety

**MOD-01 Reports** — `[x]`
- `[x]` 01.1 Report any post/comment/user with a reason
- `[x]` 01.2 Admin queue with status transitions
- `[x]` 01.3 Action → audit log entry with actor, target, reason

**MOD-02 Enforcement** — `[x]`
- `[x]` 02.1 Bans (community and platform), blocks between members
- `[x]` 02.2 Content hiding and deletion
- `[x]` 02.3 Rate-limit-aware spam guard on creation

**MOD-03 Gaps** — `[ ]`
- `[ ]` 03.1 Appeal path for banned members
- `[ ]` 03.2 Moderator training doc + decision examples
- `[ ]` 03.3 Escalation policy for illegal content, with a named contact
- `[ ]` 03.4 Automated NSFW screening — `[-]` no free reliable model; rely on reports + review

**MOD-04 Pending posts UI** — `[x]`
- `[x]` 04.1 `GET /admin/posts/pending` + admin tab, oldest first
- `[x]` 04.2 Approve / reject, audited; reject keeps the text for an appeal
- `[x]` 04.3 `GET /admin/queue` + a live badge in the account menu; proven by `e2e-admin-queue.mjs`
- `[x]` 04.3b Reports the oldest wait, not only the count — the longest wait is the member about to leave
- `[x]` 04.4 The author is told the outcome, with the moderator's reason; the rejection link goes to the community,
  because a removed post 404s for its own author. Proved in `e2e-admin-queue.mjs`, including the 404.
- `[ ]` 04.5 Report triage filters: oldest first, by type, with a count that matches the badge

---

# §M — Admin

**ADM-01 Overview** — `[x]`
- `[x]` 01.1 Members, content, learning, studio, games, moderation counters
- `[x]` 01.2 Funnel: signed up → onboarded → joined → contributed → learned
- `[x]` 01.3 Pending community and resource queues

**ADM-02 Gaps** — `[ ]`
- `[ ]` 02.1 User management: search, view, suspend, impersonate-with-audit — `[?]` impersonation is powerful; decide if it ships
- `[ ]` 02.2 Ledger viewer with filters
- `[ ]` 02.3 CSV export for members and reports

**ADM-04 Feature flags** — `[x]` (the table is now read by code, not just written by a migration)
- `[x]` 04.1 `lib/flags.ts`: 60s per-isolate cache, default deny, safe on a dead database
- `[x]` 04.2 Enforced on password signup, passkey signup, uploads and community creation
- `[x]` 04.3 Admin toggle panel listing every flag with its description
- `[x]` 04.4 Tests prove the guard fires: flag off → `FEATURE_DISABLED` on a real HTTP call
- `[ ]` 04.5 Rollout percentage evaluation (the column exists; percent rollout is not implemented)

---

# §N — Analytics & retention measurement

**ANL-01 North Star** — `[x]`
- `[x]` 01.1 WMAM computed from `weekly_active_members`, written by the rewards engine
- `[x]` 01.2 Weekly cohorts endpoint
- `[x]` 01.3 Server-derived, so no tracking pixel and no privacy trade

**ANL-02 Gaps** — `[ ]`
- `[ ]` 02.1 Retention cohort chart (week 0 → week 4) in admin
- `[ ]` 02.2 Define "meaningfully active" in one place, in writing, and link it from the dashboard
- `[?]` 02.3 `POST /analytics/events` exists and the web client never calls it — **decide: wire it or delete it**.
  My recommendation: delete. Server tables already answer the questions, and a client event stream is a privacy
  surface we do not need at this stage.
- `[ ]` 02.4 Optional PostHog (1M events/month, drops events at the cap rather than billing) once there is a
  question SQL cannot answer

---

# §O — Web client quality

**WEB-01 Shell** — `[x]`
- `[x]` 01.1 React 19 + Vite + MUI + Framer Motion, React Query, toast system, auth context
- `[x]` 01.2 20 pages covering the full journey
- `[x]` 01.3 Passkey helper with a clean fallback when unsupported
- `[x]` 01.4 58 `useQuery` call sites — the UI is wired to the real API, not mocks

**WEB-02 Empty, loading, error states** — `[~]`
- `[x]` 02.1 Loading spinners on the main lists
- `[ ]` 02.2 Skeletons instead of spinners for feed and lists (perceived speed)
- `[ ]` 02.3 Purposeful empty states with a next action ("No posts yet — be the first")
- `[ ]` 02.4 Per-section error states with retry, not a global toast

**WEB-03 Accessibility** — `[~]` (static gate in CI; nothing visual has been checked)
- `[x]` 03.0 Skip-to-content link, `<header>`/`<main>` landmarks, route-change announcement for screen readers
- `[x]` 03.1 `npm run audit:a11y` — no icon-only button without a name, no field without a label; **gates CI**
- `[x]` 03.1b Three real findings fixed: recovery-code copy, lesson exercise box, reply composer
- `[x]` 03.1c The audit had the bug it hunts — it read attributes as children, so every icon-only button passed
- `[ ]` 03.2 The manual keyboard pass listed in `docs/A11Y.md` — **not done**
- `[ ]` 03.3 Contrast check to WCAG AA — needs a browser or a human with a colour picker
- `[ ]` 03.5 Axe run in CI once Playwright exists

**WEB-04 Resilience** — `[~]`
- `[x]` 04.1 `ErrorBoundary` around the router with a recovery action; stack hidden in production
- `[ ]` 04.2 Global fetch error handling: 401 → login, 429 → back-off message, 5xx → retry
- `[ ]` 04.3 Offline banner using `navigator.onLine`

**WEB-05 Routing & metadata** — `[~]`
- `[x]` 05.1 Catch-all 404 route with a real page that says the link may be stale
- `[x]` 05.2 Per-page `<title>` and meta description via `usePageMeta` (home, post, search…)
- `[x]` 05.3 Open Graph + Twitter card tags written with the same values
- `[x]` 05.4 `theme-color` and a baseline description in `index.html` (already present)
- `[ ]` 05.5 A generated OG image — link previews are text-only today
- `[ ]` 05.6 `manifest.webmanifest` + favicon set (installable PWA, free)
- `[ ]` 05.7 `robots.txt` + canonical URLs; note client-rendered meta is a floor, not a substitute for prerendering

**WEB-07 Performance** — `[~]` (measured; first paint still needs JS)
- `[x]` 07.1 `scripts/perf-audit.mjs` — measures the built artifact, not the source: initial JS graph, gzip/brotli,
  lazy chunks, fonts, third-party origins, preloads; `--api` samples live endpoints
- `[x]` 07.2 Only the landing page is eager; Login, Register, Shell, NotFound are route-split (**−44% initial gzip**)
- `[x]` 07.3 Landing entrance animation is CSS keyframes, not framer-motion (~35 kB gz off the critical path) — and
  it now honours `prefers-reduced-motion`, which the JS version could not
- `[x]` 07.4 `vendor-react` / `vendor-query` chunk split: verified by editing app code and diffing hashes — a deploy
  now re-sends 65.6 kB gz instead of 118.5
- `[x]` 07.5 Inter self-hosted (one variable woff2, 49 kB, preloaded, `swap`); **third-party origins 2 → 0**
- `[x]` 07.6 `_headers`: `/assets/*` immutable for a year, `index.html` must-revalidate
- `[x]` 07.7 Service worker: shell precache, cache-first hashed assets, offline shell, API never intercepted
- `[x]` 07.8 Static headers and service worker verified by `scripts/sw-test.mjs` (9 checks) in CI
- `[ ]` 07.9 **Prerender the landing page** — the single largest remaining win; 122 kB gz of JS still precedes paint
- `[ ]` 07.10 `srcset` for post images — needs upload-time variants or paid resizing; single 2048px WebP today
- `[ ]` 07.11 Real-device measurement (Lighthouse on the deployed origin) — all current numbers are artifact-based

**WEB-06 Responsiveness** — `[~]`
- `[x]` 06.1 MUI breakpoints used throughout
- `[ ]` 06.2 Real-device check on a small Android phone and a tablet
- `[ ]` 06.3 Touch targets ≥ 44 px; bottom navigation on mobile

---

# §P — Security hardening

**SEC-01 Headers** — `[x]` (applied centrally in `lib/security.ts`, so no route can forget)
- `[x]` 01.1 `X-Frame-Options: DENY` + CSP `frame-ancestors`
- `[x]` 01.2 `X-Content-Type-Options: nosniff`
- `[x]` 01.3 `Referrer-Policy: strict-origin-when-cross-origin`
- `[x]` 01.4 `Permissions-Policy` denying camera/mic/geolocation
- `[x]` 01.5 HSTS, production only (never from a local Worker)
- `[ ]` 01.6 CSP in report-only mode first, then enforce — inline MUI styles are the usual snag

**SEC-02 Request hygiene** — `[~]`
- `[x]` 02.0 JSON-only guard with a documented binary allow-list (CSRF defence preserved)
- `[x]` 02.1 Global body cap (64 KB JSON; 6 MB on upload routes), checked before parsing
- `[ ]` 02.2 Reject unknown top-level JSON keys on write endpoints (validation package already supports strict mode)
- `[ ]` 02.3 Normalise and cap every free-text field

**SEC-03 Authorization** — `[x]`
- `[x]` 03.1 Server-side permission middleware; no ad-hoc checks in routes
- `[x]` 03.2 Ownership checks on every mutation (verified by cross-account 403 tests)
- `[ ]` 03.3 A route-permission matrix test that fails when a new route has no declared auth
- `[ ]` 03.4 Account-enumeration review on register/login/recovery responses

**SEC-04 Supply chain & secrets** — `[~]`
- `[x]` 04.1 No secrets in the repo; `.env.example` documents names only
- `[ ]` 04.2 `npm audit` gate on criticals
- `[ ]` 04.3 Secrets rotation runbook (session secret rotation must not log everyone out)
- `[ ]` 04.4 Dependency update cadence — monthly, deliberate, tested

**SEC-05 Abuse** — `[~]`
- `[x]` 05.1 Per-IP and per-account rate limits
- `[ ]` 05.2 Turnstile on register, passkey signup and recovery redeem (§TRU)
- `[ ]` 05.3 Signup velocity check per IP prefix
- `[ ]` 05.4 Penetration-test checklist walked once by hand, findings logged in §W

---

# §Q — Trust & bot protection

**TRU-01 Turnstile** — `[!]` blocked on keys (free, unlimited)
- `[!]` 01.1 Owner creates a Turnstile widget → site key + secret key
- `[ ]` 01.2 Verify server-side, with the secret as a Worker secret
- `[ ]` 01.3 Apply to register, passkey signup, recovery redeem, password reset
- `[ ]` 01.4 Fail open if the secret is absent in dev, fail closed in production
- `[ ]` 01.5 Test: with the widget missing, registration is refused in production mode

---

# §R — Capacity & performance

**CAP-01 Arithmetic** — `[x]`
- `[x]` 01.1 `CAPACITY.md`: ~2,000–2,500 DAU / ~20,000–25,000 MAU at $0
- `[x]` 01.2 Binding quota identified: 100,000 D1 rows written/day (~40/member-day)
- `[x]` 01.3 Caching model table — only the browser cache saves *requests*
- `[x]` 01.4 Degradation ladder designed

**CAP-02 Monitoring shape** — `[x]`
- `[x]` 02.1 `/health` is edge-only with no query, safe to poll every 5 minutes
- `[x]` 02.2 `/health?deep=1` runs `SELECT 1`, for rare hourly checks
- `[x]` 02.3 Documented reason: a query in a 5-minute probe pins a database awake

**CAP-03 Gaps** — `[ ]`
- `[x]` 03.1 Statement counters in `lib/db.ts` (per isolate) exposed at `GET /admin/diagnostics`
- `[x]` 03.1b **Measured**: a post costs 12 writes / 21 statements; a feed page costs 4 reads and 0 writes
- `[x]` 03.1c Surfaced in the admin panel with the words that matter: writes are the binding quota
- `[ ]` 03.2 A test asserting no endpoint does `SELECT COUNT(*)` on a hot path without a cached value
- `[ ]` 03.3 Audit every list endpoint for a hard `LIMIT` cap
- `[ ]` 03.4 Wire the degradation ladder to real flags (needs §ADM-04)
- `[ ]` 03.5 Load test with `autocannon` against `wrangler dev` — free, local, and sets a baseline
- `[ ]` 03.6 Document the 100k-request cliff and what the banner says

---

# §S — Deployment & operations

**DEP-01 Domain** — `[!]` **the single true blocker**
- `[!]` 01.1.1 Decide: ship on `*.workers.dev` (free, passkeys work) or buy a domain (~$10–15/yr)
- `[!]` 01.1.2 If buying: register, set nameservers
- `[ ]` 01.2 Set `WEBAUTHN_RP_ID` + `WEBAUTHN_ORIGIN` for production
- `[ ]` 01.3 Configure Email Routing MX once the domain exists
- `[ ]` 01.4 Document the consequence: **changing RP ID later invalidates every passkey**

**DEP-02 Database** — `[!]`
- `[!]` 02.1 Owner runs `wrangler d1 create createsphere-db`, supplies the id
- `[ ]` 02.2 Replace `local-dev-placeholder` in `wrangler.toml`
- `[ ]` 02.3 Apply migrations 0001–0016 to production
- `[ ]` 02.4 Verify migration idempotency against a fresh database

**DEP-03 Storage** — `[!]`
- `[!]` 03.1 Confirm bucket `createsphere-media` exists in the owner's account
- `[ ]` 03.2 Set production ceilings (keep 8 GB / 100 MB unless measured otherwise)
- `[ ]` 03.3 Verify real Class A/B operation counts after the first week

**DEP-04 Secrets** — `[!]`
- `[!]` 04.1 Owner sets `SESSION_SECRET` (`wrangler secret put`) — never shared with me
- `[ ]` 04.2 Set `TURNSTILE_SECRET` once §TRU-01 lands
- `[ ]` 04.3 Set `SENTRY_DSN` if Sentry is enabled
- `[ ]` 04.4 Record which secrets exist, where, and how to rotate — names only, never values

**DEP-05 Environments** — `[ ]`
- `[ ]` 05.1 `wrangler.toml` env blocks: staging and production
- `[ ]` 05.2 Separate D1 database per environment (never share)
- `[ ]` 05.3 Staging on a preview route with its own secrets

**DEP-06 Smoke & verification** — `[ ]`
- `[ ]` 06.1 `scripts/smoke.mjs`: `/health`, `/openapi`, register → post → read back, against a base URL
- `[ ]` 06.2 Run it after every deploy; it is the definition of "the deploy worked"
- `[ ]` 06.3 Verify the media path against **real** R2 (all 20 checks so far ran on a simulation)

**DEP-07 Backups** — `[x]` (drill run; the first one found a restore-breaking bug)
- `[x]` 07.1 `npm run backup` — timestamped dump, local or `--remote` via wrangler
- `[x]` 07.2 Retention: `BACKUP_KEEP`, default 7, every prune logged by name
- `[x]` 07.3 Off-site copy to something free only; dumps git-ignored because they contain member data
- `[x]` 07.4 **Restore drill**: restore → row counts → FTS rebuild → `integrity_check`, all passing
- `[ ]` 07.5 Restore *into a live deployment* has not been rehearsed — that needs a real D1 instance

**DEP-08 Monitoring** — `[ ]`
- `[ ]` 08.1 UptimeRobot: `/health` every 5 min, alert to email
- `[ ]` 08.2 Healthchecks.io: a daily Cron ping, alert if it stops
- `[ ]` 08.3 Sentry (Developer: 5k errors/month, free) in the Worker + web
- `[ ]` 08.4 Cloudflare budget alert → **notify only**, so the weekly tripwire is the real control
- `[ ]` 08.5 Write the incident runbook: quota hit → what to check → what to say to members

**DEP-09 Cron** — `[ ]`
- `[ ]` 09.1 `[triggers] crons` in `wrangler.toml` (free)
- `[ ]` 09.2 Daily: missions, streak repair, orphan-media pruning, analytics rollup
- `[ ]` 09.3 Guard against overlap and partial failure; log to D1
- `[ ]` 09.4 Healthchecks ping after each successful run

---

# §T — Legal, privacy & policy

**LEG-01** — `[~]` **draft policy exists and is honest about its gaps; legal review still pending**
- `[x]` 01.1 Privacy policy at `/privacy`, public, describing only what the code does
- `[ ]` 01.2 Terms of service, including a moderation clause and content licence
- `[x]` 01.3 Cookie notice — the policy states there is exactly one cookie and why there is no consent banner
- `[x]` 01.4 Data export: `GET /users/me/export` + a download button in the profile, e2e-verified for scope
- `[ ]` 01.5 Self-serve account deletion with a purge job — today it is by request, and the policy says so
- `[ ]` 01.6 Legal review before the policy stops calling itself a draft
- `[ ]` 01.6 Age policy — decide the minimum age and state it at signup
- `[ ]` 01.7 Public moderation policy + takedown contact
- `[ ]` 01.8 Confirm the jurisdiction-appropriate requirements before beta

---

# §U — Email

**EML-01 Provider** — `[!]` needs a domain you own
- `[!]` 01.1 Domain exists (§DEP-01) and DNS is editable
- `[ ]` 01.2 Brevo free: 300/day, sender domain verified (SPF, DKIM, DMARC)
- `[ ]` 01.3 `lib/email.ts` seam + portability probe, so the provider is swappable
- `[ ]` 01.4 Templates: verification, password reset, weekly digest
- `[ ]` 01.5 Suppression list + bounce handling
- `[ ]` 01.6 Email verification flow (missing today — anyone can register with any address)
- `[ ]` 01.7 Note the 4-month inactivity deletion risk; send at least one email quarterly

---

# §V — Monetisation — deferred by decision

Rules that hold regardless: **XP, coins, reputation and paid credits are four separate systems; reputation is
never purchasable; coins are never cash-redeemable.**

**MON-01 Prerequisites** — `[x]` flags table exists · `[ ]` flag **engine** (§ADM-04) · `[ ]` retention gate passed
- `[ ]` 01.1 Ledger handles credits as a distinct unit (schema exists, unused)
- `[ ]` 01.2 Tax/VAT and refund policy written before the first payment
- `[ ]` 01.3 Provider selection among free-to-start options (payment processing is never free — explicitly deferred)

**MON-02 Premium** — `[ ]` trigger: beta retention improves week over week
**MON-03 Marketplace** — `[ ]` trigger: enough creators to make a market; needs escrow-grade ledger
**MON-04 Ads** — `[ ]` trigger: traffic that justifies it; `[-]` not before retention is proven
**MON-05 Sponsorship** — `[ ]` trigger: a real audience to sell
**MON-06 Credits** — `[ ]` trigger: AI or premium compute worth metering

---

# §W — Known issues register

Every one is real, verified in the repo, and either scheduled above or accepted in writing.

| ID | Issue | Severity | Where it lives |
|---|---|---|---|
| W-01 | ~~`feature_flags` unread~~ **fixed** — engine enforces three flags | Resolved | §ADM-04 |
| W-02 | ~~No security headers~~ **fixed** — central middleware | Resolved | §SEC-01 |
| W-03 | ~~No body cap~~ **fixed** — 64 KB / 6 MB before parse | Resolved | §SEC-02 |
| W-04 | No legal pages; no data export | High | §LEG-01 |
| W-05 | Media uploads keep EXIF, including GPS coordinates | High | §MDI-05.5 |
| W-06 | Media is public-by-link — unsafe for private groups | High | §MDI-05.6 |
| W-07 | ~~No `ErrorBoundary`~~ **fixed** | Resolved | §WEB-04 |
| W-08 | ~~No 404 route~~ **fixed** | Resolved | §WEB-05 |
| W-09 | Only 4 `aria-` attributes app-wide | Medium | §WEB-03 |
| W-10 | No email; no address verification | Medium | §EML-01 |
| W-11 | ~~No pending-post queue~~ **fixed** end to end | Resolved | §MOD-04 |
| W-12 | `analytics_events` endpoint unused by the client | Low | §ANL-02.3 |
| W-13 | No Cron; missions have fixed windows | Medium | §DEP-09 |
| W-14 | R2 verified only against a **simulated** bucket | Medium | §DEP-06.3 |
| W-15 | Passkey attestation deliberately unverified | Low (accepted) | §IDN-01.7 |
| W-16 | `local-dev-placeholder` database id in `wrangler.toml` | Blocking deploy | §DEP-02.2 |
| W-17 | Wrangler 3 warns on every start; upgrade pending | Low | §FND-04.5 |

---

# §X — Deliberately not doing

| Rejected | Why |
|---|---|
| Firebase / Firestore | Spark plan cannot do phone auth or storage; Blaze is uncapped spend |
| Any free trial or promo credit as a load-bearing dependency | Permanence cannot be assumed |
| Workers Cache enabled account-wide | Hits still bill as requests; turns free static/worker calls billable |
| A DB query inside the 5-minute health probe | Pins the database awake |
| Cloudflare Images / transforms | Paid plan; client-side resize costs nothing |
| Paid email, paid DB, paid auth, paid AI | Violates the mandate |
| Realtime presence at launch | Costs an object model for a feature nobody has asked for |
| Native mobile before web retention | Store fees break $0 and mobile would be premature |
| Microservices | A modular monolith on free tiers is strictly better at this scale |

---

# Definition of done for "$0 launch"

Cross-referenced from `LAUNCH_PLAN.md` §9 — a box is ticked only when something fails if it is broken.

- [ ] Domain decided and configured; WebAuthn RP vars set for production
- [ ] D1 + R2 provisioned; migrations applied; seed loaded
- [ ] CI green: typecheck, 51+ tests, portability audit, build
- [ ] `/health` and `/openapi` reachable on the live origin
- [ ] Security headers + body cap live (§SEC-01, §SEC-02)
- [ ] Turnstile active (§TRU-01)
- [ ] Legal pages published (§LEG-01)
- [ ] Sentry receiving; UptimeRobot + Healthchecks armed; backup restored once
- [ ] One stranger completes the full journey unaided, on a phone
- [ ] Billing dashboard reads **$0.00**
- [ ] Weekly tripwire in the owner's calendar

Until every box is ticked, this is a demo, not a launch.
