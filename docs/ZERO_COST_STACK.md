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
| Object storage | Cloudflare R2 — **in use** | **F** | The owner already has the free tier enabled, which is the definition of Class F: usable *because the resource exists*, not because it is free to acquire. Allowance: 10 GB-month, 1M Class A, 10M Class B, egress free. **Enabling it requires a payment method**, and Cloudflare has no hard spending cap — so the ceiling is enforced in code (`lib/storage.ts`): 8 GB platform ceiling and 100 MB per member, both below the free allowance, with uploads failing closed. |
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

### 5.1a Caching — read this before planning any "cache everything" layer

Verified from Cloudflare's own docs: **a cache hit is still billed as a request**, and **enabling Workers
Cache makes static asset requests billable** (they are free and unlimited otherwise). So caching buys CPU and
D1 row-read savings, not request-budget savings. The only cache layer that saves requests is the browser's.
Full model, including what each layer defends and the capacity arithmetic:
**`CAPACITY.md` §3**.

### 5.2 Outside Cloudflare — developer tooling and mobile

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
2. **Cloudflare cannot email your members for free — but that is not the same as "nobody can".** On Workers
   Free, Email Sending refuses any recipient that is not a verified address in your own account; that is a
   *plan* restriction, not a quota. **This document previously generalised that to "anywhere", which was
   wrong.** Brevo sends 300 emails/day forever with no card (§5.4). The constraint is real but it is
   Cloudflare-specific, and the corrected analysis is in §5.5.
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
6. **R2 is not card-free.** The free allowance is genuine and egress really is $0 — but the subscription
   itself sits behind a checkout that needs a card or PayPal, even if you never leave the free tier, and
   overage then bills that card while budget alerts only notify. Treat R2 as *opt-in for an owner who chooses
   to add a payment method*, never as the default. Blobs live in D1/DO SQLite until then (`CAPACITY.md` §7).
7. **R2 is Class F, so the guardrails are code, not paperwork.** Enabling it already meant a payment method;
   there is no account-level hard stop, so `assertStorageBudget()` is the only thing between "free tier" and
   "a bill". See `CAPACITY.md` §7 for the numbers and the ceilings.

8. **A permanent domain is not free either**, and it is load-bearing: passkeys bind to the RP ID, so migrating
   from `*.workers.dev` to a real domain later invalidates every passkey on every device (`AUTH.md` §6). Decide
   the domain **before** public signups, not after.

### 5.4 Outside Cloudflare — infrastructure, identity and inference (2026-12-28)

| Service | Category | Class | Verified free allowance | Card? | Verdict |
|---|---|---|---|---|---|
| **Brevo** | Transactional + marketing email | **C** | **300 emails/day, no time limit**, 100,000 contacts, 1 user. Marketing and transactional share the cap. Up to 1,000 extra transactional emails queue at the limit. Every free email carries "Sent with Brevo" branding. Accounts inactive for **4 months are deleted with their data**. **Refuses a Gmail sender** — you must send from a domain you own. | No | **Only viable $0 member-email path — see §5.5** |
| **UptimeRobot** | External uptime monitoring | **C** | **50 monitors, 5-minute checks**, 1 public status page, 5 integrations, 3-month retention. Commercial use explicitly permitted since 2026-06-08 (it used to be personal-only). | No | **Adopt** — external checks are the one thing your own Cron cannot do: notice that you are down |
| **Healthchecks.io** | Cron / dead-man's-switch | **A** (BSD-3, self-hostable) · hosted **C** | **20 checks**, 100 log entries each. Alerts when a scheduled job *fails to check in*. | No | **Adopt** — silently dead Cron jobs are invisible to uptime monitors |
| **eu.org** | Free domain, full NS control | **C** | Free `yourname.eu.org` since 1996, permanent, no renewal, bring your own nameservers. Manual volunteer approval, days to **months**. Policy discourages commercial use. | No | Reject for this project (§5.6) |
| **is-a.dev** | Free subdomain | **C** | Free forever, **on the Public Suffix List**, supports A/CNAME/**MX**/TXT. Must relate to software development; volunteer PR review. | No | Reject as permanent identity (§5.6) |
| **pp.ua** | Free domain | **C** | Free second-level name, **1-year term**, renewed by SMS. WHOIS details always public. | No | **X** — term + SMS dependency |
| **DigitalPlat** (`dpdns.org`, `us.kg` …) | Free subdomains | **C** | Free, bring your own nameservers. Explicitly **no uptime promise**; community-run. | No | **X** — cannot hold an identity |
| **Groq** | LLM inference | **C** | **10 requests/min, 100 requests/day** on gpt-oss (it was 30/min and 1,000/day in November 2026). Llama models were **removed from the free plan in August 2026**. Limits are per organisation, so extra keys add nothing. | No | Not a dependency — see the warning below |
| **Google Gemini API** | LLM inference | **C/D** | Flash 5 RPM / **20 RPD**; Flash-Lite 15 RPM / 500 RPD, per project (limits are not published by Google; these are measured). **On the free tier your prompts may be used to improve Google's products.** Not offered in every country. | No | **Reject** — trivial caps plus a privacy catch |
| **Deno Deploy / Val Town / Koyeb** | Edge/serverless alt-runtimes | **C** | Free tiers exist but each is a **new vendor holding the same class of risk** as the runtime you already have, with no capability Workers lacks here. | No | Not worth the surface area |

**The Groq row is the most useful data point in this document.** In November 2026 it was 30 RPM / 1,000 RPD;
by December it was 10 RPM / 100 RPD; Llama was withdrawn from the free tier entirely in August. Three
degradations in four months, on a service that markets a "free tier". This is not an argument against free
services — it is the argument for only ever depending on the ones where **exhaustion is an error, not a bill**,
and for keeping the fallback inside infrastructure you already control.

