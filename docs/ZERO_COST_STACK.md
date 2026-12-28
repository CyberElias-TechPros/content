# Zero-Cost Technology Register

**Rule:** every service is classified A–F or X. Free-tier limits must be verified from official
documentation, never assumed. Every service needs a quota-exhaustion fallback that is **not** a paid plan.
No trials, no promo credits, no billing details on file.

Classification legend:

| Class | Meaning |
|---|---|
| **A** | Open-source / self-hostable, no vendor dependency |
| **B** | Permanently free hosted service (no metered ceiling) |
| **C** | Limited free tier — has hard caps; must degrade gracefully |
| **D** | Free with API key / registration |
| **E** | Free, no key |
| **F** | Dependent on an existing resource the owner already has |
| **X** | Not acceptable under the $0 mandate |

---

## 1. What is actually running today

| Layer | Choice | Class | Verified free limits (official docs) |
|---|---|---|---|
| Web hosting | Cloudflare Workers static assets / Pages | **C** | Requests shared with the Workers quota below. Static asset requests are free and unlimited. |
| API runtime | Cloudflare Workers (Free plan) | **C** | **100,000 requests/day**, 10 ms CPU/invocation, 50 subrequests/invocation. Exceeding returns error 1027 until 00:00 UTC. |
| Database | Cloudflare D1 (Free plan) | **C** | **5M rows read/day**, **100,000 rows written/day**, 5 GB total storage, 500 MB per database, 10 databases, 50 queries per Worker invocation. |
| Object storage | Cloudflare R2 (Free) | **C** | 10 GB-month storage, 1M Class A ops/month, 10M Class B ops/month, **egress free**. |
| Auth — primary | WebAuthn passkeys via `@simplewebauthn/server` (MIT) | **A** | No vendor, no account, no key. ECDSA verification ~1 ms. |
| Auth — fallback | Self-implemented PBKDF2 + opaque session tokens | **A** | No vendor, but ~35 ms CPU — see §2. |
| Email — member facing | In-app notifications only | — | **No free path exists.** Cloudflare Email Sending on Workers Free refuses any recipient that is not a verified address in your own account (`E_RECIPIENT_PLAN_RESTRICTED`); arbitrary recipients need Workers Paid. See §5. |
| Email — owner alerts | Cloudflare Email Sending → verified destination | **B** | Sends to verified destination addresses are free and **do not count against any quota**, on every plan. Used for quota and error alerts only. Not yet wired. |
| AI inference | None in MVP | — | Not because it is impossible: Workers AI gives **10,000 Neurons/day free**. Deliberately deferred to P2 (§6). |
| Realtime | None (polling / refetch) | — | Durable Objects are usable free (§5); not yet adopted. |
| Payments | Schema only, `is_active = 0` | — | No provider, no keys, no billing. |
| Analytics | First-party event tables in D1 | **A** | No tracker, no vendor, no cookie banner requirement from third parties. |
| CDN / DNS | Cloudflare Free | **B** | Free plan, no metered ceiling on DNS. |
| Source control / CI | GitHub Actions (Free) | **C** | Public repo unlimited; private repo 2,000 minutes/month. Alternative: Workers Builds, 3,000 minutes/month (§5). |
| Fonts | Inter via Google Fonts | **E** | No key, free. Self-host later to remove the third-party request. |

Sources (checked 2026-12-28):
- Workers limits & pricing: <https://developers.cloudflare.com/workers/platform/limits/> · <https://developers.cloudflare.com/workers/platform/pricing/>
- D1 pricing & limits: <https://developers.cloudflare.com/d1/platform/pricing/> · <https://developers.cloudflare.com/d1/platform/limits/>
- R2 pricing: <https://developers.cloudflare.com/r2/pricing/>

---

## 2. The CPU constraint — RESOLVED with passkeys

**The problem.** PBKDF2-SHA256 at 210,000 iterations costs ~35 ms of CPU (measured: a login round trip took
35–40 ms). The Workers Free plan allows **10 ms CPU per invocation**. Password-first auth could not fit the
$0 stack.

