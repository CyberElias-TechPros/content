# $0 launch plan — every part of the app, verified against the repo

This is the authoritative launch document. It is generated from the repository as it stands
(`83 routes`, `86 operations`, `80 OpenAPI paths`, `20 web pages`, `16 migrations`, `83 tables`), not from
memory. Where a claim could not be verified from the code or a provider's docs, it says so.

---

## 0. Verdict

**Yes — a $0 launch of the web MVP is achievable with what exists**, on one condition that is not mine to
make: **a domain decision** (§4.1). Everything else is either already built, or is work I can do without you.

Three honest qualifications:

1. **$0 recurring ≠ $0 ever.** A domain (~$10–15/yr) is the single unavoidable cost, and it is load-bearing
   for passkeys, email and routing. Mobile store fees land later, at the mobile milestone.
2. **Your R2 account already contains a payment method** (enabling R2 required one). We never *use* that
   ability — the ceilings in §3 keep us inside the free allowance — but it exists, so the discipline is
   enforced in code rather than trusted.
3. **"$0 launch" is not the same as "survives success".** Capacity is ~2,000–2,500 daily active members
   (`CAPACITY.md`). Launching is free; going viral is not. That is a *deliberate* boundary, not a surprise.

---

## 1. What "launch" means here

A closed beta that a stranger can complete end-to-end without help:

> Land → understand the product → sign up with a passkey → pick interests → join a community →
> read the feed → contribute (post/comment/reaction) → earn XP and see progress → enrol in a course and
> complete a lesson → start a Creator Studio project → play a game → come back the next day and find
> something new.

**Out of scope for launch, by decision:** payments, marketplace, advertising, sponsorship, credits, native
AI, mobile apps, realtime presence. Each has a documented trigger in §6.

---

## 2. Readiness matrix — every surface, verified in the repo

Legend: **Built** = code exists and is exercised by tests or e2e · **Partial** = API exists, not reachable from
the UI (or vice versa) · **Missing** = not implemented · **Blocked** = waiting on you.

| # | Surface | API | UI | Launch blocker | Notes |
|---|---|---|---|---|---|
| 1 | **Auth — passkeys** | Built (17 routes) | Built | — | 18 e2e checks; RP config derived in dev, required in prod |
| 2 | **Auth — passwords** | Built | Built | — | Fallback only; CPU-expensive path documented |
| 3 | **Account recovery** | Built | Built | — | 21 e2e checks; scope-limited session, single-use codes |
| 4 | **Profiles & onboarding** | Built (6) | Built | — | Interests weight the "For you" feed |
| 5 | **Communities** | Built (10) | Built | — | Public + private group, join policies, moderation queue |
| 6 | **Feed, posts, comments, reactions** | Built (9) | Built | — | Keyset pagination; trust-gated `pending_review` |
| 7 | **Media upload** | **Built (4)** | **Missing** | ⚠️ **Partial** | API + ceilings done this week; no UI, and `posts` do not yet accept `media_urls` |
| 8 | **Learning Academy** | Built (6) | Built | — | Courses, lessons, progress, XP |
| 9 | **Creator Studio** | Built (7) | Built | — | Guided workflows, steps, share |
| 10 | **Games** | Built (5) | Built | — | Server-side score validation; word search runs client-side |
| 11 | **Resource library** | Built (5) | Built | — | Submission → review queue |
| 12 | **XP / coins / reputation** | Built (3) | Built | — | Separate systems, immutable ledger, idempotency keys |
| 13 | **Notifications** | Built (3) | Built | — | In-app only; email/push are later layers (§6) |
| 14 | **Moderation & safety** | Built (5) | **Partial** | ⚠️ | Reports, bans, blocks, audit log done; **no `pending_posts` queue in the admin UI** |
| 15 | **Admin** | Built (3) | Built | — | Community + resource queues; analytics overview |
| 16 | **Analytics / North Star** | Built (3) | Built | — | **Server-derived** — `weekly_active_members` is written by the rewards engine on qualifying actions, so WMAM is real without client tracking or a Cron job |
| 17 | **Search** | Partial (`LIKE`) | **Missing** | ⚠️ | API accepts `q` on communities/resources; **no search UI**, and FTS5 is not yet wired |
| 18 | **Email (Brevo)** | **Missing** | — | ⚠️ | No provider connected; needs a domain you own (§4.1) |
| 19 | **Web Push** | **Missing** | Missing | No | Nice retention layer, not required to launch |
| 20 | **Bot protection (Turnstile)** | **Missing** | Missing | ⚠️ **Security** | Signup is IP-rate-limited only. Free, unlimited, needs keys from you |
| 21 | **Cron jobs** | **Missing** | — | No | Missions currently seeded with fixed windows; daily generation is a Phase 2 item |
| 22 | **Browser E2E (Playwright)** | — | — | No | Our flows are verified by synthetic authenticators + real HTTP instead |
| 23 | **Deployment** | — | — | 🚫 **Blocked** | `npm run preflight -- production` names all three blockers precisely; they are yours to unblock (§4.2) |
| 24 | **Monetisation** | Schema only, flags off | — | No (by design) | `billing` + `marketplace` are empty modules; Phase 6 |

