# API Reference

Every route served by the Cloudflare Worker. Base path **`/api/v1`**. All routes are registered in
`services/api/src/modules/*/routes.ts` and composed in `services/api/src/index.ts`; this document is checked
against those files, not written from memory.

- **Base URL (dev):** `http://localhost:8787/api/v1`
- **Content type:** `application/json` except where noted
- **Auth:** session cookie (`cs_session`), `HttpOnly`, `SameSite=Lax`, 30-day sliding expiry

---

## 1. Conventions

### Success envelope

Every success response is `{ "data": …, "meta": { … } }`.

```json
{
  "data": { "id": "com_aicreators", "name": "AI Creators" },
  "meta": { "requestId": "01J8…" }
}
```

Paginated lists add `meta.nextCursor` and `meta.hasMore`. Pass `?cursor=<nextCursor>&limit=<1-50>` to page.

### Error envelope

```json
{
  "error": { "code": "VALIDATION_ERROR", "message": "Password must be at least 10 characters." },
  "meta": { "requestId": "01J8…" }
}
```

| Code | HTTP | When |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Body or query failed its schema |
| `UNAUTHENTICATED` | 401 | No session, expired session, or bad credentials |
| `FORBIDDEN` | 403 | Authenticated but not permitted (includes recovery-scope refusal, feature flags) |
| `NOT_FOUND` | 404 | Resource absent or not visible to this member |
| `CONFLICT` | 409 | Duplicate email/username, already joined, stale version |
| `RATE_LIMITED` | 429 | Rate limit hit; `Retry-After` header is set |
| `QUOTA_EXCEEDED` | 429 | A daily budget would be exceeded |
| `FEATURE_DISABLED` | 403 | Route exists but is switched off (a feature flag, or a missing binding) |
| `DEPENDENCY_UNAVAILABLE` | 503 | Downstream binding failed (D1/R2) |
| `INTERNAL` | 500 | Unexpected. Logged with `requestId` |

`requestId` is echoed on every response — quote it when reporting a bug.

### Errors never leak

- Failed login, wrong recovery code, unknown email and used code all return the **same** `UNAUTHENTICATED`
  message, so accounts cannot be enumerated.
- `NOT_FOUND` is used instead of `FORBIDDEN` where the existence of a resource is itself private (private
  groups).

### Rate limiting

D1-backed fixed-window counters (no Redis on any free tier), keyed by a hashed IP and/or user id per bucket:

| Bucket | Limit | Window | Applied to |
|---|---|---|---|
| `login` | 10 | 5 min | Password login, passkey verify, recovery generate/redeem |
| `register` | 5 | 1 hour | Account creation, passkey sign-up |
| `post` | 20 | 1 hour | `POST /posts` |
| `comment` | 60 | 1 hour | `POST /posts/:id/comments` |
| `report` | 20 | 1 hour | `POST /reports` |
| `game` | 20 | 1 hour | `POST /games/sessions/results` |

Limiting **fails open** — if the limiter itself errors, the request proceeds (and the failure is logged),
because blocking all traffic on a counter error is worse than a brief overage. Rationale in
`ZERO_COST_STACK.md` §3.

---

## 2. Health

| Method | Path | Auth | Notes |
|---|---|---|---|
| `GET` | `/health` | none | `{ status, environment, time, checks: { d1, r2 } }` |
| `GET` | `/` | none | Service banner + version |

---

## 3. Auth — email + password

| Method | Path | Auth | Body | Notes |
|---|---|---|---|---|
| `POST` | `/auth/register` | none | `{ email, username, displayName, password }` | 201 + session cookie. Username `^[a-z0-9_]{3,24}$` |
| `POST` | `/auth/login` | none | `{ email, password }` | 200 + session cookie. Refuses passkey-only accounts with an explicit message |
| `POST` | `/auth/logout` | any | — | 204, clears cookie |
| `GET` | `/auth/me` | any | — | Current member, profile, level, coins, reputation, `scope` |
| `POST` | `/auth/password` | any | `{ currentPassword?, password }` | Set or change a password. **Allowed in `recovery` scope** — finishes recovery |

`POST /auth/password` on a passkey-only account requires no `currentPassword` **only if** the session is
`recovery`-scoped; otherwise the current password is required.

---

## 4. Auth — passkeys (WebAuthn)

RP configuration comes from `webauthnConfig(ctx)`; see `AUTH.md` §6.

