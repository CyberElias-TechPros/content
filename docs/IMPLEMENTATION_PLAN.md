# CreateSphere — Start-to-Finish Implementation Plan

**Purpose of this document:** the single plan that takes CreateSphere from the current foundation to a
launched product, and then to the monetised platform the README describes. Every phase has a task list and
explicit exit criteria. Nothing is marked done until its exit criteria are objectively true.

**Governing constraint:** absolute $0. See `ZERO_COST_STACK.md` for what is approved and what is rejected.

---

## 0. Where we are right now (verified, not asserted)

The foundation is built and running locally.

| Area | State | Evidence |
|---|---|---|
| Monorepo, TypeScript strict, shared packages | Done | `npm run typecheck` passes across all workspaces |
| Database schema — 13 migrations, 40+ tables | Done | All migrations apply cleanly to local D1 |
| Seed data | Done | 7 communities, 3 courses (9 lessons), 5 studio workflows (19 steps), 5 missions, 3 resources, 10 achievements |
| Auth — register, login, logout, session, RBAC | Done & tested | Register → login → `/auth/me` verified via HTTP |
| Communities — create, join, leave, moderated creation | Done & tested | Public/private/approval paths implemented; creation enters review |
| Posts, comments, reactions, bookmarks, accept-answer | Done & tested | Post created, XP awarded, `first_contribution` unlocked |
| Feed — interest-weighted + following + keyset pagination | Done & tested | Returns seeded content with ranking |
| Learning — courses, lessons, progress, XP on completion | Done & tested | Lesson completion awarded 25 XP |
| Creator Studio — guided workflows, saved answers, share | Done & tested | Project created, step completed (+5 XP), completion path wired |
| Games — session issue, result verify, anti-cheat, XP | Done & tested | Full-word list in 1s was correctly `flagged`, no XP awarded |
| Rewards engine — XP/coins/reputation/credits ledgers | Done & tested | Idempotency, daily caps, atomic batch, achievement unlock |
| Moderation — reports, admin queue, actions, audit | Done & tested | Report filed; non-moderator correctly received 403 |
| Notifications | Done | In-app list, unread count, mark read |
| Admin analytics — North Star, funnel, retention | Done & tested | WMAM and 5-stage funnel returned real numbers |
| Web client — 17 pages, MUI, Framer Motion | Built | Production build passes; code-split to 216 KB gzip entry |
| Unit tests | Done | 18/18 passing (progression, game engine, hashing, cursors, timezones) |
| Automated browser E2E | **Not started** | — |
| Deployment to real infrastructure | **Not started** | No Cloudflare account connected yet |

| Passkeys (WebAuthn) — primary auth | Done & tested | Sign-up, sign-in, add/remove, replay + tamper rejection; 9 unit tests with a synthetic authenticator, 18 end-to-end checks over HTTP |
| Password fallback | Done | Legacy accounts still work; passkey-only accounts are told exactly why |

**Still outstanding before any public exposure:**

1. ~~R1 — Password hashing CPU ceiling~~ → **resolved with passkeys** (`AUTH.md`).
2. **No deployment yet.** Everything runs against local D1.
3. ~~No account recovery~~ → **resolved with offline recovery codes** (`AUTH.md` §5). Ten single-use codes per
   batch, hashed at rest, redeemed into a scope-limited session that can only add a passkey or password.
   No email provider, no billing instrument.
4. **No bot protection.** Signup and code redemption are rate-limited by IP only. Cloudflare Turnstile is free
   with unlimited volume (`ZERO_COST_STACK.md` §5.1) — wire it on `POST /auth/register`,
   `/auth/webauthn/signup/options` and `/auth/recovery/redeem` before public signups. Cheap, and the
   vulnerability is real today.
5. **External monitoring.** Self-hosted checks cannot report their own outage. UptimeRobot (50 monitors,
   5-minute checks, no card) and Healthchecks.io (20 cron checks, BSD-3) are both free and both close a gap
   that the in-app analytics cannot: knowing the site is down, and knowing a Cron job silently stopped.