**Nothing in the repo is fake.** A scan for `TODO`/`FIXME`/`mock`/`lorem` found zero hits (only legitimate
`placeholder` props in a form). The one place the product *claimed* something it did not have — an advertised
`/api/v1/openapi` endpoint — was fixed in this pass: it now generates a real spec from the route table
(80 paths, 86 operations).

---

## 3. The $0 guarantee — how it is actually enforced

Intent is not a control. Each of these is either a hard platform property or a line of code.

### 3.1 What cannot bill you

| Service | Why it cannot charge |
|---|---|
| Workers Free | Over quota returns **error 1027**; no overage billing path exists on Free |
| D1 | Over quota, reads/writes **fail**; storage cap blocks inserts |
| Queues | Over quota, operations fail |
| Workers AI | Over quota, requests **fail** — no billing path on a Free account |
| Brevo Free | 300/day, then the API refuses; **no card on file** |
| UptimeRobot / Healthchecks.io / Sentry Developer | No card; over-quota means dropped checks/events |
| GitHub Actions | Over minutes, jobs are refused |

### 3.2 What *can* bill, and the guard

| Service | Risk | Guard |
|---|---|---|
| **R2** | A card is on the account (required to enable it). No hard spend cap exists — alerts only notify | **Code ceilings**: 8 GB platform (80% of free), 100 MB/member, 5 MB/file, checked *before* write, failing closed. `lib/storage.ts` |
| Domain registrar | Renewal | Annual, manual, ~$10–15. Never automatic |
| App stores (later) | One-time + annual | Explicit decision before the mobile milestone |

### 3.3 The rule that produced this table

> A free tier is usable only if exhaustion is an **error, not a bill** — and only if the thing that exhausts
> does not also break your monitoring.

### 3.4 Weekly tripwire — ten minutes, five checks

Run this every Monday. It is the difference between "free" and "surprised".

1. Cloudflare dashboard → Workers **requests/day** and D1 **rows written/day** vs 100,000 (alert at 60%).
2. D1 **database size** vs 500 MB (alert at 350 MB).
3. R2 **storage** vs 8 GB ceiling, and **Class A ops** vs 1M/month.
4. Cloudflare **Billing → invoices** shows **$0.00**. Any other number is an incident.
5. Brevo **sends today** vs 300, and that the account is not approaching 4-month inactivity.

---

## 4. Launch blockers, in order

### 4.1 Your decision: the domain 🚫

Passkeys bind to the RP ID for life; the same domain also carries Brevo's sender and Email Routing's MX.
Two legitimate options, and I will not choose for you:

| Option | Consequence |
|---|---|
| **A. Ship on a `*.workers.dev` subdomain** | $0 now. Passkeys work. Moving later invalidates every passkey — survivable *only* because recovery codes exist, and it means every member re-registers a device |
| **B. Buy a domain (~$10–15/yr)** | One unavoidable cost, decided once, never revisited. Passkeys, email and routing all work immediately and permanently |

My recommendation is **B before public signups**, because option A's cost is paid later by your members in
confusion rather than by you in dollars.

### 4.2 Your credentials 🚫 (never send secrets to me)