| Method | Path | Auth | Body | Notes |
|---|---|---|---|---|
| `GET` | `/auth/webauthn/config` | none | — | `{ rpID, rpName, origin }` resolved for this request |
| `POST` | `/auth/webauthn/signup/options` | none | `{ email, username, displayName }` | 201 `{ userId, challengeId, options }` — **creates a pending account** |
| `POST` | `/auth/webauthn/signup/verify` | none | `{ userId, challengeId, response }` | 201 + session. Activates the pending account |
| `POST` | `/auth/webauthn/login/options` | none | `{ username }` | `{ challengeId, options }` with `allowCredentials` narrowed to that member's credentials |
| `POST` | `/auth/webauthn/login/verify` | none | `{ username, challengeId, response }` | 200 + session |
| `POST` | `/auth/webauthn/register/options` | any | — | `{ challengeId, options }` — add another passkey. **Allowed in `recovery` scope** |
| `POST` | `/auth/webauthn/register/verify` | any | `{ challengeId, response }` | 201 `{ credential, sessionScope, recoveryCompleted }`. **Allowed in `recovery` scope** |
| `GET` | `/auth/webauthn/credentials` | any | — | `{ count, credentials: [{ id, nickname, deviceType, synced, createdAt, lastUsedAt }], sessionScope }` |
| `DELETE` | `/auth/webauthn/credentials/:id` | full | — | 204. **400 when removing the last credential and no password exists** — never allow self-lockout |

### The challenge contract

Options endpoints return a **`challengeId`**. The client must echo it back on the verify call. The server
consumes challenges by `challengeId`, never by "most recent for this user" — that was racy and is fixed.
Challenges are single-use (`consumed_at`), expire after **5 minutes**, and are bound to their `user_id`.

```json
// POST /auth/webauthn/login/options
{ "data": { "challengeId": "wch_8f2…", "options": { "challenge": "…", "rpId": "localhost", "allowCredentials": [ … ] } } }

// POST /auth/webauthn/login/verify
{ "username": "ada", "challengeId": "wch_8f2…", "response": { "id": "…", "rawId": "…", "type": "public-key",
  "response": { "clientDataJSON": "…", "authenticatorData": "…", "signature": "…" } } }
```

All binary fields are **base64url**. `attestationObject` is required on create ceremonies. Attestation is
parsed but **deliberately not verified** (`AUTH.md` §4).

---

## 5. Auth — recovery codes

| Method | Path | Auth | Body | Notes |
|---|---|---|---|---|
| `POST` | `/auth/recovery/generate` | **full** | — | 201 `{ codes: string[10], batchId, notice }`. Plaintext returned **once**; any earlier batch is retired |
| `GET` | `/auth/recovery/status` | any | — | `{ unused, total, generatedAt }` |
| `POST` | `/auth/recovery/redeem` | none (rate-limited) | `{ email, code }` | 200 `{ scope: "recovery", next }` + session cookie |

Codes look like `CS-7K3MQ-9XPTR-2WDHN`. Redemption is forgiving about case, dashes and the `CS-` prefix;
it is **not** forgiving about reuse. Format, entropy and the scoped-session rules are in `AUTH.md` §5.

A `recovery`-scope session may reach **only**:

```
GET  /auth/me
POST /auth/logout
GET  /auth/webauthn/credentials
POST /auth/webauthn/register/options
POST /auth/webauthn/register/verify
POST /auth/password
GET  /auth/recovery/status
```

Anything else returns `403 FORBIDDEN`: *"This session is only allowed to add a new passkey or password.
Finish recovering your account first."* The allow-list lives in exactly one place in `index.ts`.

---

## 6. Users

| Method | Path | Auth | Notes |
|---|---|---|---|
| `PATCH` | `/users/me` | full | `{ displayName?, bio?, avatarUrl?, city?, country?, timezone? }` |
| `POST` | `/users/me/onboarding` | full | `{ interests[], goals[], skillLevel }` — awards the onboarding mission |
| `GET` | `/users/:username` | none | Public profile. Private fields absent for non-owners |
| `POST` | `/users/:username/follow` | full | 201 / 409 if already following |
| `DELETE` | `/users/:username/follow` | full | 204 |
| `GET` | `/users/:username/communities` | none | Public memberships only |

---

## 7. Communities

