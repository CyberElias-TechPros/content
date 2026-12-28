# Capacity, caching and provider spread

The question this answers: **can CreateSphere run for free, across several providers, with caching making
it hold up?** Short answer: yes to the first, *it depends* to the second, and caching helps — but not in
the way most plans assume.

Every number below is labelled either **verified** (from a provider's own docs) or **estimated** (my
arithmetic on stated assumptions). Nothing is presented as measured on real traffic, because there is no
real traffic yet.

---

## 1. What "free" actually bounds

Four separate quotas bind at once. Which one bites first decides the architecture.

| Quota | Limit | Verified? | What burns it |
|---|---|---|---|
| Worker requests | **100,000/day**, account-wide, resets 00:00 UTC | ✅ | Every API call. **Cache hits still count.** |
| D1 rows **written** | **100,000/day** | ✅ | Any INSERT/UPDATE. Each member action is several. |
| D1 rows **read** | **5,000,000/day** | ✅ | Every row scanned — not rows returned. Missing index = disaster. |
| D1 storage | 500 MB per database | ✅ | Content, indexes, and any FTS5 index (20–30% on top) |

Two facts that surprise people, both verified:

1. **A cache hit is still a billed request.** From Cloudflare's Workers Cache docs: *"Cache hits don't run
   your Worker, and they don't bill CPU time. They do count as a request at the standard Workers request
   rate."* Caching saves **CPU and D1 reads**; it does not save requests.
2. **Turning Workers Cache on makes static assets billable.** Normally *"requests to static assets are free
   and unlimited"* — but with Workers Cache enabled, static asset requests are billed at the standard rate
   because each one now consults the cache in front of the Worker. So a plan that "caches everything to save
   quota" can move traffic in the wrong direction.

---

## 2. How many members fit (estimated)

Assumptions for one daily active member, per day:

- **~15 API requests.** Page loads are static assets and free; only `fetch` to `/api/v1/*` counts.
- **~8 actions that write** (post, comment, react, enrol, complete a step…), **~5 rows written each** —
  content row, parent counter, XP ledger entry, progress row, analytics row.
- **~1,000 rows read**, assuming keyset pagination with `limit ≤ 50` and proper indexes.

| Budget | Per member-day | Ceiling |
|---|---|---|
| 100,000 requests | 15 | **~6,600 members** |
| **100,000 rows written** | **~40** | **~2,500 members** ← binding |
| 5,000,000 rows read | ~1,000 | ~5,000 members |

**So: roughly 2,000–2,500 daily active members at $0, and the write budget is what stops it.** At a typical
10:1 monthly-to-daily ratio that is roughly **20,000–25,000 monthly actives** — a real closed beta and early
growth, not a launch-day spike.

Three things move that number, in order of leverage:

1. **Fewer rows per action.** Write the XP ledger and the counter in one `batch()`, skip the analytics row on
   hot paths, aggregate daily instead of per-event. Halving rows-per-action doubles the ceiling.
2. **Do not write on read.** No view counters incremented per page view, no `last_seen` update per request.
   This is the single most common way a community app burns its write budget by 10 a.m.
3. **Precompute instead of counting.** Leaderboard and "member count" reads should hit a snapshot row
   refreshed by Cron, not a `COUNT(*)` over a growing table every request. A `COUNT(*)` is also the classic
   row-read killer — it scans every row.

The read budget is only dangerous if an index is missing. One unindexed `WHERE` on a 5,000-row table costs
5,000 reads for a query that returns 3 rows.

---

## 3. Caching: what each layer actually protects

This is the part most plans get wrong — they list five caching layers without saying what each one defends.

| Layer | Saves CPU | Saves D1 reads | Saves the **request budget** | Verdict |
|---|---|---|---|---|
| **Browser cache** — `Cache-Control: immutable` on hashed assets, ETag on API GETs | ✅ | ✅ (no request reaches us) | ✅ **yes — the only layer that does** | **Highest value, zero cost** |
| **Static assets served by the assets layer** | ✅ | ✅ | ✅ free & unlimited — *unless Workers Cache is enabled* | Keep pages/assets as assets, never route them through the Worker |
| **Workers Cache (edge, in front of the Worker)** | ✅ | ✅ Worker doesn't run | ❌ still billed as a request | Enable narrowly on public GETs only; **never** put static assets behind it |
| **Per-request memoisation** (dedupe within one invocation) | ✅ | ✅ | — | Cheap, do it |
| **Precomputed aggregates / snapshot rows** | ✅ | ✅✅ biggest row-read saving | — | Do it for counts, leaderboards |
| **Keyset pagination + `limit ≤ 50`** | ✅ | ✅✅ | — | Already implemented |

Practical rules that follow:

- **Page-load caching is where the request budget is won.** A returning member who re-renders the shell from
  browser cache without calling the API costs *zero* against 100,000/day.
- **Never cache a personalised response in a shared cache.** Feeds, session responses and anything else
  carrying `Set-Cookie` or `Authorization` are bypassed by Cloudflare automatically — do not fight that.
- **Public, non-personal GETs are the only Workers Cache candidates**: community directory, course catalogue,
  resource listings, public profiles, public leaderboards.
- **Do not enable Workers Cache account-wide.** It converts free static traffic into billed requests.

### The honest limit of caching

Caching cannot create capacity for *uniquely personalised* reads. A feed that is different for every member
on every request is never a cache hit. So the member ceiling in §2 assumes caching helps with the shell,
catalogues and public pages — not with private feeds. Designing the feed to be cacheable (e.g. per-community
rather than per-member, with personalisation layered client-side) is a real capacity lever, and a product
decision, not just a technical one.

---

## 4. Monitoring must not defeat the thing it monitors