**The decision.** Passkeys (WebAuthn) are now the primary authentication method. Signature verification is
~1 ms, so sign-in fits easily inside the free CPU budget, and it removes the phishing and password-reuse
surface at the same time. Implementation and security properties: `AUTH.md`.

| Path | CPU cost | Fits Workers Free? | Status |
|---|---|---|---|
| Passkey sign-up | ~1–2 ms | Yes | **Default flow** |
| Passkey sign-in | ~1 ms | Yes | **Default flow** |
| Password sign-in | ~35 ms | No | Fallback; requires Class A/F hosting |
| Set/change password | ~35 ms | No | Rare, explicit member action |

**What this means operationally.** Passkey accounts (the default) run entirely within the free tier. A member
who chooses a password fallback will be served correctly, but that request is the one operation that can
exceed the CPU budget on Workers Free. Options, in order of preference:

1. **Self-host the API on a machine the owner already controls** (Class F) — everything works unchanged.
2. **Keep passwords off the hosted free tier** — passkey-only accounts; the password UI simply is not offered.
3. Workers Paid ($5/month) — excluded by the mandate.

Until (1) or (2) is chosen, do not advertise password sign-in on the public deployment. The web client
already defaults to passkey sign-up and only reveals the password path on request.

## 3. Quota-exhaustion behaviour (by design, not by hope)

| Exhausted resource | What happens | What the member sees | Recovery |
|---|---|---|---|
| Workers 100k requests/day | Cloudflare returns error 1027 | Static "We're at capacity today, back at 00:00 UTC" page | Automatic at 00:00 UTC |
| D1 100k rows written/day | Writes fail | `QUOTA_EXCEEDED` with retry guidance; **reads still work** | Automatic at 00:00 UTC |
| D1 5M rows read/day | Reads fail | Cached/shell pages only; feed shows last loaded page | Automatic at 00:00 UTC |
| D1 500 MB database | Inserts fail | Admin alert; archival job identifies old content | Archive cold rows to R2 (JSON export) |
| R2 10 GB | Uploads rejected | "Media storage is full — image-only posts paused" | Prune orphaned media (never referenced) |
| R2 1M Class A writes/month | Uploads rejected | Same as above | Prefer client-side compression; delete replaces |

Design consequences already implemented:
- The word-search puzzle runs **entirely in the browser** — zero server requests during play.
- Drafts and reading progress are cheap, batched writes, not per-keystroke.
- Feed uses **keyset pagination** (no OFFSET scans) and indexed ordering to protect the 5M rows-read budget.
- All list endpoints are capped (`limit ≤ 50–60`), so one request cannot scan an unbounded table.
- Analytics are aggregate counters, not per-event third-party calls.

---

## 4. Explicitly rejected

| Service | Why rejected |
|---|---|
| Firebase / Firestore | Spark plan is C with hard limits; migrating off later is expensive. Vendor lock-in on the data layer. |
| Supabase free | Class C — pauses projects after inactivity, which is fatal for a retention product. |
| Vercel / Netlify serverless functions | Free tiers are C with per-invocation and bandwidth caps, and overage defaults to requiring billing. |
| SendGrid / Resend / Postmark | Free tiers are C/D and require a verified domain before they will send. More importantly, every one of them is a **new vendor holding a billing relationship** the moment a quota is crossed. Member-facing email stays off; see §5.3 point 2. |
| OpenAI / Anthropic / Replicate APIs | Paid. No permanent free tier. Native AI is P2 and gated behind a credit ledger that only charges what was actually purchased. |
| Auth0 / Clerk / Firebase Auth | Free tiers are C and cap MAU. Core auth is self-hosted instead. Firebase evaluated in detail in §4.1. |
| Algolia / Typesense Cloud | Search is SQL `LIKE` + indexes in D1 for MVP; revisit only if it breaks. |
| Datadog | Paid product with no usable permanent free tier. Observability uses Workers Logs (200k events/day free) + the `audit_logs` and `analytics_events` tables. |
| ~~Sentry~~ | **Corrected:** Sentry's Developer plan is genuinely free and does **not** bill overage — 5,000 errors/month and events are dropped past the cap. It moved to §5.2 as *adopt*. The earlier "Class C, rejected" entry was wrong. |

