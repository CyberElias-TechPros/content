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

### 1a. Measured, not assumed — statement counters in `lib/db.ts`

`GET /admin/diagnostics` now reports statement counters from `lib/db.ts`, so the estimate above can be checked
against one running instance instead of trusted. First measurements, taken against a local Worker:

| Action | Writes | Statements |
|---|---|---|
| Create a post (published, XP awarded) | **12** | 21 |
| Read a page of the feed | **0** | 4 reads |
| Create a community | ~10 | 15 |
| Register + first login | ~9 | 14 |

Three things this settles:

1. **The ~40 writes/member-day figure holds, but it is tighter than it looked.** At 12 writes per post, 100,000
   writes is ~8,300 posts a day platform-wide. The 2,000–2,500 DAU ceiling assumes a typical active member issues
   around four *write* actions a day (one post, a couple of reactions, a lesson step) — not four posts.
2. **Reads are far cheaper than writes in practice.** A feed page is 4 reads and 0 writes. Browsing cannot exhaust
   the write budget; only publishing can.
3. **Instrumentation is per isolate.** Workers are short-lived and numerous, so these numbers size *one action*,
   not a month. That is exactly what was needed — "how many writes does a post cost" — and it is why the counter
   lives in the database adapter rather than in a billing dashboard we do not have.

**What would change the arithmetic:** a single write action that issues N statements for N recipients (notification
fan-out into a 5,000-member community) would be catastrophic and is why fan-out batching is a launch-gate item.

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

## 7. Storage: R2 is Class F, and the ceiling is enforced in code

The earlier version of this section said R2 was unusable. That was right in general and wrong for this
project: **the owner already has the R2 free tier enabled.** So R2 is **Class F** — usable because the
resource already exists, not because it is free to obtain.

Class F comes with an obligation. Enabling R2 required a payment method, and Cloudflare has **no hard
spending cap** — budget alerts only notify. So the only thing standing between "free tier" and a bill is
code, which now exists (`services/api/src/lib/storage.ts`):

| Guard | Value | Why |
|---|---|---|
| Platform ceiling | **8 GB** | 80% of the 10 GB free allowance; the remaining 2 GB absorbs metadata and overshoot |
| Per-member ceiling | **100 MB** | One member cannot consume the bucket |
| Per-file limit | **5 MB** | Keeps single uploads cheap and fast |
| Type allow-list | JPEG, PNG, GIF, WebP, AVIF, PDF — **sniffed from the bytes** | A file claiming `image/png` is not trusted; a zip or ELF is rejected |
| Failure mode | Uploads fail closed with `QUOTA_EXCEEDED` | Never silently accept an upload that crosses the line |

Physical properties that make this the right place to enforce it: R2 has **no hard cap**, so an application
ceiling is the only ceiling. It is checked *before* the write, against a `SUM(byte_size)` over live rows,
which is why `media_objects` keeps a covering index.

### What this means for the request budget

Media is served through the Worker, so **every image on a page is one request against the 100,000/day
budget** — the dominant cost of a media-heavy feed. Mitigations already in place: `Cache-Control:
public, max-age=31536000, immutable` plus a stable `ETag`, so a returning browser fetches each image
**zero** times. Pair that with `loading="lazy"` in the UI and thumbnails rather than originals.

An alternative is serving directly from R2 via a public bucket on a custom domain, which removes the
Worker from the image path entirely. That needs the domain the project does not have yet — noted, not built.

### The portability obligation that comes with Class F

Because R2 required a card, the codebase must never *assume* it exists. `storageAvailable(env)` is checked
first and uploads fail with a readable `FEATURE_DISABLED` rather than a `TypeError`. A card-free backend
(D1 / Durable Object SQLite, 2–8 MB per value) remains the documented fallback so that deleting the R2
subscription degrades the product instead of breaking it.

## 8. What is verified vs estimated

| Claim | Status |
|---|---|
| 100k requests/day, cache hits billed, static assets free unless Workers Cache is on | **Verified** — Cloudflare Workers docs, Dec 2026 |
| D1 100k rows written / 5M read per day | **Verified** — Cloudflare D1 docs |
| R2 requires a payment method even for the free tier | **Verified** — Cloudflare billing docs + community thread |
| R2 is Class F here because the owner already enabled it | **Owner-confirmed** |
| Storage ceilings (8 GB / 100 MB / 5 MB) enforced before write | **Built and tested** — 14 unit tests, 20 end-to-end checks |
| ~2,000–2,500 DAU ceiling | **Estimated** from the assumptions in §2. Real traffic will differ; re-measure after launch |
| Rows-per-action ≈ 5 | **Estimated** from the current code paths. Instrument this in Phase 1 |
| Degradation ladder | **Designed, not built** (storage ceiling *is* built) |