1. `npx wrangler d1 create createsphere-db` → paste the returned **database_id** (an identifier, not a secret).
2. Confirm the R2 bucket name (`createsphere-media`) exists in your account.
3. `npx wrangler secret put SESSION_SECRET` — you generate and set it; I should never see it.
4. `WEBAUTHN_RP_ID` and `WEBAUTHN_ORIGIN` once §4.1 is decided. Production **throws** without them, by design.

### 4.3 My work, no dependency on you

Ordered by launch impact:

1. **Media UI + post attachments** — the API exists and is tested; nothing uses it yet. Wire `media_urls` into
   post creation and add an uploader to the composer and avatar settings.
2. **Turnstile** — gated on env vars, active the moment keys exist. Signup currently has IP rate limiting only.
3. **Pending-posts moderation queue** — posts already enter `pending_review`; admins have no screen for it.
4. **Card-free `db-blob` storage backend** — so deleting R2 degrades the product instead of breaking it.
5. **Search UI + FTS5** — `LIKE` works but is unranked; FTS5 is compiled into D1 and costs nothing.
6. **Cron: daily missions, streak integrity, orphan-media pruning.**
7. **Playwright** for real-browser E2E.

---

## 5. Gates and exit criteria

Each gate is a decision point, not a date. If a gate fails, the next one does not start.

| Gate | Content | Exit criteria |
|---|---|---|
**Deploy preflight.** `npm run preflight -- production` reads `wrangler.toml` and refuses a deploy that would
fail or misbehave, without needing credentials: a placeholder `database_id` (Wrangler accepts a plausible string
and the Worker then errors at the first query), a `CORS_ORIGIN` still pointing at an example domain (the deployed
site would be blocked by its own API), and a `WEBAUTHN_RP_ID` that is not the origin's host or a parent domain
(every passkey would fail with an opaque `SecurityError`). It also prints the two secrets that must be set. Today
it reports exactly three blockers, all of them things only you can do. CI runs it in `--report` mode so the
configuration cannot rot silently.

| **G0 — Deploy** | Domain, D1/R2 ids, secrets, migrations to prod, CI green | Live URL; `/health` ok; `/openapi` loads; a real signup works on the deployed origin |
| **G1 — Harden** | Turnstile, Sentry, UptimeRobot + Healthchecks, backups, security pass, a11y pass, empty/loading/error states | No endpoint reachable without the auth it needs; a restore from backup succeeds into a scratch DB |
| **G2 — Close the loop** | Media UI, search UI, moderation queue, missions Cron, onboarding recommendations | A stranger completes the §1 journey unaided, on a real device, twice on different days |
| **G3 — Closed beta** | ~50 invited members, weekly tripwire, feedback loop | **WMAM rising week over week**, and no quota above 60% |

**Phase 5 decision gate remains binding:** if retention does not move, monetisation does not start. That rule
protects the $0 stack from being spent on a product nobody returns to.

---

## 6. Deferred by design — with the trigger that changes it

| Deferred | Why now | Trigger to build |
|---|---|---|
| Payments, marketplace, ads, sponsorship | Monetising before retention is proven is the classic failure | G3 passes and WMAM trends up |
| Native AI | Not needed for the core loop | A user problem that only AI solves, funded by the credit ledger |
| Realtime presence | Costs an object model (`PORTABILITY.md` §3) | Members report the feed feels dead |
| Email (Brevo) | Not needed while recovery codes work | Verification or digests become launch-blocking; requires the domain |
| Web Push | Same | G3 shows members want notifications off-platform |
| Mobile (Expo) | Store fees break $0 | Web retention is proven; fees accepted explicitly |
| Vector/semantic search | FTS5 is sufficient at this scale | Search misses become a reported problem |

---

## 7. Failure playbook at $0

When a quota is hit, the product sheds weight rather than dying (`CAPACITY.md` §6):

- **Writes > 95%** → queue XP/notification writes to the next UTC day; posting stays available.
- **Requests > 90%** → serve cached catalogue pages; disable non-essential polling.
- **Storage > 90%** → stop new uploads, keep existing media.
- **100%** → read-only with an honest banner: *why* it is degraded, and when it returns.