### 4.1 Firebase, evaluated properly (rejected)

Firebase was proposed to solve account recovery. The honest findings, from the official pricing and quota
pages (checked December 2026):

| Claim | Reality |
|---|---|
| "Firebase Auth is free" | **True for sign-in.** Spark needs no payment method and charges nothing per MAU for email/password, social or anonymous sign-in. |
| "It can send recovery emails" | Email-link sign-in is capped at **5 emails per day** on Spark — not a launch-capable recovery channel. Address verification gets 1,000/day, password reset 150/day. |
| "Just use phone auth" | Phone/SMS is **Blaze only**. |
| "Stay on the free tier" | Cloud Storage became **Blaze only in February 2026**, and any meaningful Firestore or Functions use needs Blaze. |
| "Budget alerts protect us" | Blaze budget alerts **notify; they do not cap spend.** Linking any billing account — including the $300 trial — upgrades the project to Blaze automatically. |
| "Quotas just slow us down" | Exceeding a Spark monthly quota **switches that product off for the remainder of the month.** |

So Firebase reaches acceptable recovery only through a paid plan, which means a billing instrument, which
violates the mandate outright. Two further reasons it is wrong even if it were free:

1. It replaces the entire identity model — passkeys plus D1-backed users, XP, coins and reputation — to solve
   one narrow feature.
2. Recovering through email reintroduces the dependency the mandate removed, and makes inbox access the weakest
   link in every account.

**What shipped instead:** offline recovery codes (`AUTH.md` §5) — 10 single-use codes, ~73 bits each, SHA-256
at rest, redeemed into a `recovery`-scope session. Zero providers, zero spend, zero new infrastructure.

---

## 5. The wider field — verified free services not yet in use

The register above only covered what was already chosen. That is not the same as knowing the field. These
were checked against official pricing/limits pages on **2026-12-28**. Anything whose limits could not be
confirmed does not appear here.

### 5.1 Same Cloudflare account — no new vendor, no new contract

| Service | Class | Verified free allowance | Verdict |
|---|---|---|---|
| **Workers AI** | **C** | **10,000 Neurons/day**, resets 00:00 UTC. No card required. Over limit → the request **fails**; there is no billing path on Free. Some frontier models (Kimi, GLM‑5.x, DeepSeek V4) are paid-plan only and must be avoided. | **Adopt for P2 AI** |
| **Durable Objects** | **C** | **100,000 requests/day**, **13,000 GB‑s/day**, SQLite-backed only on Free, 5 GB account storage, 100 classes. Hibernating objects are not billed for duration. | **Adopt for realtime** |
| **Queues** | **C** | **10,000 operations/day**, 10,000 queues, retention fixed at 24 h. Free on the Workers Free plan **since 2026‑02‑04** — this was previously paid-only, which is worth knowing because older advice says it is not free. | **Adopt for async work** |
| **Workers KV** | **C** | 100,000 reads/day, **1,000 writes/day**, 1,000 deletes/day, 1,000 list/day, 1 GB. Same-key writes are 1/second. | **Read cache only — see traps** |
| **Vectorize** | **C** | **30M queried vector dimensions/month**, 5M stored dimensions, 100 indexes, 1,536 dims max. Queried dimensions include the stored vectors, so a big index burns the allowance faster. | Upgrade path for search |
| **AI Search** | **C** | 1,000 semantic + 1,000 full-text queries/month, 5M ingestion tokens, 10 GB‑month storage, 100 instances, 500 crawled pages/day. **Billing began 2026‑12‑01.** | Too small for now |
| **Turnstile** | **B** | **Unlimited challenges and siteverify calls**, no per-request fee, 20 widgets, 10 hostnames per widget, 7-day analytics. Works without Cloudflare DNS. | **Adopt at signup** |
| **Email Routing (inbound)** | **B** | **Unlimited inbound mail**, 200 rules/domain, 200 destination addresses, 25 MiB/message. Requires Cloudflare MX records (fails with `2008` if another mail provider holds them). | Adopt for support inbox |
| **Email Sending (outbound)** | **C** | Free **only to verified addresses in your own account** (free, uncounted, every plan). Any other recipient on Workers Free → `E_RECIPIENT_PLAN_RESTRICTED`. Workers Paid: 3,000/month. | Owner alerts only |
| **Workers Builds** | **C** | 3,000 build minutes/month, 1 concurrent build, 20-minute timeout, 90-day log retention. | Optional |
| **Workers Logs** | **C** | 200,000 log events/day, 3-day retention on Free. | Already in use |
| **Web Analytics** | **B** | Free, no sampling, no cookie banner implication. | Later; first-party tables suffice |