Implemented this pass: `/api/v1/health` **no longer touches the database.**

- `GET /health` → returns `{ status: "ok", checks: { database: "not_checked" } }` and runs no query.
- `GET /health?deep=1` → runs `SELECT 1` and reports the database.

Point the 5-minute uptime monitor at the first one. Point a separate, low-frequency check (hourly, or from
Cron) at the deep one. The reason is concrete and was nearly a real outage: on a scale-to-zero Postgres like
Neon, a DB-touching health endpoint polled every 5 minutes keeps the compute permanently awake, which costs
~182 CU-hours/month against a 100 CU-hour free allowance — the free database suspends itself and takes the
site down (`STACK_DECISIONS.md` §2). On D1 the same pattern merely wastes row reads today and would become a
billing problem on any engine that meters compute.

**Rule: the health probe you poll frequently must be the cheapest one you have.**

---

## 5. Spreading services across providers — when it helps, when it hurts

The instinct is right, but it buys resilience, **not capacity**.

### What spreading actually buys

- **Failure isolation.** Brevo being down does not stop sign-in. Sentry being down does not stop posting.
- **Bargaining position.** A vendor that changes terms is an inconvenience, not an outage.
- **Best-of-breed per function.** Brevo is better at email than Cloudflare is; GitHub is better at CI.

### What spreading does not buy

- **More quota.** The 100,000 request ceiling is per account. Splitting your API across two providers *would*
  add capacity — but it doubles the operational surface and splits session handling, which for a one-person
  team is a net loss. Capacity comes from §2 and §3, not from provider count.
- **Less work.** Every provider is another credential, another vendor to audit, another outage to watch,
  another terms-change to notice. With one operator, **ops attention is the scarcest resource in the stack**,
  scarcer than any quota.

### The rule we already follow

> Spread where the provider is **stateless and categorically better**; keep state co-located.

| Layer | Spread? | Why |
|---|---|---|
| Email (Brevo) | **Yes** | Stateless, better than the platform's option, 300/day, free |
| Monitoring (UptimeRobot) | **Yes** | Must live outside the thing it monitors, or it dies with it |
| Cron monitoring (Healthchecks.io) | **Yes** | Same reason: a dead Cron job is invisible from inside |
| Error tracking (Sentry) | **Yes** | Contains user data, but the alternative is no error visibility |
| CI (GitHub Actions) | **Yes** | Already outside; free |
| **Database, storage, compute** | **No** | Every cross-provider hop adds latency and an auth boundary for state you must keep consistent |
| Analytics | **In-house** | Third-party analytics needs consent and a DPA; our North Star is computable in D1 |

The current split is therefore deliberate: **three providers hold state-bearing responsibilities
(Cloudflare for DB/storage/compute) and four hold stateless ones.** That is close to the right shape for a
solo operator. Adding more *stateful* providers would be spreading thin, not spreading risk.

---

## 6. Degradation ladder — what turns off, in what order

When a quota fills, the product should shed weight instead of dying. Intended order:

| Trigger | Automatic response | Member experience |
|---|---|---|
| Rows written > 80% | Disable analytics writes first (lowest product value) | Nothing visible |
| Rows written > 95% | Queue XP/notification writes to the next UTC day | Rewards appear later, not lost |
| Requests > 90% | Serve cached catalogue pages; disable non-essential polling | Slower refresh, full content |
| Rows read > 90% | Drop feed page size from 50 to 20 | Shorter pages |
| Storage > 90% | **Stop new uploads**, keep existing media | "Uploads paused, back soon" |
| Anything at 100% | Read-only mode with an honest banner | Read, learn, no new content |

The banner matters: a community that says *why* it is degraded keeps its members. A blank screen does not.

---

## 7. The storage problem I got wrong

**Correction: R2 requires a payment method before it can be enabled at all** — even to stay inside the free
tier. Cloudflare's own billing docs state the R2 subscription *"goes through a checkout that needs a payment
method, even for the free monthly usage"*, and a Cloudflare community thread confirms there is no card-free
route in. Usage beyond the allowance then bills that card, and budget alerts only notify.

That violates the mandate outright, and it contradicts what several documents in this repo said
(`ZERO_COST_STACK.md` §1 listed R2 as a usable class-C service). It is corrected there.

What this means concretely:

- **Media upload cannot be built on R2** under the current rules, because enabling R2 asks the owner for
  payment details — which the mandate forbids.
- **A card-free path exists and is already proven:** store uploads in **D1 or Durable Object SQLite** (free
  on Workers Free, no payment method). Limits are real — 2 MB per D1 row, and SQLite-backed Durable Objects
  cap values at 8 MB — but that is fine for avatars, thumbnails and small attachments, which is all the MVP
  needs.
- Therefore the **`StorageAdapter`** must come *before* uploads are built, with two backends:
  `db-blob` (default, card-free) and `r2` (opt-in, only if the owner ever chooses to add a card).

This is the strongest argument yet for the provider-independent storage interface both proposals agree on.
It is no longer an elegance argument; it is the only way to ship uploads without breaking the mandate.

---

## 8. What is verified vs estimated

| Claim | Status |
|---|---|
| 100k requests/day, cache hits billed, static assets free unless Workers Cache is on | **Verified** — Cloudflare Workers docs, Dec 2026 |
| D1 100k rows written / 5M read per day | **Verified** — Cloudflare D1 docs |
| R2 requires a payment method even for the free tier | **Verified** — Cloudflare billing docs + community thread |
| ~2,000–2,500 DAU ceiling | **Estimated** from the assumptions in §2. Real traffic will differ; re-measure after launch |
| Rows-per-action ≈ 5 | **Estimated** from the current code paths. Instrument this in Phase 1 |
| Degradation ladder | **Designed, not built** |