A community that explains itself keeps its members. A blank screen does not.

---

## 8. Honest risks, ranked

| # | Risk | Likelihood | Mitigation |
|---|---|---|---|
| 1 | **Domain indecision stalls deployment** | High | Decide §4.1; it is the only true blocker |
| 2 | **D1 write budget during a launch spike** | Medium | 2,500 DAU ceiling is documented; batched writes; analytics first to be shed |
| 3 | **Free tier changes under us** | Medium | Groq lost 90% of its free allowance in one month; AI Search started billing. Every dependency is either error-not-bill or behind a ceiling, and `ZERO_COST_STACK.md` §7 triggers a re-audit |
| 4 | **A missing index burns 5M reads** | Medium | Keyset pagination, `LIMIT ≤ 50`, and the tripwire in §3.4 |
| 5 | **Media abuse fills 8 GB** | Low | Per-member 100 MB ceiling, 5 MB/file, rate limiting, moderation |
| 6 | **Only one person can operate this** | High | Everything is documented; no undocumented manual steps; `PORTABILITY.md` keeps the exit cheap |
| 7 | **Analytics are wrong, so retention is judged wrongly** | Low | WMAM is server-derived from real actions, not client events |

### What I cannot verify from here

- **Real-device passkey prompts** (Face ID / Windows Hello / Android). Needs physical hardware.
- **The deployed R2 bucket** — the 20 media e2e checks ran against a **simulated** bucket, and real Class A/B
  operation counts are only visible after deploy.
- **Production CPU** — the 10 ms limit is not enforced by local `wrangler dev`, so password-login cost on the
  live plan is a deploy-time measurement.
- **The EAS/mobile path** — untested, and gated behind a business decision anyway.

---

## 9. Definition of done for "$0 launch"

- [ ] Domain decided and configured; `WEBAUTHN_RP_ID` / `WEBAUTHN_ORIGIN` set for production
- [ ] D1 + R2 provisioned; migrations applied; seed content loaded
- [ ] CI green: typecheck, 51 unit tests, portability audit, build
- [ ] `/health` (edge) and `/openapi` reachable on the live origin
- [ ] Turnstile active on register, passkey signup and recovery redeem
- [ ] Sentry receiving errors; UptimeRobot + Healthchecks armed
- [ ] Backup exported **and restored** into a scratch database at least once
- [ ] One stranger completes the §1 journey unaided, on a phone
- [ ] Billing dashboard reads **$0.00**
- [ ] Weekly tripwire scheduled in the owner's calendar

**Until every box is ticked, this is a demo, not a launch.** That is the honest standard I would hold it to.

### A second host, and the bug it found

Vercel is connected to this repository and builds every push. It is not the intended production host — the stack is
Cloudflare Pages, and `apps/web/public/_headers` (the immutable caching policy) is only read by Cloudflare — but a
preview deployment is useful, so it is configured rather than left broken.

`apps/web/vercel.json` provides what Vercel needs and Cloudflare gets elsewhere: the SPA rewrite, so deep links like
`/home` or `/c/design` do not 404, and the same cache headers, so the performance policy travels with the app instead
of living in one host's conventions.

**The first Vercel build failed on a real bug the local environment had been hiding:**

```
src/lib/passkeys.ts(13,8): error TS2307: Cannot find module '@simplewebauthn/browser'
```

`apps/web` imports `@simplewebauthn/browser`, and `services/api` imports `@simplewebauthn/server`. Both packages were
declared in the **root** `package.json`. That works locally because npm hoists root dependencies into the shared
`node_modules`, so TypeScript finds them — and it fails in a build that installs per workspace.

The fix is to declare what you import, where you import it. The guard is `npm run audit:deps`, which parses every
bare import in every workspace's `src/` and fails if the workspace does not declare the package. It runs in CI, so
the next occurrence fails here rather than in a deploy log nobody is watching. It distinguishes "declared at the
root only" from "not declared anywhere", because the first is the shape that passes every local check.

Verified by deleting every `node_modules` and running `npm ci` from the lockfile: install, both builds and all unit
tests pass from a clean room, which is the check that would have caught this.