### 5.2 Outside Cloudflare

| Service | Class | Verified free allowance | Verdict |
|---|---|---|---|
| **Sentry (Developer)** | **C** | 5,000 errors/month, **1 user**, 5M spans, 50 replays, **1 uptime monitor + 1 cron monitor**, 30-day lookback. **No pay-as-you-go on Free — events are dropped, never billed.** | **Adopt for error tracking** |
| **GlitchTip** | **A** | Open source, speaks Sentry SDKs, self-hostable; hosted free = 1,000 events/month, unlimited users. | Fallback if one user is too few |
| **GitHub Actions** | **C** | 2,000 minutes/month private, unlimited on public repos. | Already in use |
| **Expo Services (Build/Update/Submit)** | **C** | **15 Android + 15 iOS builds/month**, 1,000 OTA MAU, 45-minute timeout, low-priority queue. **Free accounts cannot incur overage — no card, no bill.** | Mobile phase, with a caveat below |
| **`eas build --local`** | **A** | Free forever on the owner's own machine; no quota at all. | Fallback when the monthly quota resets |

### 5.3 Traps — free until the day it isn't

These look like the rows above and behave differently. Recorded so nobody re-discovers them the hard way.

1. **KV writes: 1,000/day.** Reads are 100,000/day, which makes KV feel generous. Anything used as a counter,
   rate limiter or session store will hit the write ceiling almost immediately. KV is a **read cache**, nothing
   more. Session tokens and rate limits stay in D1.
2. **You cannot email members for free. Anywhere.** This is the single hardest constraint in the stack, and it
   is a *plan* restriction, not a quota one — the free tier has no mechanism to reach an arbitrary address.
   It is why recovery is offline codes (`AUTH.md` §5) rather than reset links.
3. **Expo Free's licence terms.** The free tier is for "pre‑revenue startups, proof of concepts, and hobby and
   student projects", and commercial projects above **$1,500/month revenue** are required to move to a paid
   plan. So the free tier is not a permanent home for a revenue-generating app. It also caps OTA updates at
   **1,000 monthly active users**.
4. **AI Search was free and now is not** (billing started 2026‑12‑01). Illustrates the general risk: a free
   allowance today is a pricing decision, not a guarantee. This is exactly why the mandate forbids treating
   free tiers as permanent.
5. **Store fees are not free.** Shipping to Google Play and the Apple App Store has registration fees (reported
   as one-time for Google, annual for Apple — **confirm current figures before the mobile phase; do not budget
   from memory**). This is the first genuinely unavoidable cost in the entire plan, and it lands at the mobile
   milestone, not at launch.
6. **A permanent domain is not free either**, and it is load-bearing: passkeys bind to the RP ID, so migrating
   from `*.workers.dev` to a real domain later invalidates every passkey on every device (`AUTH.md` §6). Decide
   the domain **before** public signups, not after.

---

## 6. What the wider field actually unlocks

Four of these are capabilities the plan currently lists as missing. They were missing because I assumed they
cost money. They do not.