6. **Full-text search.** D1 has SQLite **FTS5** compiled in, so `LIKE`-based search can be replaced with
   BM25-ranked full-text search for no money and no vendor — a migration plus sync triggers
   (`ZERO_COST_STACK.md` §6). Do it when post volume makes `LIKE` visibly wrong.
7. **No owner alerting.** Nobody finds out about a quota wall until members hit it. Cloudflare Email Sending
   to a verified destination address is free and uncounted on every plan (§5.1) — a daily quota digest and an
   error digest close this for $0.
8. **No error tracking.** Workers Logs only keeps 3 days on Free. Sentry's Developer plan is free and cannot
   bill overage — 5,000 errors/month, events dropped past the cap (§5.2).
8b. ~~Storage adapter and uploads~~ → **built.** `lib/storage.ts` + `POST/GET/DELETE /media` with a code-enforced
   8 GB platform ceiling, 100 MB per member and 5 MB per file, type-sniffed against an allow-list. R2 is Class F
   (the owner's existing free tier). Remaining: a card-free `db-blob` backend so removing R2 degrades rather
   than breaks, and a UI for uploads.
9. **No browser E2E.** Passkey and recovery flows are verified with synthetic authenticators against real HTTP,
   because the dev sandbox has no headless browser. **Playwright in CI** closes this for real browsers.
10. **No machine-readable API contract.** `API_REFERENCE.md` is hand-written and can drift. Emit **OpenAPI** from
    the route table, render it with **Scalar**, and assert the spec in CI so drift fails the build.
Both were adopted from the alternative-stack proposal — see `STACK_DECISIONS.md` §7, which also records why
Neon, Better Auth, Backblaze B2 and pg-boss were rejected with measurements.

---

## 1. Phase map

| Phase | Name | Duration | Outcome |
|---|---|---|---|
| **P0** | Foundation | ✅ complete | Running skeleton with real data, real auth, real XP |
| **P1** | Harden & deploy | 2 weeks | It is live on a URL and cannot be trivially broken |
| **P2** | Retention loop closes | 3 weeks | A new member can complete the full daily loop unaided |
| **P3** | Content & media | 3 weeks | Members can upload images; lessons can carry video |
| **P4** | Moderation at scale | 2 weeks | Abuse is handled without the founder reading every post |
| **P5** | Beta launch | 4 weeks | 500 real members, measured retention |
| **P6** | Monetisation | 4 weeks | Ads, premium, coins shop — only if retention justifies it |
| **P7** | Marketplace, sponsorship, AI | 6 weeks | The remaining revenue streams and native AI |
| **P8** | Mobile (Expo) | 6 weeks | Android + iOS sharing the same API |

Total: roughly 30 working weeks at one full-time builder, less with focus on the critical path.
**P0–P2 is the only part that matters right now.** Everything after P5 depends on retention data that does
not exist yet, and should be re-planned once it does.

---

## 2. Phase 1 — Harden & deploy (2 weeks)

Goal: a real URL, a real database, and no known way to break it.

### Tasks

1. ~~Resolve R1 (auth CPU)~~ — **done, passkeys shipped.** Remaining decision: whether the hosted free
   tier offers password fallback at all (§7 R1).
2. **Create Cloudflare resources** — production + staging D1 databases, two R2 buckets, two Workers.
   No billing details added. Confirm the account is on the Free plan.
3. **Wire `wrangler.toml`** with real `database_id` values; move secrets to `wrangler secret put SESSION_SECRET`.
4. **Apply migrations to staging, then production.** Record the applied version in `docs/DEPLOY.md`.
5. **Deploy the API; deploy the web build** (Workers static assets, same origin as the API so cookies stay first-party).
6. **CI on GitHub Actions** (free tier): typecheck, unit tests, build, migration dry-run on every push to `main`.
7. **Error and quota handling** — verify the 503/429 paths render honest messages, not blank screens.
8. **Baseline observability** — Workers Logs, plus a daily query against D1 writing `daily_metrics`.
   Add Sentry (free Developer plan, 5,000 errors/month, no overage billing) for the API and the web client.
9. **Owner alerting** — Cron Trigger compares today's usage against the 60% thresholds and emails a verified
   destination address via Cloudflare Email Sending. Free and uncounted. This is how a quota wall is discovered
   by the owner instead of by members.
10. **Bot defence** — Turnstile on register, passkey signup options and recovery redeem. Unlimited challenges,
   no fee, no Cloudflare DNS requirement.
11. **Backup procedure** — nightly `wrangler d1 export` committed to a private repo or R2 (D1 Time Travel is 7 days on Free).
12. **Security pass** — walk every endpoint and confirm: auth required where it should be, ownership checked,
    no IDOR, no mass assignment, rate limits on all writes.
13. **Accessibility pass** — keyboard navigation, focus states, contrast, form labels, `aria-label` on icon buttons.
14. **Empty/loading/error states** — every page must have all three. No blank screens anywhere.

### Exit criteria

- [ ] Live URL serves the app and `GET /api/v1/health` returns `ok` from production.
- [ ] Migrations applied to production; a fresh clone can reproduce the schema in one command.
- [ ] CI is green on `main` and blocks merges that fail typecheck or tests.
- [ ] Auth decision recorded in `docs/ZERO-COST-STACK.md` §2 and implemented.
- [ ] Deleting any single record type in staging does not break the app (empty states hold).
- [ ] A backup restores into a scratch database successfully.
- [ ] No secret, key, or credential in the repository.

---

## 3. Phase 2 — Close the retention loop (3 weeks)

Goal: a brand-new member can arrive, find their people, do something meaningful, see progress, and have a
reason to return tomorrow — with no founder involvement.

This is the phase that decides whether CreateSphere is a product or a demo.

### Tasks

0. **Presence and live activity** — Durable Objects are free within 100,000 requests/day and 13,000 GB-s/day
   (`ZERO_COST_STACK.md` §5.1). One hibernating object per community gives live "who's online", live post
   counts and a live leaderboard. For a community product, visible activity is the cheapest retention lever
   available, and it costs nothing. Polling alternatives burn the Workers request budget instead.
1. **Onboarding quality** — after interest selection, immediately show 3 recommended communities and 1
   starter course. Measure drop-off at each step.
2. **First-session wins** — guarantee the first 10 minutes contains one earned XP event and one visible
   level-progress movement. Currently onboarding alone grants 10 XP; that is not enough.
3. **Daily mission generation** — a Cron Trigger creates daily/weekly missions from a template table.
   Currently missions are seeded with fixed windows and will expire.
4. **Mission completion + claim flow** — `mission_progress` is incremented; add the claim step, the reward
   grant, and the celebration UI.
5. **Streak integrity** — streaks must respect member timezones (the helper exists; wire it everywhere) and
   must show a "streak at risk" state.
6. **Notifications that matter** — reply to your post, accepted answer, achievement, mission reset, level up.
   Digest instead of per-event spam; respect `notification_settings`.
7. **Feed quality** — add "because you're in X" attribution, mute/block filtering, and remove the
   interest-match join if D1 row-read cost proves too high (measure it).
8. **Search** — one input, results across posts, courses, resources and communities. `LIKE`-based for now,
   indexed, with a documented row-read budget.
9. **Profile completeness** — avatar upload (depends on P3), bio, links, and a visible contribution history.
10. **Weekly challenge** — one community challenge per week with a leaderboard and a participation badge.
11. **Instrumentation** — fire `analytics_events` for the full funnel: signup, onboarding step, first post,
    first lesson, first project, day-2 return, day-7 return.
12. **Session-quality guardrails** — cap session length prompts, no infinite scroll without a natural end.

### Exit criteria

- [ ] A new member reaches level 2 within their first session, unaided.
- [ ] Missions reset daily without manual intervention, verified over 3 consecutive days.
- [ ] Streaks survive a timezone change and a 24-hour gap correctly (unit-tested).
- [ ] Every notification type can be individually muted, and muting is respected server-side.
- [ ] Day-1 and day-7 return rates are measurable from `analytics_events` in the admin dashboard.
- [ ] Ten unmoderated testers complete onboarding without asking a question.

---

## 4. Phase 3 — Content & media (3 weeks)

Goal: lessons and posts can carry images and video, without breaking the R2 free tier.

### Tasks

1. **Media pipeline** — presigned upload flow: client requests a URL, uploads directly to R2, then confirms.
   Server validates mime type and size before issuing the URL.
2. **Client-side compression** — resize and re-encode images in the browser before upload (Canvas/`createImageBitmap`).
   This is the single biggest R2 and bandwidth saver.
3. **Signed read URLs** — private media must not be publicly guessable; use time-limited signed URLs.
4. **Orphan pruning** — a scheduled job deletes `media_assets` with no referencing post/profile after 24h.
5. **Lesson video** — support a private YouTube/Vimeo embed and a direct MP4 in R2 with a strict size ceiling.
6. **Resource files** — allow file attachments on resources (PDF, template files), same pipeline.
7. **Authoring tools** — an internal admin UI to create and edit courses, lessons and workflows without SQL.
   Right now content is seeded; that does not scale past launch.
8. **Content templates for seeding** — the launch catalogue: 10 courses, 20 workflows, 50 resources, written
   to a real standard, not filler. This is the most underestimated task in the plan.

### Exit criteria

- [ ] Image upload works end-to-end and the stored object is under 300 KB for a typical photo.
- [ ] R2 usage after 100 uploads + 1,000 reads is measured and documented against the free tier.
- [ ] Orphaned media is pruned automatically; verified by seeding orphans and waiting a cycle.
- [ ] A non-author cannot edit or delete another member's course, lesson or resource.
- [ ] The launch catalogue is complete and reviewed by a human for accuracy.

---

## 5. Phase 4 — Moderation at scale (2 weeks)

Goal: abuse is handled by a system plus a small team, not by the founder reading everything.

### Tasks

1. **Automated pre-screening** — a local word/pattern list plus a URL/duplicate check, run at post time.
   Zero external calls, zero cost. Flag for review rather than block, except for hard categories.
2. **Trust tiers** — new members' content is reviewed; `trusted` and `steward` tiers post freely. Tiers derive
   from `reputation_scores`, never from payment.
3. **Community-level moderation UI** — owners and moderators approve pending members and pending posts inside
   their own community. Currently only admins can review.
4. **Appeals** — a sanctioned member can appeal once; the appeal is a first-class record with its own queue.
5. **Moderator workload view** — queue depth, time-to-first-action, and per-moderator throughput.
6. **Policy documents** — Community Guidelines, Terms, Privacy Policy, and a data-deletion path. These are
   launch requirements, not paperwork.
7. **CSAM and illegal-content handling** — an explicit escalation path and a named reporting route. This is a
   legal obligation in most jurisdictions and must exist before public signups.
8. **Rate limiting by trust tier** — new accounts get tighter limits; the limits table already supports it.

### Exit criteria

- [ ] A spam post from a new account is held for review, not published.
- [ ] A community moderator can clear their own queue without admin rights.
- [ ] Every moderation action has a matching `audit_logs` row.
- [ ] An appeal can be filed and resolved end-to-end.
- [ ] Guidelines, Terms and Privacy Policy are published and linked from signup.

---

## 6. Phase 5 — Beta launch (4 weeks)

Goal: 500 real members and a defensible answer to "do they come back?"

### Tasks

1. **Seed before opening** — 7 communities must have real conversations before signups open. An empty
   community is worse than no community.
2. **Closed beta** — invite 50–100 people first. Watch, fix, then widen. Do not open publicly on day one.
3. **Weekly retention review** — WMAM, D1, D7, D30. If D7 is below 15%, stop adding features and fix retention.
4. **Onboarding interviews** — 10 recorded sessions of new members. Where they hesitate is the roadmap.
5. **Performance budget** — first contentful paint under 2s on a mid-range Android over 4G; measure with
   real devices, not a desktop browser.
6. **Load test within free-tier limits** — confirm the app degrades honestly at 100k requests/day.
7. **Support path** — a contact route that a member can actually reach you through.

### Exit criteria

- [ ] 500 members, of whom at least 150 are weekly meaningfully active.
- [ ] D7 retention measured and above the agreed floor (recommend ≥15% for a new network).
- [ ] No P0/P1 bugs open for more than 48 hours.
- [ ] Every community has at least one post from the last 7 days.
- [ ] The free-tier ceilings have been respected for 4 consecutive weeks with no overage.

**Decision gate:** if retention is below target, **do not proceed to Phase 6.** Monetising a product nobody
returns to shrinks the audience; it does not fund it.

---

## 7. Phase 6 — Monetisation (4 weeks)

Only after the Phase 5 gate passes. Each stream ships independently, behind a feature flag that is off by
default, and every one of them must not degrade the free core.

### Tasks

1. **Ads** — start with a single, clearly-labelled sponsor slot in the feed and a rewarded ad for an optional
   perk. Never in lessons, DMs, or creation flows. Provider: an ad network with a real free/no-minimum
   programme, or direct sponsor deals (which cost nothing and pay better at this size).
2. **Premium subscription** — advanced Studio workflows, no ads, bonus credits, premium resources. Needs a
   payment provider that is Class B/C or a merchant-of-record; document its fees honestly before enabling.
3. **Credits** — the AI quota system. Reserve → consume → refund, all through the `credit_transactions` ledger.
   Never a "use now, bill later" path.
4. **Coins shop** — cosmetic only (frames, themes, titles). Coins are earned, never bought with real money,
   never cashed out.
5. **Entitlement checks** — one server-side function answers "can this member access X?" Everything reads it.
6. **Tax and receipts** — do not enable paid features without a plan for VAT/sales tax and refunds.
7. **Ad-load testing** — measure retention impact of ads on a cohort before rolling to everyone.

### Exit criteria

- [ ] Each stream is behind a flag and can be disabled without a deploy.
- [ ] Turning ads off restores the exact prior experience.
- [ ] Credit balances reconcile against the ledger to the row, in a test that runs in CI.
- [ ] No free-core feature is gated behind payment.
- [ ] Refund and cancellation flows exist and are tested.

---

## 8. Phase 7 — Marketplace, sponsorship, native AI (6 weeks)

### Tasks

1. **Marketplace** — listings, review, purchases, seller payouts, platform fee. Payouts are the hard part and
   likely require a payment provider that charges fees. Model the unit economics before building.
2. **Sponsorship** — campaign records, placement slots, simple impression/click counts from first-party
   events (no third-party tracker).
3. **Native AI** — if and only if a genuinely free inference path exists (browser-local models via
   WebGPU/WASM, or a provider with a permanent free tier and no card). Otherwise stay guided: the prompt
   templates in Studio already deliver most of the value at zero marginal cost.
4. **Model routing abstraction** — `AIProvider` interface with a `disabled` default implementation. Never
   hard-code a vendor.

### Exit criteria

- [ ] Every new money path writes to `orders` and `payment_events` with an idempotent webhook handler.
- [ ] AI generation is impossible to trigger for a member with zero credits.
- [ ] Marketplace payouts reconcile; the platform never pays out more than it received.

---

## 9. Phase 8 — Mobile (6 weeks)

### Tasks

1. **Expo app** in `apps/mobile`, reusing `packages/types`, `packages/validation`, `packages/api-client`,
   `packages/game-engine` verbatim.
2. **Native navigation** mirroring the web IA: Home, Community, Learn, Studio, Play, Profile.
3. **Offline-first play** — the word search already runs locally; cache the daily puzzle.
4. **Push notifications** — Expo push is free; respect the same preference settings as web.
5. **Store submission** — Apple Developer ($99/yr) and Google Play ($25 one-off) are **not free**. This is a
   hard conflict with the $0 mandate and needs an explicit owner decision before Phase 8 begins.
   Expo's free tier covers 15 Android + 15 iOS builds/month with 1,000 OTA MAU and **cannot incur overage**,
   but its terms restrict it to pre-revenue projects under $1,500/month revenue — so it is a development
   runway, not a permanent home (`ZERO_COST_STACK.md` §5.3).

### Exit criteria

- [ ] The same API serves web and mobile with no forked business logic.
- [ ] Offline play works with the network disabled.
- [ ] App is in review on both stores (funding decision required first).

---

## 10. Risk register

| # | Risk | Impact | Mitigation | Owner |
|---|---|---|---|---|
| **R1** | ~~Password hashing exceeds Workers Free CPU~~ → passkeys shipped | Resolved for passkey accounts | Passwords remain a fallback that needs Class A/F hosting; decide whether to offer them on the free tier | Owner |
| **R11** | ~~Member loses every passkey and has no password~~ → **resolved** | Was high — permanent account loss | Offline single-use recovery codes redeem into a `recovery`-scope session that can only add a passkey or password. Verified 21/21 over HTTP. Firebase evaluated and rejected: email-link sign-in is capped at 5/day on Spark and everything usable needs Blaze, i.e. a billing instrument | Done |
| R2 | Empty communities at launch kill retention | High | Seed 7 communities with real content before signups; closed beta first | Founder |
| R3 | Feature sprawl before retention is proven | High | Phase 5 decision gate is binding; monetisation waits | Owner |
| R4 | XP farming via low-effort posts | Medium | Daily caps, trust tiers, idempotency, moderation | Built |
| R5 | D1 100k writes/day exhausted by analytics | Medium | Batch analytics, aggregate counters, 60% alert threshold | Phase 2 |
| R6 | R2 10 GB fills with uncompressed images | Medium | Client-side compression before upload, orphan pruning | Phase 3 |
| R7 | Single-builder bus factor | High | Documented runbooks, seeded demo data, no undocumented manual steps | Ongoing |
| R8 | Legal exposure (illegal content, GDPR) | High | Phase 4 policy docs + reporting route before public signups | Phase 4 |
| R9 | Mobile store fees violate $0 | Medium | Explicit funding decision before Phase 8 | Owner |
| R10 | ~~AI cost runaway if native AI ships~~ → **contained by the platform** | Low | Workers AI on Workers Free **has no billing path**: 10,000 Neurons/day, and past that requests fail with an error (`ZERO_COST_STACK.md` §6). No card on file means no runaway is possible. Frontier models that require Workers Paid are excluded by name. The credit ledger stays as the product-level spend control | Phase 7 |

---

## 11. Launch checklist (all must be true on the same day)

**Product**
- [ ] Signup → onboarding → first meaningful action works on a clean device.
- [ ] Every page has empty, loading and error states.
- [ ] No dead buttons. Every control either works or does not render.
- [ ] Mobile web layout works at 360 px width.

**Trust & safety**
- [ ] Report flow works and lands in a queue someone reads daily.
- [ ] Guidelines, Terms, Privacy Policy published.
- [ ] Illegal-content escalation path documented and reachable.
- [ ] Moderator accounts exist and are trained on the queue.

**Security**
- [ ] No secrets in the repo. Session secret rotated for production.
- [ ] Auth, ownership and rate limits verified on every write endpoint.
- [ ] Data deletion path tested end-to-end.

**Operations**
- [ ] Backups running daily and one restore verified.
- [ ] Quota dashboard checked; alerts at 60% of every ceiling.
- [ ] Cost of running for the last 30 days is provably $0.

**Measurement**
- [ ] WMAM, D1, D7 and D30 are all computable from data.
- [ ] Admin dashboard shows the North Star metric without a SQL query.

---

## 12. Explicit non-goals for the first launch

Written down so they stay out: live streaming, real-time chat/DMs, native AI generation, multiple games,
tournaments, recommendation ML, video hosting, public API, third-party app integrations, dark mode,
localisation beyond English, and any paid service of any kind.

Each one is a distraction until retention is proven.

---

## 13. Immediate next actions (this week)

1. **Owner decision on R1** (auth CPU) — everything else on the critical path waits on it.
2. Point `wrangler.toml` at real staging D1 + R2 resources and deploy staging.
3. Add GitHub Actions CI (typecheck + tests + build).
4. Add the Cron Trigger skeleton for daily mission generation.
5. Write the three policy documents — they gate the beta, and they take longer than expected.