### 5.5 Correction: member-facing email is possible, and my earlier claim was wrong

This document previously stated that members could not be emailed for free *anywhere*, and the product
decisions followed from that: recovery is offline codes, no verification emails, no digests. **The Cloudflare
half of that was right. The generalisation was wrong.**

Brevo's free plan is 300 emails/day forever, no card. That is enough for email verification and password-reset
links during a closed beta, and it is the standard price for a small product's transactional mail. So why is
recovery still offline codes?

Because of what happens when a free tier changes. Three things in this document happened *in the last four
months*: AI Search started billing on 2026-12-01, Groq cut free limits by 90%, and Cloudflare made Cloud
Storage paid-only in February. If password reset depends on Brevo and Brevo changes terms, every member who
forgets a password is locked out. If password reset depends on a Code the member saved, nothing external can
break it.

**The design that follows is a hierarchy, not a choice:**

| Layer | Mechanism | Depends on | Failure mode |
|---|---|---|---|
| 1 | **Recovery codes** (`AUTH.md` §5) | Nothing | Only if the member never saved them |
| 2 | Password | Nothing | Forgotten |
| 3 | Email reset link via Brevo | A vendor, a domain, 300/day | Vendor changes terms → layer 3 degrades, 1 and 2 still work |

So: keep recovery codes as the load-bearing path (already built and verified), and add Brevo **later** as a
convenience layer for verification and reset — never as the only route back in. Anything that adds a vendor
must be architected so its disappearance is an inconvenience, not a lockout.

**Costs of the Brevo path, stated plainly:** "Sent with Brevo" branding on every email; marketing and
transactional share one 300/day budget; 4 months of inactivity deletes the account and its data; and it
requires a domain you own (see §5.6).

### 5.6 The domain question — the one place $0 genuinely fails

Passkeys bind to the relying-party ID, which is the registrable domain (`AUTH.md` §6). Every member's passkey
is therefore tied to whatever domain they signed up on. Changing it invalidates every passkey on every device.

Free options were checked and all fail for a *platform that intends to earn*:

| Option | Fatal problem |
|---|---|
| `createsphere.workers.dev` / `*.vercel.app` | Not a domain you control; it belongs to the host and changes with the host. Also cannot receive mail usefully (no MX control), so Brevo and Email Routing are both blocked. |
| **eu.org** | Volunteer approval takes days to months; policy discourages commercial use; a platform that later monetises is exactly what that policy targets. |
| **is-a.dev** | Free and on the Public Suffix List with MX support — the best of the free options — but restricted to *software development* content and granted by pull request. A general community platform is outside the stated purpose, and revocation would take every passkey with it. |
| **pp.ua / DigitalPlat** | Term limits, SMS renewals, or an explicit "no uptime promise". Not an identity. |

**Conclusion: a purchased domain (~$10–15/year) is required before public launch.** It is the only
unavoidable recurring cost in the whole plan besides mobile store fees, and it is load-bearing for three
separate things: passkey RP ID, Brevo sending, and Cloudflare Email Routing (which needs the MX records).

**Mitigation already built:** because recovery codes exist, a forced domain migration is survivable — every
member can still get back in and re-register a passkey on the new origin. Without them, a domain move would be
catastrophic. This is the clearest example in the project of a "free" decision being right for reasons other
than cost.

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
| **Real full-text search, no vendor at all** | **SQLite FTS5 — compiled into D1** | No quota of its own; index costs ~20–30% of base-table size against the 500 MB DB cap. | **Better than the `LIKE` search shipped today.** BM25 ranking, phrase/prefix queries, `snippet()`, and it is plain SQLite — zero vendor. Costs a migration plus triggers. |
| **Knowing the site is down** | UptimeRobot (50 monitors) + Healthchecks.io (20 cron checks) | Both free, no card. | **Adopt.** Self-monitoring cannot detect its own outage. |
| **Member email** | Brevo 300/day | See §5.5. | Later, as convenience only — never the only way back in. |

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

## 6.0 Capacity — how many members this actually supports

Roughly **2,000–2,500 daily active members at $0**, bound by **D1's 100,000 rows-written/day**, not by
requests. The arithmetic, the three levers that move it, the caching model, the degradation ladder and the
monitoring rule are in **`CAPACITY.md`**.

## 6.1 Vendor concentration

Cloudflare appears in almost every row above. That is a deployment choice, not an architectural lock —
measured coupling and the per-layer exit path are in `PORTABILITY.md`. The short version: the code uses
**zero** Workers-runtime-only APIs, every SQL statement goes through a 71-line adapter, and
`npm run audit:portability` fails CI if that stops being true.

## 7. Re-evaluation triggers

Revisit this register when any of these become true:

1. Requests consistently exceed 60% of the daily 100k ceiling.
2. D1 writes consistently exceed 60% of 100k/day.
3. The database exceeds 350 MB (70% of the 500 MB per-database cap).
4. Media exceeds 7 GB (70% of R2 free).
5. The owner acquires a persistent self-hosted server (Class F) — this changes most rows above.
6. Realtime (Durable Objects) approaches 60% of 100,000 requests/day.
7. Workers AI approaches 60% of 10,000 Neurons/day.
8. A member-facing email need becomes launch-blocking (verification, digests). Brevo covers it at $0 up to
   300/day; above that, or if its terms change, this forces an explicit owner decision rather than a quiet
   upgrade.
9. Any adopted free service announces a pricing change or a limit reduction. Treat this as a **trigger to
   re-audit the whole register**, not just that row — the Groq case (§5.4) shows degradations arrive in
   clusters.
10. FTS5 index growth pushes the database past 350 MB (each index is 20–30% of its base table).

Until a trigger fires, no new infrastructure is added.