| Capability | Powered by | Real budget at free quota | Verdict |
|---|---|---|---|
| **Realtime** — live chat, presence, live leaderboards, "who's online" | Durable Objects (one object per room/community, hibernation on) | 100,000 requests/day. A hibernating room costs duration only while someone is connected. | **Build next.** A community platform without presence feels dead, and this is the single highest retention-value unlock on the list. |
| **AI features** — post summaries, tag suggestions, translation, embeddings | Workers AI | 10,000 Neurons/day ≈ **~1,700 short summaries**, ~2,900 image descriptions, or **~214 minutes of Whisper transcription**. Free limit **errors**, it never bills. | P2, behind the existing credit ledger. Never call frontier models (paid-plan only). |
| **Bot defence** | Turnstile | Unlimited. | **Do before public signups.** Cheapest abuse fix available and it costs nothing. |
| **Owner alerting** — quota warnings, error digests, deploy notices | Email Sending → verified destination | Free and uncounted, forever. | Wire it now: this is how the owner finds out before members do. |
| **Semantic search** | Vectorize (5M stored dims ≈ 6,500 vectors at 768 dims) | 30M queried dims/month. | Only when `LIKE` search actually breaks. |

### The AI cost arithmetic, since "free" deserves a number

At ~5.9 Neurons per short summary (Gemma-class model), 10,000 Neurons/day is **~1,700 summaries/day** — which
is more than this platform's entire expected daily posting volume at MVP scale. Summarising *every* post is
affordable. The binding constraint is not the Neuron budget; it is the **10 ms CPU** limit, which AI calls do
not really consume because they are I/O. What does consume it is tokenising long documents — so cap input
length per request.

### What still costs money (the honest remainder)

| Item | Cost | When it bites |
|---|---|---|
| Custom domain | ~$10–15/year | Before public launch. Passkey RP ID binds to it. |
| Google Play registration | one-time, verify | Mobile release |
| Apple Developer Program | annual, verify | iOS release |
| Anything beyond the free quotas | Workers Paid $5/mo, etc. | Only if a re-evaluation trigger fires (§7) |

Everything else in this document is genuinely $0. The list above is the complete set of unavoidable spend,
and none of it is needed to finish the web MVP.

**Sources (checked 2026-12-28):**
- Workers AI: <https://developers.cloudflare.com/workers-ai/platform/pricing/>
- Durable Objects: <https://developers.cloudflare.com/durable-objects/platform/limits/> · <https://developers.cloudflare.com/durable-objects/platform/pricing/>
- Queues: <https://developers.cloudflare.com/queues/platform/pricing/> · changelog 2026-02-04
- KV: <https://developers.cloudflare.com/kv/platform/limits/>
- Vectorize: <https://developers.cloudflare.com/vectorize/platform/pricing/>
- AI Search: <https://developers.cloudflare.com/ai-search/platform/limits-pricing/>
- Turnstile: <https://developers.cloudflare.com/turnstile/plans>
- Email Service: <https://developers.cloudflare.com/email-service/platform/pricing/> · <https://developers.cloudflare.com/email-service/platform/limits/>
- Workers Builds: <https://developers.cloudflare.com/workers/ci-cd/builds/limits-and-pricing/>
- Sentry: <https://sentry.io/pricing/>
- Expo: <https://expo.dev/pricing>

---

## 7. Re-evaluation triggers

Revisit this register when any of these become true:

1. Requests consistently exceed 60% of the daily 100k ceiling.
2. D1 writes consistently exceed 60% of 100k/day.
3. The database exceeds 350 MB (70% of the 500 MB per-database cap).
4. Media exceeds 7 GB (70% of R2 free).
5. The owner acquires a persistent self-hosted server (Class F) — this changes most rows above.
6. Realtime (Durable Objects) approaches 60% of 100,000 requests/day.
7. Workers AI approaches 60% of 10,000 Neurons/day.
8. A member-facing email need becomes launch-blocking (verification, digests). There is no free answer; this
   forces an explicit owner decision rather than a quiet upgrade.

Until a trigger fires, no new infrastructure is added.
