# Stack decisions — evaluating the alternative stack

A complete alternative stack was proposed (Neon + Better Auth + Drizzle + Backblaze B2 + PostHog + PostgreSQL
jobs, Hono on Workers). This document records the evaluation so the same ground is not re-covered, and so the
reasons are auditable rather than remembered.

**Method:** every claim below was checked against the provider's own documentation or a measured report, not
against blog summaries. Where numbers appear, they are quoted from the source.

---

## 1. Verdict at a glance

| Proposed | Verdict | Why |
|---|---|---|
| React + Vite + TypeScript, MUI, Framer Motion | **Already ours** | Identical |
| Hono on Workers | **Good, not now** | Hono is a better long-term router than our ~200-line one, but adopting it means rewriting 12 route modules and their middleware for no user-visible gain. Worth revisiting at the next major API change |
| **Neon PostgreSQL** | **Reject** | Free tier suspends compute mid-month, and our own monitoring would trigger it (§2) |
| **Better Auth** | **Reject** | Cannot do password auth on Workers Free at all — 73–170 ms CPU vs a 10 ms budget (§3) |
| Drizzle ORM | **Neutral** | Fine, and supports D1 too. We use raw SQL deliberately so the adapter stays ~70 lines; Drizzle would grow the seam, not shrink it |
| **Backblaze B2** | **Reject** | Egress billed above 3× storage and **no spending limit by default** (§4) |
| Brevo | **Already adopted** | Same conclusion we reached independently (`ZERO_COST_STACK.md` §5.4) |
| PostHog | **Defer, plausible** | Its free-tier description is accurate. Adds a data processor; our North Star is computable in-house (§5) |
| PostgreSQL full-text search | **Equivalent** | Postgres FTS ≈ SQLite FTS5 at this scale. We have FTS5 available in D1 already |
| **PostgreSQL-backed jobs (pg-boss/Graphile)** | **Reject for now** | Cannot run on Workers — needs an always-on Node process (§6) |
| **Sharp for image processing** | **Reject for now** | Native binary; cannot run on Workers (§6) |
| Sentry | **Already adopted** | Independent agreement |
| **Playwright** | **Adopt** | Closes a real gap: we have no browser E2E (§7) |
| **OpenAPI + Scalar** | **Adopt** | Replaces a hand-written API doc with a generated, verifiable spec (§7) |
| **Web Push + VAPID** | **Adopt later** | Free, no vendor, and better than email for retention |
| FCM for mobile push | **Adopt later** | Genuinely free — unlike Firebase Auth, which we rejected |
| Docker + Coolify | **Defer** | Only useful once a server exists (Class F) |
| Independent backups | **Already planned** | Phase 1 task 11 |
| Verify terms before committing | **Already the rule** | This is why §2–§4 exist |

---

## 2. Neon: the free tier turns the database off, and our monitoring would trigger it

Verified from Neon's own docs (December 2026):

- Free = **100 CU-hours per project per month**, 1 GB storage, **5 GB public network transfer per project**.
- Scale-to-zero after **5 minutes idle**, and **it cannot be disabled on Free**.
- When CU-hours or transfer are exhausted: *"the project's compute is suspended until the next billing
  period… connections, including `pg_dump`, fail with SQLSTATE 53000"*, and HTTP queries return **402**.
- Cold start after suspend: *"around hundreds of ms"*.

Two consequences that matter more than the headline numbers:

**(a) A health check plus an uptime monitor will exhaust the quota by design.** CU-hours accrue for as long
as the compute is running, and *every query resets the 5-minute idle timer*. A `/health` endpoint that runs
`SELECT 1`, polled by an uptime monitor at 5-minute intervals, means the database **never sleeps**. A 0.25 CU
compute that never suspends is ~730 h/month ≈ **182 CU-hours — nearly double the 100 CU-hour allowance.**
The project is suspended before the month is out, and nothing is wrong with the code.

This is not hypothetical for us: **we added UptimeRobot with 5-minute checks two commits ago**
(`ZERO_COST_STACK.md` §5.4). Our own monitoring strategy would have killed our own database. That is the
clearest possible argument for pairing a provider with the monitoring you actually run.

**(b) 5 GB egress per project is small for a media platform.** Neon's transfer allowance is shared between
Postgres, Object Storage and Functions in that project. A community feed with avatars and post images burns
5 GB quickly. R2 has **no egress charge at all**.

The orphan risk is real too: our `/api/v1/health` currently does `SELECT 1`. On D1 that costs a row read. On
Neon it would silently prevent scale-to-zero forever.

**Verdict: reject.** Postgres is a better database than SQLite in the abstract; Neon's free tier is not a better
*host* for a retention product whose cost model depends on being continuously available.

---

## 3. Better Auth cannot do password auth on Workers Free

This is the most decisive finding, and it is not an opinion — it is the same constraint that shaped our auth
in the first place (`ZERO_COST_STACK.md` §2), re-confirmed against Better Auth specifically:

- Better Auth hashes passwords with **scrypt (N=16384, r=16)** via `node:crypto` under `nodejs_compat`.
- Measured on a deployed Worker: **73–170 ms of CPU per `hashPassword()`**. Workers Free allows **10 ms**.
  That is **7–17× over budget** — and Cloudflare's "isolate flexibility" absorbs roughly the first ten
  requests before it starts returning **Error 1102**.
