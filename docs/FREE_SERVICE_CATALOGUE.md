# Free service catalogue

The survey of what exists outside the four things we use. `ZERO_COST_STACK.md` is the **decision register** —
what we chose and why. This is the **catalogue** — what is available, what it is actually good at, and what it
would cost us in a different sense (lock-in, a card, a limit that bites at 3am).

**Three honesty rules for this document:**

1. A limit appears here only if it came from the provider's own documentation. Anything I have read about but not
   verified is marked **UNVERIFIED** and must not be relied on in a design.
2. "Free" means free *permanently*. A trial, a promo credit, or a free tier that expires is listed under
   §8 Rejected, not here.
3. Every row states what happens **at the limit**, because "free until it isn't" is the failure mode this whole
   project is organised against.

Classification: **A** open-source/self-hostable · **B** permanently free hosted · **C** limited free tier ·
**D** free with registration/key · **E** free, no key · **F** existing-resource dependent · **X** unacceptable.

---

## 1. What we use today

| Service | Class | Limit | At the limit | Why this one |
|---|---|---|---|---|
| Cloudflare Workers | C | 100k requests/day, 10 ms CPU | **Error 1027**, not a bill | The only platform where exhaustion is an error |
| Cloudflare D1 | C | 5M reads, 100k writes/day, 500 MB | Queries fail | SQLite semantics, FTS5 included, no server to run |
| Cloudflare R2 | **F** | 10 GB-month, 1M Class A, 10M Class B, egress free | **Bills** — no hard cap | Owner already had it enabled; ceilings enforced in code |
| Cloudflare Queues | C | 1M ops/month, **24 h retention** | Operations fail | Delay is capped at a day — a real design constraint |
| GitHub Actions | C | 2,000 min/month (private) | Jobs refused | CI we actually run |
| Brevo | C | 300 emails/day | API refuses | No card; owned domain required |

---

## 2. Hosting & compute

| Service | Class | Limit | Verdict for us |
|---|---|---|---|
| **Cloudflare Workers** | C | see above | In use. The 10 ms CPU ceiling is the real constraint, not the request count |
| **Vercel Hobby** | C | Non-commercial use only | `X` for this project — an ad/marketplace product is commercial by definition |
| **Netlify free** | C | 100 GB bandwidth, 300 build min | Usable for a static marketing site only; would split deployment for no gain |
| **Fly.io** | X | No longer has a free allowance | `X` |
| **Render free** | C | Sleeps after inactivity, 750 h | A sleeping instance means a 50-second cold start for a member. `X` for an API |
| **Koyeb / Northflank free** | C | Small instance, sleeps | Same cold-start problem |
| **Oracle Cloud Always Free** | D | 4 ARM cores, 24 GB, card required | Genuinely generous, but a card plus a VM to patch. Only worth it if we ever outgrow Workers |
| **Hugging Face Spaces** | C | 2 vCPU, sleeps | Demo hosting, not an API |

**Reading:** "free hosting" almost always means *free compute that sleeps*. For a community, a cold start on the
first click of the day is worse than the $0 saving is good.

---

## 3. Databases

| Service | Class | Limit | At the limit | Verdict |
|---|---|---|---|---|
| **Cloudflare D1** | C | 5M reads / 100k writes / 500 MB | Fails | In use |
| **Neon Postgres free** | B | 100 CU-hours/project/mo, 1 GB, 5 GB egress, scale-to-zero at 5 min | **Suspended**; connections fail SQLSTATE 53000 until next period | Real Postgres, no card. Fatal catch: **any query resets the idle timer**, so a 5-minute health probe pins it awake and burns the 100 CU-hours (continuous running ≈ 182) |
| **Supabase free** | C | 500 MB DB, pauses after 1 week idle | Project paused until restored manually | Good DX; the pause makes it wrong for production, fine for a staging spike |
| **Turso free** | C | 500 DBs, 9 GB total, 1B row reads/mo | Reads refused | SQLite at the edge — the closest true alternative to D1 |
| **PocketBase** | A | Self-hosted, single binary | Your disk | Excellent for a tiny app; we would be running a server |
| **MongoDB Atlas free** | C | 512 MB | Writes refused | Document model fights the ledger design |
| **Railway / PlanetScale** | X | No meaningful free tier | — | `X` |

**The rule that came out of Neon:** a database whose quota is consumed by *being awake* cannot be verified by
uptime alone. Prefer the one where idle is free (D1, Turso).

---

## 4. Storage

| Service | Class | Limit | At the limit | Verdict |
|---|---|---|---|---|
| **Cloudflare R2** | F | 10 GB-month, egress **free and unlimited** | Bills; no hard cap | In use, with code ceilings |
| **Backblaze B2** | C | 10 GB, 1 GB/day download free | $6.95/TB-month; **no spending limit by default** | Honest alternative. Egress free only to 3× stored, then $0.01/GB |
| **Supabase Storage** | C | 1 GB | Uploads refused | Tied to the pausing project |
| **Cloudinary free** | C | 25 credits/month | Transformations stop | The transforms are the point — and we cannot afford them anyway |
| **GitHub Releases** | E | 2 GB per file, soft repo limits | Soft | Legitimate for a handful of assets; not a user upload store |
| **MinIO** | A | Self-hosted | Your disk | The exit path if we ever leave R2 |