| Method | Path | Auth | Notes |
|---|---|---|---|
| `GET` | `/communities` | none | `?cursor&limit&category&q&mine`. `mine=true` needs a session |
| `GET` | `/communities/:slug` | optional | Private groups return `404` to non-members |
| `POST` | `/communities` | full | `{ name, slug, description, category, visibility }` → enters moderation queue |
| `POST` | `/communities/:id/join` | full | 200 `{ joined, status, requiresApproval }` — `status` is `active` on join-policy `open`, else `pending` |
| `POST` | `/communities/:id/leave` | full | 204 |
| `GET` | `/communities/:id/members` | member | Paginated |
| `POST` | `/communities/:id/members/:userId/approve` | owner/mod | Approves a pending member |
| `POST` | `/communities/:id/members/:userId/ban` | owner/mod | `{ reason }` |
| `GET` | `/admin/communities/pending` | admin | Moderation queue |
| `POST` | `/admin/communities/:id/review` | admin | `{ action: "approve" \| "reject", reason? }` |

Permission checks are server-side, in the handler. The UI hiding a button is never the control.

---

## 8. Posts, comments, reactions

| Method | Path | Auth | Notes |
|---|---|---|---|
| `GET` | `/feed` | full | `?cursor&limit&scope=global\|following&communityId`. **Refused in `recovery` scope** |
| `POST` | `/posts` | full | `{ body, communityId?, type? }` → 201 `{ id, status, reward }`. `status` is `pending_review` (not published) when the author is below the trust threshold |
| `GET` | `/posts/:id` | optional | Visibility enforced |
| `GET` | `/posts/:id/comments` | optional | Paginated |
| `POST` | `/posts/:id/comments` | full | `{ body, parentId? }` |
| `POST` | `/posts/:id/accept-comment/:commentId` | author | Marks a best answer |
| `POST` | `/content/:type/:id/reactions` | full | `{ kind }`. Idempotent — one reaction per member per target |
| `POST` | `/content/:type/:id/bookmark` | full | Toggles. 204 |
| `GET` | `/bookmarks` | full | Paginated |

`:type` is one of `post`, `comment`, `resource`, `project`.

---

## 9. Rewards (XP, coins, reputation)

| Method | Path | Auth | Notes |
|---|---|---|---|
| `GET` | `/rewards/me` | full | `{ xp, level, nextLevelXp, coins, reputation, credits, streak }` |
| `GET` | `/rewards/me/history` | full | Paginated ledger of XP/coin movements |
| `GET` | `/missions` | full | Active missions with progress |

Three separate systems, never merged: **XP** (progression, uncapped), **coins** (earned, spendable, never
cash-redeemable), **reputation** (never purchasable), plus **credits** (purchased, gated behind a flag).
All money-like records append to immutable ledgers — no `UPDATE` on a ledger row.

---

## 10. Learning

| Method | Path | Auth | Notes |
|---|---|---|---|
| `GET` | `/learning/courses` | none | `?category&difficulty&cursor&limit` |
| `GET` | `/learning/courses/:slug` | optional | Includes lesson list and the caller's progress |
| `GET` | `/learning/lessons/:id` | optional | Full lesson body when enrolled or free |
| `POST` | `/learning/courses/:id/enrol` | full | 201 / 409 if already enrolled |
| `PUT` | `/learning/lessons/:id/progress` | full | `{ status: "started" \| "completed" }`. Awards XP once |
| `GET` | `/learning/my-progress` | full | Per-course completion |

---

## 11. Resources library

| Method | Path | Auth | Notes |
|---|---|---|---|
| `GET` | `/resources` | none | `?type&q&cursor&limit` |
| `GET` | `/resources/:slug` | optional | |
| `POST` | `/resources` | full | Submitted resource → moderation queue |
| `GET` | `/admin/resources/pending` | admin | |
| `POST` | `/admin/resources/:id/review` | admin | `{ action: "approve" \| "reject", reason? }` |

---

## 12. Creator Studio

| Method | Path | Auth | Notes |
|---|---|---|---|
| `GET` | `/studio/workflows` | full | The guided workflows |
| `GET` | `/studio/workflows/:slug` | full | Steps, tips, deliverable |
| `GET` | `/studio/projects` | full | The caller's projects |
| `GET` | `/studio/projects/:id` | owner | |
| `POST` | `/studio/projects` | full | `{ workflowSlug, title }`. Creates the project + its steps |
| `POST` | `/studio/projects/:id/steps/:stepKey/complete` | owner | Idempotent; awards XP on first completion |
| `POST` | `/studio/projects/:id/share` | owner | Publishes to the community. 409 if already shared |

