# Portability — how tied to Cloudflare are we, really?

The honest answer to "is Cloudflare the only free thing in the world?" is **no**, and the honest
answer to "are we locked in?" is **the code isn't; the deployment is**.

This document separates those two things, because they fail differently. Code lock-in means a rewrite.
Deployment lock-in means a migration afternoon. Only the first one is a trap.

Everything below was measured, not estimated — run `npm run audit:portability` to reproduce it.

---

## 1. The measured state (2026-12-28)

```
Portability audit — Cloudflare coupling by layer
========================================================================
  Direct D1 statements outside the adapter       0
  D1Database / D1Result type references          0
· R2 object-storage calls                        1
· Workers KV usage                               0
· Queues bindings                                0
· Workers AI bindings                            0
· Durable Objects                                0
  Workers-runtime-only APIs                      0
· CF-Connecting-IP reads                         9

Database seam: services/api/src/lib/db.ts (71 lines) — the only file that knows D1 exists.
```

Two of those zeros matter more than the rest:

- **Workers-runtime-only APIs: 0.** No `HTMLRewriter`, no `caches.default`, no `ctx.waitUntil`, no
  `cloudflare:workers` imports, no `nodejs_compat` requirement. The Worker is a plain
  `(request) => Response` handler using standard `fetch`, `Request`, `Response`, `crypto.subtle` and
  `btoa`. All of that exists in Node, Deno, Bun and browsers.
- **Direct D1 statements outside the adapter: 0.** The entire database surface is five functions in one
  71-line file. Swapping engines is editing that file, not forty route modules.

`CF-Connecting-IP` (9 reads) is a header name. Behind any other proxy it becomes `X-Forwarded-For` — a
`sed`, not a refactor.

### The invariant, enforced

`scripts/portability-audit.mjs` **fails the build** if database access escapes `lib/db.ts`. That is the
whole point: a rule that only lives in a document rots. This one fails CI.

This is not theoretical tidiness. Before this pass, ten files reached past the adapter — `webauthn.ts`,
`recovery.ts`, `rate-limit.ts`, `studio/routes.ts`, `games/routes.ts`, `rewards/engine.ts`,
`moderation/routes.ts`, `analytics/routes.ts`, `communities/routes.ts` and `index.ts` — and four of them
depended on D1's `meta.changes` result shape, which libSQL calls `rowsAffected` and `node:sqlite` calls
`changes`. Those sites now call `changesOf()`, which normalises all three. **Semantics preserved:
37/37 unit tests and both end-to-end suites re-verified after the change.**

---

## 2. Layer by layer: what we use, what free things replace it

| Capability | Today | Verified free alternative | Exit cost |
|---|---|---|---|
| **HTTP runtime** | Workers Free (100k req/day, 10 ms CPU) | Deno Deploy, Val Town, Koyeb, any Node host, or a self-hosted box | **Low** — standard fetch handler; the 10 ms CPU ceiling is the real thing being traded away |
| **Database** | D1 (SQLite) | Turso/libSQL, self-hosted SQLite, Neon (Postgres) | **Low** — plain SQLite SQL, one adapter file, `changesOf()` already normalises result shapes |
| **Object storage** | R2 — **not enabled; it requires a payment method even for the free tier**, so it is opt-in only (`CAPACITY.md` §7) | D1/DO SQLite blobs (card-free, default), Backblaze B2, MinIO, any S3-compatible | **Low** — nothing but the `Env` type references it; the `StorageAdapter` makes the choice a config line |
| **Static hosting** | Workers static assets | Pages, Netlify, Vercel, GitHub Pages, Cloudflare-free CDNs | **Low** — it is a Vite build |
| **Async jobs** | Not adopted (Cron if any) | Upstash QStash, Inngest, self-hosted, or the D1 job table already designed | **Low** — no code exists yet |
| **Realtime** | Not adopted | Durable Objects **or** Redis pub/sub, Postgres LISTEN, a socket server | **Medium–high** — this is the one with a real object model. Isolate it in its own module if adopted |
| **AI inference** | Not adopted | Workers AI **or** Groq, Gemini, Ollama/llama.cpp self-hosted | **Low** — not built; put it behind the planned `AIProvider` interface |
| **Email** | Not adopted | **Brevo 300/day free** (`ZERO_COST_STACK.md` §5.4), or self-hosted Listmonk | **Low** |
| **Error tracking** | Not adopted | **Sentry Developer, free** — already non-Cloudflare | n/a |
| **Uptime / cron monitoring** | Not adopted | **UptimeRobot 50 monitors**, **Healthchecks.io 20 checks** — both non-Cloudflare | n/a |
| **CI** | GitHub Actions | Workers Builds (3,000 min) — both free; neither is required | **None** |
| **DNS / CDN** | Cloudflare Free | deSEC, Hurricane Electric Free DNS | **Low** |