---

## 5. Identity & auth

| Service | Class | Limit | At the limit | Verdict |
|---|---|---|---|---|
| **Our own passkeys** | A | none | — | In use. `@simplewebauthn/server`, no vendor, no per-user cost |
| **Clerk free** | C | 10,000 MAU | Sign-ups blocked | Fine product, but auth is the one thing we should own: it is the only data we cannot migrate |
| **Auth0 free** | C | 25,000 MAU (legacy) / 7,500 | Logins blocked | Same objection, plus a heavier SDK |
| **Better Auth** | A | self-hosted | **73–170 ms CPU per hash vs a 10 ms budget** | Measured on Workers; see `STACK_DECISIONS.md` §3. Not viable on the free plan |
| **Supabase Auth** | C | 50,000 MAU | — | Pauses with the project |
| **Firebase Auth** | X | Spark: email-link 5/day; phone and custom claims are Blaze-only | — | `X`: Blaze is uncapped spend |

---

## 6. Email, monitoring, analytics

| Service | Class | Limit | At the limit | Verdict |
|---|---|---|---|---|
| **Brevo** | C | 300/day; **deletes accounts after 4 months of inactivity** | API refuses | In use; needs a domain you own. Send something quarterly or lose the account |
| **Resend free** | C | 100/day, 3,000/month | Refused | Cleaner API than Brevo, smaller allowance |
| **Mailgun / Postmark** | X | Trials only | — | `X` |
| **Cloudflare Email Routing** | B | Unlimited forwarding to a verified address | — | Inbound only; pairs with Brevo for outbound |
| **UptimeRobot** | C | 50 monitors, 5-minute checks, commercial use allowed | Checks stop | In use |
| **Healthchecks.io** | C | 20 checks; open-source and self-hostable | Pings rejected | In use for Cron liveness |
| **Better Stack free** | C | 10 monitors, 3-min checks | — | Alternative to UptimeRobot |
| **Sentry Developer** | C | 5,000 errors/month | Events dropped | In use; no card |
| **PostHog free** | C | 1M events/month, 1 project | **Events drop, never billed** | The one analytics vendor whose limit is honest. Optional |
| **Cloudflare Web Analytics** | B | Unlimited, cookieless | — | Free pageview counts with no consent banner implications |
| **Plausible / Umami** | A | Self-hosted | Your server | Umami Cloud has no free tier |

---

## 7. AI & search

| Service | Class | Limit | At the limit | Verdict |
|---|---|---|---|---|
| **Workers AI** | C | 10,000 Neurons/day | Requests **error** | The only AI in the stack, and only for small tasks |
| **Groq free** | C | **10 requests/minute** (was 30) | 429s | Demonstrates why limits are not promises |
| **Google AI Studio free** | C | Rate-limited, no SLA | 429s | Not load-bearing |
| **Hugging Face Inference** | C | Small monthly credits | Refused | Experimental only |
| **D1 FTS5** | A | Included in D1 | — | In use — free search with no vendor at all |
| **Meilisearch / Typesense** | A | Self-hosted | Your server | The exit path beyond FTS5 |
| **Algolia free** | C | 10k searches/month | Refused | Good product; a per-search meter on a core feature is a liability |

---

## 8. Rejected, and why

| Service | Class | Reason |
|---|---|---|
| Firebase (Spark → Blaze) | X | Spark cannot do phone auth or Storage; Blaze is uncapped spend |
| Vercel Hobby | X | Non-commercial terms; this product is commercial |
| Render / Koyeb / Fly free | X | Sleep or no longer free; cold starts are user-visible |
| Neon free (as primary) | — | Suspends under a 5-minute health probe; wrong shape for an always-on API |
| Any free trial or promo credit | X | Permanence cannot be assumed or tested |
| Cloudflare Images | X | Paid plan; client-side resize costs nothing |
| Algolia / Cloudinary / Algolia-style metering | C | Per-use meters on core features become a cliff |
| Anything requiring a **new** card | X | The mandate forbids it. R2 is the sole exception because the owner already enabled it |

---

## 9. What this catalogue changes about the architecture

1. **Spread where the provider is stateless, concentrate where the state is.** Brevo, UptimeRobot,
   Healthchecks and Sentry are safely replaceable — one HTTP call each. The database and the files are not.
2. **Prefer providers where the limit is an error over the limit is a bill.** Workers, D1, Queues, Workers AI,
   Brevo, Sentry and PostHog all fail closed. R2 is the only thing here that can invoice, which is exactly why
   `lib/storage.ts` carries a ceiling.
3. **A quota consumed by idleness is a trap.** Neon's 100 CU-hours are burnt by being awake. The `/health` split
   exists because of this.
4. **Nothing here is a promise.** Groq cut its free tier by two thirds in a month; AI Search began billing. Every
   dependency in §1 must be either error-not-bill or behind a ceiling, and §1 re-read quarterly.

---

## 10. Not yet verified

Anything a future decision depends on must be checked against the provider's own docs first. Currently
unverified: Turso's exact read accounting, Oracle Always Free's card requirement in every region, Better Stack's
current free tier, and any 2027 pricing. Treat this table as a map of where to look, not as a contract.