Guided workflows come first by design: open-ended creation tools are a later phase.

---

## 13. Games

| Method | Path | Auth | Notes |
|---|---|---|---|
| `GET` | `/games` | none | Available games |
| `GET` | `/games/:slug/leaderboard` | optional | `?period=daily\|weekly\|all-time` |
| `POST` | `/games/:id/sessions` | full | 201 `{ sessionId, seed, resumed }`. Session expires after 2 hours; re-calling resumes an open one |
| `POST` | `/games/sessions/results` | full | `{ sessionId, score, moves, durationMs }`. Bound to the stored session and its seed — the client cannot invent a score |
| `GET` | `/games/my-results` | full | Personal history + personal bests |

---

## 14. Notifications

| Method | Path | Auth | Notes |
|---|---|---|---|
| `GET` | `/notifications` | full | `?unread=true&cursor&limit` |
| `PATCH` | `/notifications/:id/read` | owner | 204 |
| `POST` | `/notifications/read-all` | full | 204 |

---

## 15. Moderation & safety

| Method | Path | Auth | Notes |
|---|---|---|---|
| `POST` | `/reports` | full | `{ targetType, targetId, reason, details? }`. Rate-limited |
| `GET` | `/admin/reports` | admin | `?status=open` |
| `POST` | `/admin/reports/:id/action` | admin | `{ action: "dismiss" \| "hide" \| "remove" \| "ban", reason }` |
| `GET` | `/admin/moderation-log` | admin | Paginated audit trail |
| `POST` | `/users/:username/block` | full | Mutual invisibility, 204 |

Every moderation action writes to `moderation_log` and `audit_logs` with the actor, target, reason and time.
Nothing is deleted silently.

---

## 16. Analytics

| Method | Path | Auth | Notes |
|---|---|---|---|
| `POST` | `/analytics/events` | optional | `{ events: [{ name, props }] }` — batched, max 50. Used to compute the North Star metric |
| `GET` | `/admin/analytics/overview` | admin | DAU/WAU/MAU, signups, content, retention cohorts |
| `GET` | `/admin/analytics/retention` | admin | Weekly Meaningfully Active Members — the North Star |

---

## 16a. Media

| Method | Path | Auth | Notes |
|---|---|---|---|
| `POST` | `/media?purpose=post\|avatar\|community\|resource\|studio` | full | Raw body upload. 201 `{ id, url, contentType, byteSize, purpose }` |
| `GET` | `/media/:id` | **none** | Public-by-link delivery. `Cache-Control: immutable`, stable `ETag`, `nosniff` + sandbox CSP |
| `DELETE` | `/media/:id` | owner/admin | 204. Soft-deletes the row and removes the bytes |
| `GET` | `/media/me/usage` | full | `{ usedBytes, objectCount, storageConfigured }` |

### Upload rules

- **Body is binary, not JSON** — the one documented exception to the JSON-only rule, and it is narrow
  (`BINARY_UPLOAD_ROUTES` in `index.ts`). Form-submittable content types (`multipart/form-data`,
  `application/x-www-form-urlencoded`, `text/plain`) are still rejected there, because those are the types an
  HTML form can send cross-origin *without* a preflight. Everything accepted still triggers a CORS preflight,
  so the CSRF property is preserved.
- **Images are re-encoded in the browser before upload.** A canvas pass to a 2048 px edge drops EXIF — including
  GPS coordinates — and typically cuts a phone photo from several MB to a few hundred KB. The server cannot do
  this without an image library, so a client that skips the step uploads unstripped bytes; that is a known gap.
- **The type is derived from the bytes.** JPEG, PNG, GIF, WebP, AVIF and PDF have magic-byte signatures;
  a zip or ELF claiming `image/png` returns `400`. The declared `Content-Type` is not trusted.
- **5 MB per file, 100 MB per member, 8 GB platform total.** The platform and member ceilings fail closed
  with `QUOTA_EXCEEDED` *before* the object is written — R2 has no spending cap, so this is the guard that
  keeps storage inside the free tier (`CAPACITY.md` §7).
- **Media is public by link.** The id is an unguessable UUID and delivery needs no session, so images can be
  embedded without an auth hop each. Consequence: **do not upload media belonging to a private group** until
  a signed-URL path exists.
