# Architecture & Conventions

## 1. Repository layout

```
apps/web                  React + Vite + MUI client (web-first MVP)
packages/types            Shared domain types (mirrors the D1 schema)
packages/validation       Shared Zod schemas — API is authoritative, client is UX only
packages/shared-config    XP table, levels, achievements, feature constants
packages/api-client       Typed fetch client used by web (and later Expo)
packages/ui               MUI theme + shared visual primitives
packages/game-engine      Pure, deterministic word-search generator (runs offline)
services/api              Cloudflare Worker — modular monolith
  src/lib                 errors, response envelope, router, db, crypto, validation
  src/middleware          auth (sessions), permissions (server-side RBAC), rate limiting
  src/modules/<domain>    routes.ts per domain; engine.ts for the rewards engine
  migrations/             D1 migrations, numbered, forward-only
scripts/seed.sql          Idempotent seed data (communities, courses, workflows, missions)
docs/                     This file, the plan, and the zero-cost register
```

## 2. Why a modular monolith

The README specifies domain separation but not physical microservices. One Worker, one database, one
deploy — with **hard seams between domains**: each domain owns its routes and its tables, and cross-domain
effects go through a named function (e.g. `awardReward`), never through another domain's SQL.

This keeps cold starts fast (Workers Free has a 10 ms CPU budget), keeps the deploy simple, and still lets
any domain be extracted later if it ever needs to be.

## 3. Request lifecycle

```
Request → /api/v1 prefix check → router match → authenticate (session cookie → DB)
        → auth requirement → CSRF content-type check → handler → envelope
```

Every response is `{ data, meta: { requestId, nextCursor?, hasMore? } }`.
Every error is `{ error: { code, message, requestId, details? } }` with a stable code:

`VALIDATION_ERROR` `UNAUTHENTICATED` `FORBIDDEN` `NOT_FOUND` `CONFLICT` `RATE_LIMITED`
`DEPENDENCY_UNAVAILABLE` `FEATURE_DISABLED` `QUOTA_EXCEEDED` `INTERNAL`

## 4. Security model

| Concern | Implementation |
|---|---|
| Primary auth | WebAuthn passkeys — no shared secret, ~1 ms CPU. Full model in `AUTH.md` |
| Sessions | 32-byte random token in an `HttpOnly; Secure; SameSite=Lax` cookie; only a SHA-256 hash is stored; revocable server-side; 30-day expiry |
| Passwords (fallback) | PBKDF2-SHA256, per-user salt, constant-time comparison. Optional — accounts may have none (`has_password = 0`) |
| Authorisation | Enforced in `middleware/permissions.ts` **and** re-asserted in each handler. The client never decides access |
| CSRF | SameSite=Lax + all mutations require `Content-Type: application/json` |
| Enumeration | Login returns one uniform error for wrong email and wrong password |
| Abuse | Per-action fixed-window rate limits in D1 (login, register, post, comment, report, game) |
| Privilege | `role` on the user; community roles (owner/admin/moderator/member); a moderator cannot action a report about their own content |
| Audit | `audit_logs` is append-only and written for registration, posting, moderation and reviews |

## 5. The economy: four separate systems

This is the invariant the whole product depends on. It is enforced in `modules/rewards/engine.ts`, which is
the **only** code path allowed to award anything.

| System | Table(s) | Spendable | Purchasable | Purpose |
|---|---|---|---|---|
| XP | `xp_events` (append-only ledger) + `user_progress` (derived) | No | No | Levels and titles only |
| Coins | `coin_transactions` (ledger) + `coin_balances` (derived) | Yes | No (earn-only); cannot be cashed out | Cosmetic shop |
| Reputation | `reputation_events` (ledger) + `reputation_scores` | No | **Never** | Trust signals, answer acceptance |
| Credits | `credit_transactions` (ledger) + `credit_balances` | Yes, for AI usage | Yes (real money, later) | Metered AI operations only |

Guarantees enforced in code and schema:
1. Clients send an **action**, never an XP amount.
2. Every award requires an `idempotency_key` with a `UNIQUE` constraint — retries cannot double-credit.
3. Daily caps (`XP_DAILY_CAPS`) exist only for repeatable actions.
4. Ledger writes and counter updates happen in one `DB.batch()` (atomic).
5. No `UPDATE` ever mutates a ledger row; corrections are new compensating rows.

## 6. Data conventions

- IDs are `TEXT`. Runtime ids are UUIDs; seed ids are readable slugs (`com_aicreators`). Never assume UUID.
- Timestamps are ISO-8601 UTC strings (`strftime('%Y-%m-%dT%H:%M:%fZ','now')`).
- Pagination is **keyset** on `(created_at, id)` — never `OFFSET`.
- JSON columns hold `TEXT` and are parsed at the boundary (`parseJson`).
- Migrations are numbered and forward-only. Never edit an applied migration; add a new one.
- `ON DELETE CASCADE` for owned content, `RESTRICT` for anything money-like or authored-by-reference.

## 7. Client conventions

- TanStack Query owns server state; component state is local UI only.
- `packages/validation` runs client-side for fast feedback and again on the server for truth.
- Route-level code splitting; the landing and auth pages stay eager.
- Markdown in lessons is rendered by a small dependency-free renderer (no `dangerouslySetInnerHTML`).
- Mobile (Expo, P2) reuses `packages/types`, `packages/validation`, `packages/api-client`, `packages/game-engine`.

## 8. Running it

```bash
npm install
npx wrangler d1 migrations apply createsphere-db --local --cwd services/api
npx wrangler d1 execute createsphere-db --local --file=../../scripts/seed.sql --cwd services/api
npm run dev:api     # http://localhost:8787
npm run dev         # http://localhost:5173  (proxies /api to 8787)
npm test            # unit tests
npm run typecheck   # all workspaces
```

Health check: `GET /api/v1/health`. Route list: `GET /api/v1/`.

## 9. Known gaps in the current foundation

Honest list — these are planned, not forgotten:

- **No media upload endpoint yet.** R2 binding and `media_assets` table exist; the upload/sign path is Phase 3.
- **No password reset or email verification flow.** Tables exist; delivery is intentionally deferred. There is
  no free way to email an arbitrary member: Cloudflare Email Sending on Workers Free refuses non-verified
  recipients, and third-party senders are a new billing relationship (`ZERO_COST_STACK.md` §5.3). Account
  recovery is therefore offline codes, not reset links.
- **No realtime channel yet.** Polling only. Durable Objects are free within 100,000 requests/day
  (`ZERO_COST_STACK.md` §5.1), so presence and live activity are a build decision, not a budget one.
- **No account recovery for passkey-only accounts.** This is the sharpest remaining gap — see `AUTH.md` §4.
- **No scheduled jobs wired.** `job_runs` exists; mission refresh and rate-limit pruning need a Cron Trigger.
- **Community post approval is partially wired** — `require_post_approval` gates creation, but there is no moderator approval UI for pending posts.
- **Search is `LIKE`-based** and will not scale past roughly 100k posts.
- **No end-to-end browser tests.** Typecheck, production build and API integration tests pass; UI flows are verified manually.
