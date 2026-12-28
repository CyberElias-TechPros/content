# Authentication Model

CreateSphere uses **passkeys (WebAuthn) as the primary sign-in method**, with passwords available as a
fallback. This document explains the model, why it is built this way, and how to operate it.

---

## 1. Why passkeys are primary

Password hashing is expensive. PBKDF2-SHA256 at 210,000 iterations costs roughly **35 ms of CPU**, and the
Cloudflare Workers Free plan allows **10 ms CPU per invocation**. Sign-in on a password-only design cannot
fit the $0 stack.

Passkey verification is an **ECDSA signature check — about 1 ms** — and it is strictly better on security:
there is no shared secret to phish, no password to reuse, and no hash database to steal. The convincing
argument for the mandate was cost; the security improvement is the reason to keep it.

Detailed cost reasoning: `ZERO_COST_STACK.md` §2.

---

## 2. Account shapes

| Shape | `has_password` | `primary_auth` | Can sign in with |
|---|---|---|---|
| Passkey-only (default signup) | 0 | `passkey` | Passkey |
| Passkey + backup password | 1 | `passkey` | Passkey or password |
| Password only (legacy / unsupported browser) | 1 | `password` | Password |

Nothing in the product may assume an account has a password. `has_password` is the single source of truth,
and the password login endpoint returns a *specific, actionable* message for passkey-only accounts rather
than "incorrect password" — otherwise members enter a reset loop that cannot help them.

---

## 3. Ceremonies

### Sign-up (no password ever touches the server)

```
POST /auth/webauthn/signup/options   { email, username, displayName? }
  → creates the user row with account_status = 'pending_verification', has_password = 0
  → returns { userId, challengeId, options }

POST /auth/webauthn/signup/verify    { userId, challengeId, response }
  → verifies the attestation, stores the credential, activates the account
  → sets the session cookie
```

The account is only activated when the passkey ceremony succeeds — the passkey *is* the proof of ownership.
Duplicate email or username is rejected at the options step, before any ceremony work happens.

### Sign-in

```
POST /auth/webauthn/login/options    { username? }
  → { challengeId, options }
  → with a username: allowCredentials is narrowed to that account's passkeys
  → without: discoverable credentials, so the device offers its saved passkeys

POST /auth/webauthn/login/verify     { username?, challengeId, response }
  → verifies the assertion, checks the counter, updates last_used_at
  → sets the session cookie
```

An unknown username is **not** an error at the options step. Rejecting it would tell an attacker which
usernames exist, and a discoverable credential can still complete sign-in without one.

### Adding a passkey to an existing account

`POST /auth/webauthn/register/options` then `/register/verify`. Requires a session. `excludeCredentials`
prevents re-registering a device that is already on the account.

---

## 4. Security properties actually enforced

| Property | How |
|---|---|
| Challenge is server-generated and single-use | Stored in `webauthn_challenges`; consumed by a conditional `UPDATE ... WHERE consumed_at IS NULL`, so a second attempt changes zero rows and fails |
| Challenges cannot be crossed between people | Each challenge has its own id, echoed by the client on verify. Concurrent ceremonies are independent — this replaced an earlier "most recent challenge" lookup that could race |
| A challenge minted for one account cannot be redeemed by another | `user_id` on the challenge row is compared on consume |
| Expiry | 5 minutes; expired challenges are marked consumed and rejected |
| Origin and RP ID are pinned | `expectedOrigin` / `expectedRPID` come from configuration in production, never from the client |
| Signature counters are checked | A counter that goes backwards is treated as a possible cloned authenticator: the attempt is refused and written to `audit_logs` |
| Credentials are bound to one account | A credential id already registered elsewhere returns `CONFLICT`, never a silent overwrite |
| No lockout | The last passkey cannot be removed unless a password exists as an alternative route in |
| User verification is required | `requireUserVerification: true` — a bare "is this the right device" is not enough |

### Deliberately not done

- **Attestation is not verified** (`attestationType: "none"`). It would restrict which authenticators are
  allowed, adds a trust-list maintenance burden, and provides little for a consumer product.
- **No account recovery by email.** Cloudflare cannot email an arbitrary member for free, and the mandate
  forbids adding a billing instrument. Free senders do exist (Brevo, 300/day, no card —
  `ZERO_COST_STACK.md` §5.5), so this is now a *deliberate ordering* rather than an impossibility: recovery
  runs on codes the member holds, and email reset would be added later as convenience *on top of* that, never
  as the only route in. Sign-up still nudges members to add a backup password after onboarding.

---

## 5. Account recovery without email

Email reset links are the normal answer, and they are not available on the hosting plan: Cloudflare's free
tier refuses mail to any address that is not verified in your own account, and Firebase was evaluated and
rejected for the same reason (`ZERO_COST_STACK.md` §4.1).

Free senders do exist — Brevo allows 300 emails/day with no card (`ZERO_COST_STACK.md` §5.5) — but a free
tier is a business decision that can change, and three of them changed in the last four months alone. So
recovery is built on something no vendor can revoke: **codes the member holds**. Email reset can be layered
above this later; it must never sit underneath it.

### Recovery codes

