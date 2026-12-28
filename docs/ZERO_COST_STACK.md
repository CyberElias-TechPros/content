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
| Email | In-app notifications only | **A** | No email provider connected. Nothing to exhaust. |
| AI inference | None in MVP | — | Guided workflows only. Prompts are copy-paste into a tool the member already uses. |
| Payments | Schema only, `is_active = 0` | — | No provider, no keys, no billing. |
| Analytics | First-party event tables in D1 | **A** | No tracker, no vendor, no cookie banner requirement from third parties. |
| CDN / DNS | Cloudflare Free | **B** | Free plan, no metered ceiling on DNS. |
| Source control / CI | GitHub Free | **B** | Public repo unlimited; private repo 2,000 Actions minutes/month. |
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
| SendGrid / Resend / Postmark | Free tiers are C/D and require a verified domain to be useful; email is out of MVP scope. |
| OpenAI / Anthropic / Replicate APIs | Paid. No permanent free tier. Native AI is P2 and gated behind a credit ledger that only charges what was actually purchased. |
| Auth0 / Clerk / Firebase Auth | Free tiers are C and cap MAU. Core auth is self-hosted instead. Firebase evaluated in detail in §4.1. |
| Algolia / Typesense Cloud | Search is SQL `LIKE` + indexes in D1 for MVP; revisit only if it breaks. |
| Sentry / Datadog | Class C. Observability uses Workers Logs (200k events/day free) + the `audit_logs` and `analytics_events` tables. |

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

## 5. Re-evaluation triggers

Revisit this register when any of these become true:

1. Requests consistently exceed 60% of the daily 100k ceiling.
2. D1 writes consistently exceed 60% of 100k/day.
3. The database exceeds 350 MB (70% of the 500 MB per-database cap).
4. Media exceeds 7 GB (70% of R2 free).
5. The owner acquires a persistent self-hosted server (Class F) — this changes most rows above.

Until a trigger fires, no new infrastructure is added.