**Every layer has a verified free escape** — and one layer (object storage) has a free escape forced on it by
the no-card rule rather than by choice. Three of them (CI, error tracking, monitoring) are *already*
outside Cloudflare, which is the more useful fact: the non-Cloudflare providers we chose are the ones
whose failure modes are visible — a dropped event, a missed ping — not the ones that silently change
pricing.

---

## 3. What is genuinely Cloudflare-specific

Being precise about this is what makes the rest of the document trustworthy.

| Thing | Why it is hard to replace |
|---|---|
| **The free quota bundle** | 100k requests/day + 5M D1 reads + 10 GB R2 + 10k Queue ops + 10k Neurons, on one account, no card. No competitor bundles this much; most give you one of these and charge for the rest. **This is the real dependency and it is a pricing dependency, not a technical one.** |
| **10 ms CPU per request** | Structurally different from Node/VPS hosting where CPU is unbounded. It is why passkeys replaced PBKDF2 (`ZERO_COST_STACK.md` §2). Migrating to any VPS *removes* this constraint — it does not add one. |
| **Durable Objects** | If realtime is built on DOs, leaving means reimplementing the object/hibernation model. Nobody else offers that shape for free. Mitigation: keep realtime in its own module with a narrow interface, so the AI/docs/CMS features are unaffected if it is ever swapped. |
| **Request-scoped limits** | 50 subrequests/call, 100 Workers/account, 5 Cron triggers. Not portable constraints — but they shape how the code is written today. |

Note what is **absent** from that list: the database, the storage, the auth, the framework, the language.
Those are commodity. The lock-in is a *billing relationship*, which is exactly the thing the $0 mandate
already forbids us from deepening.

---

## 4. Three complete $0 stacks that are not this one

Composition check — every one of these is buildable with verified free tiers, and the code above moves to
any of them:

**A. Deno Deploy + Turso + Backblaze B2 + Brevo**
Edge runtime close to Workers in shape, SQLite at the data layer (so the SQL barely changes), S3 storage,
300 emails/day. Trade: smaller free request quota than Workers.

**B. Vercel/Netlify + Neon Postgres + B2**
Most conventional. Trade: Serverless functions on these plans are Class C with billing defaults on
overage — the exact failure mode the mandate excludes — and Postgres means rewriting the SQL dialect.

**C. Self-hosted on a VPS you already own (Class F)**
Everything at once: no CPU ceiling (passwords become viable again), no request cap, no quota. Trade: the
owner becomes the on-call engineer, and it depends on a resource the owner must already have.

**Why we are not on any of them:** A has a smaller free ceiling; B's overage defaults violate the
mandate; C depends on infrastructure that does not exist yet. Cloudflare wins on *free-tier headroom per
euro*, not on being irreplaceable.

---

## 5. The honest gaps

1. **The seam is enforced but never exercised.** No second engine has been run — there is no test suite
   against libSQL or Postgres. The migration is *designed* to be cheap, not *proven* cheap. Proving it
   means a second adapter plus running the 37 unit tests against it; worth doing before, not after, a
   vendor forces the issue.
2. **D1 dialect details are unmeasured.** `RETURNING`, `ON CONFLICT … DO UPDATE`, `json_extract` and
   `INSERT OR IGNORE` are used and are SQLite-specific spellings. They exist in SQLite and libSQL; they
   are not Postgres. So stack B costs more than stack A.
3. **Nothing is deployed.** All of this is against local Miniflare. Portability claims about production
   are claims about local.
4. **`Request.cf` is not used** — good — but the rate limiter trusts `CF-Connecting-IP`, which only means
   something behind Cloudflare.

---

## 6. Decision

**Stay on Cloudflare. Keep the seam. Migrate only when a trigger fires.**

The reasoning is not loyalty, it is arithmetic: the free-tier headroom is the largest available, the code
is already portable to within one 71-line file, and every alternative free stack is either smaller or
violates the no-overage rule. Leaving would spend effort to get *less* free capacity.

What we do instead, permanently:

- `npm run audit:portability` runs in CI. Database access cannot escape the adapter without failing the
  build.
- New vendor shapes (`changesOf`, future `StorageAdapter`, future `AIProvider`) get one normalising
  function, never a call site.
- Realtime, if adopted, lives in its own module behind a narrow interface — the only layer with a real
  exit cost, so it stays quarantined.
- Re-audit on any pricing change, which is already trigger 9 in `ZERO_COST_STACK.md` §7.

**The one-line version:** we do not have a Cloudflare problem, we have a *Cloudflare-dependent free tier*
problem — and the code is already written so that the difference never becomes a rewrite.