- Delivery goes through the Worker, so each image costs one request against the 100,000/day budget on first
  load and **zero** on repeat loads thanks to immutable caching.

---

## 16b. Operations (admin)

| Method | Path | Auth | Notes |
|---|---|---|---|
| `GET` | `/admin/flags` | admin | Bare array of `{ key, enabled, description, rolloutPercent }` |
| `PATCH` | `/admin/flags/:key` | admin | Body `{ enabled: boolean }`. 404 for an unknown key, 400 for a non-boolean |
| `GET` | `/admin/posts/pending` | admin | Held posts with author + community context. `?limit=` capped at 50 |
| `POST` | `/admin/posts/:id/review` | admin | Body `{ decision: "approve" \| "reject", reason?: string }`. 409 if not awaiting review |

**Flags** are read only through `lib/flags.ts`, cached 60 s per isolate and **defaulting to off** when a row is
missing or the database is unreachable — a kill switch that fails open is not a kill switch. A write clears the
cache on the acting isolate immediately, so a toggle is effective at once there and within a minute elsewhere.
Currently enforced: `registration_open` (password **and** passkey signup), `uploads_enabled`, and
`community_creation_open` for non-admins. `monetisation_enabled` exists and stays off until the retention gate.

**Rejecting a post** sets its status to `removed`, because `posts.status` is constrained to
`draft | pending_review | published | removed` by migration 0003 and SQLite cannot widen a CHECK without a table
rebuild. The distinction between "rejected at review" and "removed later" lives in the audit log, which is what an
appeal would be judged against.

---

## 16c. Response hardening

Every response — success, error, 404, 401, preflight — carries:

| Header | Value |
|---|---|
| `X-Frame-Options` | `DENY` |
| `Content-Security-Policy` | `default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'` (a route may set a stricter policy; `frame-ancestors` is guaranteed either way) |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), payment=()` |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` — **production only** |

Applied centrally in the Worker entry point, so no route can forget them. Request bodies are capped before any
handler reads them: **64 KB** for JSON, **6 MB** on upload routes, via `Content-Length`.

---

## 16d. Posts: editing, deletion and attachments

| Method | Path | Auth | Notes |
|---|---|---|---|
| `PATCH` | `/posts/:id` | author or community moderator | `{ title?, body?, visibility?, mediaIds? }`. Sets `edited_at`, writes `post.edit` to the audit log |
| `DELETE` | `/posts/:id` | author or community moderator | Soft delete → `status = 'removed'`. Idempotent (200 on a second call) |

**Attachments.** `POST /posts` accepts `mediaIds: string[]` (max 4, display order). Every id is verified to
belong to the caller and to be live — a post cannot attach someone else's upload, and a deleted upload cannot
resurrect through a stored post. Reads return both `media_ids` (raw) and `media` (resolved):

```json
"media": [{ "id": "…", "url": "/api/v1/media/…", "contentType": "image/png",
            "byteSize": 1234, "width": null, "height": null }]
```

Resolution is **one query per page**, not one per post: a 20-post feed must not cost 20 reads against a
5M/day budget. Deleted objects are filtered at read time rather than trusted from the stored array.

**Deletion and XP.** Deleting does **not** refund XP. Otherwise publishing and deleting would be a farming
loop. The row survives as `removed` so comment replies, audit entries and the ledger stay consistent, and the
community's `post_count` is decremented but never below zero.

**Rejecting vs deleting.** A moderator rejecting a *pending* post also writes `removed`, with
`after_state.reason` recorded in the audit log — see §16b.

---

## 16e. Search

`GET /search?q=<term>&limit=5` — public (no auth), across posts, communities, courses and resources.