A signed-in member can generate **10 single-use recovery codes** from Profile → Security. They are shown
exactly once, then only their hashes exist.

- Format `CS-XXXXX-XXXXX-XXXXX` — 15 symbols from `23456789ABCDEFGHJKMNPQRSTVWXYZ`, so `I`, `L`, `O`, `U`,
  `0` and `1` never appear and transcription errors drop.
- **~73 bits of entropy each.** Drawn from `crypto.getRandomValues` with rejection sampling, so every symbol
  is uniform rather than modulo-biased.
- Stored as **SHA-256**, deliberately not PBKDF2. At 73 bits an offline attack is already infeasible, so a
  slow hash would only burn the Workers Free CPU budget for no security gain.
- Generating a new batch **retires the previous one** — no accumulation of live credentials.
- Single use is enforced in SQL: `UPDATE … WHERE used_at IS NULL` plus a `meta.changes` check, so two
  simultaneous redemptions cannot both succeed.

### The lockout path

Losing every passkey normally means a lost account. Instead:

1. Member enters email + one recovery code at `/recover`.
2. They get a **`recovery`-scope session** — a deliberately crippled session. It can reach only
   `GET /auth/me`, `POST /auth/logout`, `GET /auth/webauthn/credentials`,
   `POST /auth/webauthn/register/options`, `POST /auth/webauthn/register/verify`, `POST /auth/password` and
   `GET /auth/recovery/status`. **Everything else returns `403`** with
   *"This session is only allowed to add a new passkey or password. Finish recovering your account first."*
3. They register a new passkey (or set a password). That flips the session to `full` scope and returns
   `recoveryCompleted: true`.
4. The recovered session can then be used normally; the redeemed code is dead.

The scope check lives in **one place** (`services/api/src/index.ts`, `RECOVERY_ALLOWED`) rather than in
individual handlers, so a newly added route is protected by default instead of leaking access by omission.

### What recovery deliberately does not do

- **No email is sent.** A stolen code is the only thing that can be used, and it is single-use.
- **No account enumeration.** Unknown email, wrong code, used code and superseded batch return one identical
  error and the same status.
- Redemption is rate-limited by IP and every attempt is audited (`auth.recovery.redeemed`), with an in-app
  notification telling the member how many codes remain.

---

## 6. Configuration

| Variable | Development | Production |
|---|---|---|
| `WEBAUTHN_RP_ID` | unset — derived from the page `Origin` | **Required.** Registrable domain, e.g. `createsphere.app` |
| `WEBAUTHN_RP_NAME` | `CreateSphere` | `CreateSphere` |
| `WEBAUTHN_ORIGIN` | unset — derived from the request `Origin` | **Required.** e.g. `https://createsphere.app` |
| `WEBAUTHN_EXTRA_ORIGINS` | unset | Comma-separated extras (staging, preview hosts) |

In development the relying party is derived from the request's `Origin` header so `localhost:5173` and a
sandbox preview host both work without editing config. That derivation is gated on
`ENVIRONMENT !== "production"`; in production, missing configuration **throws** rather than guessing,
because a wrong `RP_ID` silently breaks every passkey on every device.

`GET /api/v1/auth/webauthn/config` returns the resolved `rpID` — use it to diagnose "this site's address
does not match the passkey configuration" errors.

### Operational gotchas

- A passkey is bound to the origin **and** RP ID it was created with. Changing domains invalidates every
  existing passkey. Do not move domains after launch without a migration plan.
- `http://` only works for `localhost`. Any real deployment must be HTTPS.
- Preview URLs change. Passkeys created against one preview host will not work on the next one — expected,
  and harmless.

---

## 7. Verification status

**Verified automatically** (`services/api/tests/webauthn.test.ts`, 9 tests): a synthetic authenticator
generates a real P-256 keypair, builds spec-shaped `authData` / `clientDataJSON`, signs, and runs through
the same verification path the Worker uses. Covered: successful registration, successful authentication,
challenge mismatch, replayed challenge, tampered `authData`, wrong origin, wrong private key, and the
base64url/COSE round-trip through storage.

**Verified end to end over HTTP** against the running Worker (18 checks): sign-up options → attestation →
account activated and session issued → password login correctly refused with a helpful message → passkey
login → session valid → replay rejected → assertion for a different challenge rejected → credential listing
→ cannot remove the only sign-in method → password set → password login now works → duplicate email
rejected.

**Recovery verified end to end over HTTP** (21 checks): generate 10 codes → format and uniqueness assertions →
wipe every passkey to simulate total lockout → wrong code rejected → valid code accepted in the wrong case →
recovery session authenticates → recovery session is refused on `/feed`, `/rewards/me` and code generation
with `403` → redeemed code cannot be replayed → unused count decremented → new passkey registered through the
scoped session → scope restored to `full` → sign-in works with the replacement passkey → unknown email returns
the same generic error as a wrong code. Plus 10 unit tests over generation, normalisation and hashing.

**Not verified:** the platform prompt on real hardware (Face ID / Touch ID / Windows Hello / Android).
That needs a physical device. Before launch, test on: iOS Safari, Android Chrome, Windows Hello, macOS
Touch ID, and one hardware security key.