- The obvious fallback does not rescue it: Workers' Web Crypto **refuses PBKDF2 above 100,000 iterations**
  (a hard runtime cap, not a CPU budget), and 100,000 iterations still costs ~**23 ms**. Argon2 is
  **not supported**. Every OWASP-recommended work factor is far outside 10 ms.

So "Better Auth on Cloudflare Workers + Neon" has exactly one viable configuration on the free plan:
**passkeys only, no password auth** — which is what we already built, tested, and shipped, with a recovery
system that Better Auth would not give us.

Better Auth is a good library and would be the right call for a Postgres-on-Node stack. It is not a free
upgrade for this one: adopting it would either force Workers Paid ($5/month, excluded by the mandate) or
reintroduce the CPU ceiling we removed by going passkey-first — while discarding ~30 verified tests and the
recovery-scope design.

**Verdict: reject**, and record that this is the second independent confirmation of the same architectural
constraint.

---

## 4. Backblaze B2: egress above 3× storage, and no spending limit by default

- Storage: **$6.95/TB-month**, first **10 GB free**.
- Egress: free up to **3× average monthly stored data**, then **$0.01/GB**. Store 10 GB → ~30 GB/month free,
  then billed. Unlimited free only when served *through* a partner CDN.
- Critically: *"a new B2 account has no spending limit: usage is unlimited and charges can build up without
  one"* — caps exist but must be set manually.

Compare R2: **10 GB storage free, and egress is free with no ceiling, ever.** For a platform whose core asset
is user-generated images, egress is the dominant cost dimension, and B2 meters exactly the thing R2 gives away.

The "no spending limit by default" detail also breaks the mandate's hard rule: a free account that can
accumulate charges is an auto-billing risk in disguise. R2 *cannot* bill you for egress.

**Verdict: reject.** Keep R2 as primary; keep an S3-compatible storage adapter so B2/MinIO remain options.

---

## 5. PostHog: the description is accurate, the trade-off is real

Worth crediting — this claim checks out. On the **Free** plan (no card): *"usage stops at the allowance, extra
events are permanently dropped, feature flags return a quota-limited default, and you are not charged."*
1M events/month, 1 project, one year of retention. That is genuinely a no-billing free tier.

The costs are not financial:

- It is a **third-party data processor**. Our stated position is that privacy is a launch requirement; sending
  behavioural events to a US vendor means a DPA, a consent story, and a data inventory — for metrics we can
  compute from `analytics_events` in D1 with no vendor at all.
- **One project and dropped events** means our North Star is computed from an incomplete dataset exactly when
  traffic grows.
- Its real advantage is session replay and funnels, which are genuinely hard to build in-house.

**Verdict: defer.** If we want session replay, this is the right tool and the free tier is honest. It should be
a deliberate privacy decision, not a default.

---

## 6. The internal contradiction: pg-boss and Sharp on Workers

The proposal specifies **"Hono on Cloudflare Workers"** and also **"PostgreSQL-backed jobs (pg-boss or Graphile
Worker)"** and **"Sharp"**. These do not compose:

- **pg-boss and Graphile Worker** are libraries that hold a long-lived connection and poll in a loop. Workers
  have no long-lived process; the equivalent is a Cron Trigger. You cannot run them in a Worker.
- **Sharp** is a native C++ binary. It cannot run in the Workers runtime at all.

So the stack as written requires an always-on Node host *in addition to* Workers — i.e. a server. That is a
Class F dependency (`ZERO_COST_STACK.md`), which the mandate permits only if the owner already has one.

This is not a small detail: it changes the deployment model, the cost model, and the operational burden. A
proposal that is 90% right about service selection can still be unimplementable as a whole.

**Where this belongs:** as the documented **exit path**. If a server ever exists, pg-boss + Sharp + Docker +
Coolify is exactly the right stack, and `PORTABILITY.md` §4 stack C is that plan.

---

## 7. What we are adopting from it

Credit where due — four items are better than what we have:

1. **Playwright.** Our gap is explicit: passkey and recovery flows are verified through synthetic authenticators,
   because there is no headless browser in the dev sandbox. Playwright in CI closes it for real browsers.
   **Phase 1.**
2. **OpenAPI + Scalar.** `docs/API_REFERENCE.md` is hand-written and can drift. A generated OpenAPI document
   from the route table cannot — and it can be asserted in CI. **Phase 1.**
3. **Web Push + VAPID.** Free, no vendor, no billing, and a better retention channel than email because it does
   not depend on an inbox or a 300/day quota. **Phase 2.**
4. **A formal storage adapter.** We currently have exactly one `R2Bucket` reference, which is good but
   accidental. Making it an explicit `StorageAdapter` interface costs little and makes S3-compatible portability
   real instead of theoretical — the proposal's own reasoning, applied properly.

Also adopted from it as *principle*: its closing rule — verify terms, geographic availability, account
requirements and hard spending controls before committing. That rule is what produced §2–§4.

---

## 8. The rule this produced

Across three turns of evaluation, the same distinction keeps deciding the question:

> **A free tier is usable only if exhaustion is an *error*, not a *bill*, and only if the thing that exhausts
> does not also break your monitoring.**

- Neon: exhaustion = **suspension** (error), but monitoring *causes* exhaustion. Rejected.
- B2: exhaustion = **billing**, with no default cap. Rejected.
- Better Auth: exhaustion = **CPU ceiling**, which the library cannot fit. Rejected.
- Workers AI / D1 / R2 / PostHog free / Brevo / Sentry / UptimeRobot: exhaustion = **error or drop, never a
  charge**. Adopted.

That is the criterion to apply to the next proposal, whatever it recommends.