| Property | Behaviour |
|---|---|
| Minimum length | 2 characters, else `400` |
| Maximum length | **48 characters**, else `400` — D1 enforces SQLite's 50-character `LIKE` pattern limit, and the community/resource/course searches still use `LIKE` |
| Posts engine | **FTS5** (`posts_fts`, external content, porter stemming), ranked by `bm25()`. The response reports `postsEngine: "fts5"` |
| Other content | `LIKE` substring, unranked |
| Escaping | `LIKE` wildcards (`%`, `_`, `\`) are escaped. For FTS5 every token is quoted and internal quotes doubled, so `C++`, `foo-bar` and `NEAR(a b)` are searched for rather than parsed as operators |
| Privacy | Only `published` posts in `public`, `approved` communities; private groups excluded by name and description too |
| Empty result | `200` with `total: 0`, not a 404 |

**Why the engine is in the response.** If `posts_fts` is missing — a database restored from an older dump — search
falls back to `LIKE` rather than returning a 500, logs the failure, and reports `postsEngine: "substring"`. A
silently degraded index that nobody notices is how "search doesn't find my post" becomes a support ticket weeks later.

**Index maintenance.** `posts_fts` is external-content, so it stores terms rather than a second copy of the text —
relevant against D1's 500 MB database cap. Three triggers keep it current, and the update trigger passes the *old*
values to FTS5's `delete` command, because removing the new terms corrupts the index in a way that only surfaces later.
Proven end to end: an insert is searchable immediately, an update drops the old term and indexes the new one.

Ranking quality is still basic: `bm25()` with no field weighting, no synonym expansion, and no highlighting in the
UI (snippets are returned as plain text deliberately, so nothing can be injected into the DOM).

---

## 16f. Your data

`GET /users/me/export` — full session. Returns everything attributable to the caller as one JSON document:
account (identity, XP, level, streak, coins, credits, reputation), profile, interests, communities, up to 2,000
posts, comments, reactions and bookmarks, the XP and coin ledgers, lesson progress, game results, studio projects,
upload metadata, notifications, reports filed, and sessions. `formatVersion: 1` and `exportedAt` are included so a
support request can be answered against a specific export.

Deliberately **not** included: other people's content, moderation notes about the member, password hashes, and
media bytes (metadata only — a 100 MB archive is a different feature).

The policy that promises this is at `/privacy`, reachable without signing in, and describes only what the code
actually does — including the gap that full account deletion is by request rather than self-serve.

---

## 17. Not built yet

Route modules that exist as empty directories, plus known gaps. Nothing here has a stub endpoint that lies
about being functional.

- `modules/billing` — payments, credits purchase. **Blocked until Phase 5** and by the $0 mandate (no paid
  processor without a business decision).
- `modules/marketplace` — creator listings, payouts.
- `src/jobs` — Cron-triggered work (digest emails, streak decay, orphan pruning). Workers Cron Triggers are
  free; nothing is scheduled yet.
- Media upload **is built** (`POST /media`) with an enforced storage ceiling. Still missing: a card-free
  `db-blob` storage backend and an upload UI.
- Email verification, password reset by email, and any outbound email: **not implemented**. No email provider
  is connected, and on the Workers Free plan Cloudflare refuses any recipient that is not a verified address in
  the owner's own account. A free sender does exist (Brevo, 300/day, no card), but it would be a convenience
  layer above the offline recovery codes, never a replacement — `ZERO_COST_STACK.md` §5.5.
- Search is SQL `LIKE` + indexes. Fine at current scale, not a search engine.
- No E2E browser tests; passkey and recovery flows are covered by synthetic-authenticator scripts run against
  the live Worker.

---

## 18. Client

`packages/api-client` wraps every route above with types — `client.auth.login()`, `client.recovery.redeem()`,
`client.communities.list()`, and so on. Prefer it over raw `fetch` so that envelope parsing, error mapping and
`nextCursor` handling stay in one place.

```ts
import { createClient } from "@createsphere/api-client";
const client = createClient({ baseUrl: "/api/v1" }); // same-origin: cookies just work
const { data } = await client.feed.list({ scope: "global", limit: 20 });
```

### Caching contract

Public reads answer with a validator, so a repeat request costs headers rather than a body:

```
Cache-Control: public, max-age=0, stale-while-revalidate=30
ETag: W/"<length>-<hash>"
```

`max-age=0` is deliberate: the browser revalidates instead of trusting a stored copy, so a member who has just
created a community cannot be shown a list without it. `stale-while-revalidate` keeps the previous copy visible
during that revalidation, and the `ETag` makes it a `304` with an empty body.

**Any request carrying a session cookie gets `private, max-age=0, must-revalidate` instead** — never `public`. That
rule lives in `lib/httpcache.ts` and is enforced by the response helper, not by each route, because a route that
forgot it would be a leak rather than a slowdown. Personal endpoints (`/users/me`, notifications) stay `no-store`.
Mutations are always `no-store`.

Endpoints with the public policy: `/communities`, `/learning/courses`, `/resources`, `/search`, `/feed` (anonymous
only), `/openapi`, `/`.

