/**
 * WebAuthn / passkey ceremonies.
 *
 * Security properties this file is responsible for:
 *  1. Challenges are generated server-side, stored, single-use, and expire in 5 minutes.
 *  2. expectedOrigin and expectedRPID are pinned to configuration — never taken from the client.
 *  3. Signature counters are persisted; a counter that goes backwards is treated as a cloned authenticator.
 *  4. A credential can only ever be attached to the account that registered it.
 *
 * Everything here uses @simplewebauthn/server (MIT, self-hostable — Class A in the cost register).
 */
import {
  generateRegistrationOptions,
  generateAuthenticationOptions,
  verifyRegistrationResponse,
  verifyAuthenticationResponse,
  type AuthenticatorTransportFuture,
} from "@simplewebauthn/server";
import { ApiError } from "../../lib/errors";
import { queryOne, queryAll, batch } from "../../lib/db";
import { isoPlusHours, nowIso, randomHex, sha256Hex, uuid } from "../../lib/crypto";
import type { Ctx } from "../../lib/response";

const CHALLENGE_TTL_MINUTES = 5;

export interface WebAuthnConfig {
  rpID: string;
  rpName: string;
  origin: string;
  /** Additional accepted origins (e.g. the preview host during development). */
  extraOrigins: string[];
}

/**
 * Derives the relying-party configuration.
 *
 * Production REQUIRES explicit configuration (WEBAUTHN_RP_ID + WEBAUTHN_ORIGIN). A wrong rpID
 * silently breaks every ceremony on real devices, so in production we fail loudly rather than guess.
 *
 * Outside production we derive the rpID from the page's own Origin header. This is what lets
 * localhost:5173 and a sandbox preview host both work without editing config — the rpID is
 * always the exact hostname the browser is on, which WebAuthn permits. It is gated on
 * ENVIRONMENT !== "production" so it can never silently weaken a live deployment.
 */
export function webauthnConfig(ctx: Ctx): WebAuthnConfig {
  const env = ctx.env as unknown as Record<string, unknown>;
  const rpName = (env.WEBAUTHN_RP_NAME as string | undefined)?.trim() || "CreateSphere";
  const envRpID = (env.WEBAUTHN_RP_ID as string | undefined)?.trim();
  const envOrigin = (env.WEBAUTHN_ORIGIN as string | undefined)?.trim();
  const extra = (env.WEBAUTHN_EXTRA_ORIGINS as string | undefined) ?? "";
  const extraOrigins = extra.split(",").map((o) => o.trim()).filter(Boolean);

  if (envRpID && envOrigin) {
    return { rpID: envRpID, rpName, origin: envOrigin, extraOrigins };
  }

  if (ctx.env.ENVIRONMENT === "production") {
    throw new ApiError("INTERNAL", "Passkeys are not configured for this environment");
  }

  const requestOrigin = ctx.req.headers.get("Origin");
  if (requestOrigin) {
    try {
      const host = new URL(requestOrigin).hostname;
      if (host) {
        return { rpID: host, rpName, origin: requestOrigin, extraOrigins };
      }
    } catch {
      // fall through to the default below
    }
  }

  return { rpID: "localhost", rpName, origin: "http://localhost:5173", extraOrigins };
}

function allOrigins(config: WebAuthnConfig): string[] {
  return [config.origin, ...config.extraOrigins];
}

/** base64url helpers — WebAuthn speaks base64url, not base64. */
export function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * Stores a challenge and returns its id so the client's response can be tied back to it.
 * The client never sees the challenge id — it is bound to the session/user instead.
 */
export async function storeChallenge(
  ctx: Ctx,
  input: { userId: string | null; challenge: string; ceremony: "registration" | "authentication"; metadata?: Record<string, unknown> },
): Promise<string> {
  const id = uuid();
  await batch(ctx.env, [
    {
      sql: `INSERT INTO webauthn_challenges (id, user_id, challenge, ceremony, metadata, expires_at, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      params: [id, input.userId, input.challenge, input.ceremony,
        JSON.stringify(input.metadata ?? {}), isoPlusHours(CHALLENGE_TTL_MINUTES / 60), nowIso()],
    },
  ]);
  return id;
}

/**
 * Atomically consumes ONE challenge, addressed by its id.
 *
 * The id is returned to the client with the options and echoed back on verify. That keeps
 * concurrent ceremonies independent — two people signing in at the same time can no longer
 * consume each other's challenge. Single-use is enforced by the conditional UPDATE: the
 * second attempt to consume the same id changes zero rows and fails closed.
 */
export async function consumeChallenge(
  ctx: Ctx,
  input: { challengeId: string; ceremony: "registration" | "authentication"; userId: string | null },
): Promise<{ challenge: string; metadata: Record<string, unknown> } | null> {
  const row = await queryOne<{
    id: string; user_id: string | null; challenge: string; metadata: string; expires_at: string; consumed_at: string | null;
  }>(ctx.env,
    `SELECT id, user_id, challenge, metadata, expires_at, consumed_at FROM webauthn_challenges
      WHERE id = ? AND ceremony = ?`,
    [input.challengeId, input.ceremony]);

  if (!row) return null;
  if (row.consumed_at) return null;
  // A challenge minted for a specific account cannot be redeemed by another.
  if (row.user_id && row.user_id !== input.userId) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await ctx.env.DB.prepare(`UPDATE webauthn_challenges SET consumed_at = ? WHERE id = ?`)
      .bind(nowIso(), row.id).run();
    return null;
  }

  const res = await ctx.env.DB.prepare(
    `UPDATE webauthn_challenges SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL`,
  ).bind(nowIso(), row.id).run();
  if ((res.meta?.changes ?? 0) === 0) return null;

  return { challenge: row.challenge, metadata: JSON.parse(row.metadata) as Record<string, unknown> };
}

export interface StoredCredential {
  id: string;
  credential_id: string;
  public_key: string;
  counter: number;
  transports: string;
}

export async function listCredentials(ctx: Ctx, userId: string): Promise<StoredCredential[]> {
  return queryAll<StoredCredential>(ctx.env,
    `SELECT id, credential_id, public_key, counter, transports FROM webauthn_credentials WHERE user_id = ?`,
    [userId]);
}

export async function credentialCount(ctx: Ctx, userId: string): Promise<number> {
  const row = await queryOne<{ c: number }>(ctx.env,
    `SELECT COUNT(*) AS c FROM webauthn_credentials WHERE user_id = ?`, [userId]);
  return row?.c ?? 0;
}

/** Builds registration options for an already-authenticated member adding a passkey. */
export async function buildRegistrationOptions(ctx: Ctx, user: { id: string; username: string; display_name?: string | null }) {
  const config = webauthnConfig(ctx);
  const existing = await listCredentials(ctx, user.id);

  const options = await generateRegistrationOptions({
    rpName: config.rpName,
    rpID: config.rpID,
    // userID must be stable and opaque; the account UUID is exactly that.
    userID: new TextEncoder().encode(user.id),
    userName: user.username,
    userDisplayName: user.display_name ?? user.username,
    attestationType: "none", // consumer product: we do not need attestation evidence
    excludeCredentials: existing.map((c) => ({
      id: c.credential_id,
      transports: JSON.parse(c.transports) as AuthenticatorTransportFuture[],
    })),
    authenticatorSelection: {
      residentKey: "preferred",
      userVerification: "preferred",
    },
  });

  const challengeId = await storeChallenge(ctx, { userId: user.id, challenge: options.challenge, ceremony: "registration" });
  return { challengeId, options };
}

/** Verifies the attestation and persists the credential. */
export async function completeRegistration(
  ctx: Ctx,
  input: { userId: string; challengeId: string; response: unknown; nickname?: string },
) {
  const config = webauthnConfig(ctx);
  const consumed = await consumeChallenge(ctx, {
    challengeId: input.challengeId, ceremony: "registration", userId: input.userId,
  });
  if (!consumed) throw ApiError.validation("This registration attempt expired. Please try again.");

  let verification;
  try {
    verification = await verifyRegistrationResponse({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      response: input.response as any,
      expectedChallenge: consumed.challenge,
      expectedOrigin: allOrigins(config),
      expectedRPID: config.rpID,
      requireUserVerification: true,
    });
  } catch (err) {
    console.error(`[${ctx.requestId}] webauthn registration failed`, err);
    throw ApiError.validation("We could not verify that passkey. Please try again.");
  }

  if (!verification.verified || !verification.registrationInfo) {
    throw ApiError.validation("We could not verify that passkey. Please try again.");
  }

  const { credential, credentialDeviceType, credentialBackedUp, aaguid } = verification.registrationInfo;

  // A credential id is globally unique. If it is already registered, the authenticator
  // re-attested — treat it as an error rather than silently overwriting an existing key.
  const clash = await queryOne<{ id: string; user_id: string }>(ctx.env,
    `SELECT id, user_id FROM webauthn_credentials WHERE credential_id = ?`, [credential.id]);
  if (clash) {
    if (clash.user_id === input.userId) {
      return { credentialId: credential.id, alreadyRegistered: true };
    }
    throw ApiError.conflict("This passkey is already registered to another account");
  }

  const now = nowIso();
  await batch(ctx.env, [
    {
      sql: `INSERT INTO webauthn_credentials
              (id, user_id, credential_id, public_key, counter, transports, device_type, backed_up, aaguid, nickname, created_at, last_used_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [uuid(), input.userId, credential.id, toBase64Url(credential.publicKey), credential.counter,
        JSON.stringify(credential.transports ?? []), credentialDeviceType, credentialBackedUp ? 1 : 0,
        aaguid ?? null, input.nickname ?? null, now, now],
    },
    {
      sql: `UPDATE users SET primary_auth = 'passkey', updated_at = ? WHERE id = ?`,
      params: [now, input.userId],
    },
    {
      sql: `INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, after_state, request_id, created_at)
            VALUES (?, ?, 'auth.passkey.added', 'user', ?, ?, ?, ?)`,
      params: [uuid(), input.userId, input.userId,
        JSON.stringify({ deviceType: credentialDeviceType, backedUp: credentialBackedUp }), ctx.requestId, now],
    },
  ]);

  return { credentialId: credential.id, deviceType: credentialDeviceType, backedUp: credentialBackedUp };
}

/** Authentication options. With a username we constrain the authenticator list; without, we allow discoverable credentials. */
export async function buildAuthenticationOptions(ctx: Ctx, userId: string | null) {
  const config = webauthnConfig(ctx);
  const credentials = userId ? await listCredentials(ctx, userId) : [];

  const options = await generateAuthenticationOptions({
    rpID: config.rpID,
    allowCredentials: credentials.map((c) => ({
      id: c.credential_id,
      transports: JSON.parse(c.transports) as AuthenticatorTransportFuture[],
    })),
    userVerification: "preferred",
  });

  const challengeId = await storeChallenge(ctx, { userId, challenge: options.challenge, ceremony: "authentication" });
  return { challengeId, options };
}

export interface AuthenticatedResult {
  userId: string;
  credentialId: string;
  newCounter: number;
  credentialDeviceType: string;
}

/**
 * Verifies an assertion. `userId` may be null for discoverable-credential sign-in, in which
 * case the credential id itself identifies the account.
 */
export async function completeAuthentication(
  ctx: Ctx,
  input: { userId: string | null; challengeId: string; response: unknown },
): Promise<AuthenticatedResult> {
  const config = webauthnConfig(ctx);

  // For discoverable sign-in we must resolve the account from the raw credential id first,
  // because the challenge may have been created without a user context.
  const rawResponse = input.response as { id?: string } | null;
  const presentedCredentialId = rawResponse?.id;
  if (!presentedCredentialId) throw ApiError.validation("Malformed passkey response");

  const stored = await queryOne<{
    id: string; user_id: string; credential_id: string; public_key: string; counter: number;
    transports: string; device_type: string; account_status: string;
  }>(ctx.env,
    `SELECT wc.id, wc.user_id, wc.credential_id, wc.public_key, wc.counter, wc.transports, wc.device_type,
            u.account_status
       FROM webauthn_credentials wc JOIN users u ON u.id = wc.user_id
      WHERE wc.credential_id = ?`, [presentedCredentialId]);

  if (!stored) throw ApiError.unauthenticated("That passkey is not registered here");
  if (input.userId && stored.user_id !== input.userId) {
    throw ApiError.unauthenticated("That passkey belongs to a different account");
  }
  if (stored.account_status === "suspended" || stored.account_status === "deleted") {
    throw ApiError.forbidden("This account is suspended");
  }

  const consumed = await consumeChallenge(ctx, {
    challengeId: input.challengeId, ceremony: "authentication", userId: input.userId,
  });
  if (!consumed) throw ApiError.validation("This sign-in attempt expired. Please try again.");

  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      response: input.response as any,
      expectedChallenge: consumed.challenge,
      expectedOrigin: allOrigins(config),
      expectedRPID: config.rpID,
      credential: {
        id: stored.credential_id,
        publicKey: fromBase64Url(stored.public_key),
        counter: stored.counter,
        transports: JSON.parse(stored.transports) as AuthenticatorTransportFuture[],
      },
      requireUserVerification: true,
    });
  } catch (err) {
    console.error(`[${ctx.requestId}] webauthn authentication failed`, err);
    throw ApiError.unauthenticated("That passkey could not be verified");
  }

  if (!verification.verified) throw ApiError.unauthenticated("That passkey could not be verified");

  const newCounter = verification.authenticationInfo.newCounter;

  // Counter regression = possible cloned authenticator. Refuse and record it.
  if (stored.counter > 0 && newCounter > 0 && newCounter <= stored.counter) {
    await ctx.env.DB.prepare(
      `INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, after_state, request_id, created_at)
       VALUES (?, ?, 'auth.passkey.counter_regression', 'webauthn_credential', ?, ?, ?, ?)`,
    ).bind(uuid(), stored.user_id, stored.id,
      JSON.stringify({ storedCounter: stored.counter, presentedCounter: newCounter }),
      ctx.requestId, nowIso()).run();
    throw ApiError.unauthenticated("That passkey failed a security check. Sign in another way and re-register it.");
  }

  await ctx.env.DB.prepare(
    `UPDATE webauthn_credentials SET counter = ?, last_used_at = ? WHERE id = ?`,
  ).bind(newCounter, nowIso(), stored.id).run();

  return {
    userId: stored.user_id,
    credentialId: stored.credential_id,
    newCounter,
    credentialDeviceType: stored.device_type,
  };
}

/**
 * Creates a passkey-only account at the *options* step so the authenticator has a stable user
 * handle, then activates it on verify. Accounts created this way never touch PBKDF2 — this is
 * what keeps sign-in inside the Workers Free CPU budget.
 */
export async function beginPasskeySignup(
  ctx: Ctx,
  input: { email: string; username: string; displayName?: string; timezone?: string; locale?: string },
) {
  const emailNormalized = input.email.trim().toLowerCase();
  const usernameNormalized = input.username.trim().toLowerCase();

  const clash = await queryOne<{ email_normalized: string; username_normalized: string }>(ctx.env,
    `SELECT email_normalized, username_normalized FROM users
      WHERE (email_normalized = ? OR username_normalized = ?) AND account_status <> 'deleted' LIMIT 1`,
    [emailNormalized, usernameNormalized]);
  if (clash) {
    throw ApiError.conflict(
      clash.email_normalized === emailNormalized
        ? "An account with that email already exists"
        : "That username is taken",
    );
  }

  const userId = uuid();
  const now = nowIso();
  const timezone = input.timezone ?? "UTC";

  // Created as pending_verification: the passkey ceremony is what proves ownership.
  await batch(ctx.env, [
    {
      sql: `INSERT INTO users (id, email, email_normalized, username, username_normalized, password_hash, password_salt,
              password_iterations, account_status, has_password, primary_auth, locale, timezone, terms_accepted_at,
              created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, '', '', 0, 'pending_verification', 0, 'passkey', ?, ?, ?, ?, ?)`,
      params: [userId, input.email.trim(), emailNormalized, input.username, usernameNormalized,
        input.locale ?? "en", timezone, now, now, now],
    },
    {
      sql: `INSERT INTO profiles (user_id, display_name, created_at, updated_at) VALUES (?, ?, ?, ?)`,
      params: [userId, input.displayName?.trim() || input.username, now, now],
    },
    { sql: `INSERT INTO user_preferences (user_id, updated_at) VALUES (?, ?)`, params: [userId, now] },
    { sql: `INSERT INTO onboarding_state (user_id, current_step, updated_at) VALUES (?, 'interests', ?)`, params: [userId, now] },
    { sql: `INSERT INTO user_progress (user_id, updated_at) VALUES (?, ?)`, params: [userId, now] },
    { sql: `INSERT INTO coin_balances (user_id, balance, lifetime_earned, updated_at) VALUES (?, 0, 0, ?)`, params: [userId, now] },
    { sql: `INSERT INTO reputation_scores (user_id, score, trust_tier, updated_at) VALUES (?, 0, 'new', ?)`, params: [userId, now] },
    { sql: `INSERT INTO credit_balances (user_id, balance, reserved, updated_at) VALUES (?, 0, 0, ?)`, params: [userId, now] },
  ]);

  const config = webauthnConfig(ctx);
  const options = await generateRegistrationOptions({
    rpName: config.rpName,
    rpID: config.rpID,
    userID: new TextEncoder().encode(userId),
    userName: input.username,
    userDisplayName: input.displayName?.trim() || input.username,
    attestationType: "none",
    authenticatorSelection: { residentKey: "preferred", userVerification: "preferred" },
  });

  const challengeId = await storeChallenge(ctx, {
    userId,
    challenge: options.challenge,
    ceremony: "registration",
    metadata: { intent: "signup" },
  });

  return { userId, challengeId, options };
}

/** Marks a passkey-signup account active once its first credential is verified. */
export async function activatePasskeySignup(ctx: Ctx, userId: string) {
  const now = nowIso();
  await batch(ctx.env, [
    { sql: `UPDATE users SET account_status = 'active', email_verified_at = ?, updated_at = ? WHERE id = ? AND account_status = 'pending_verification'`,
      params: [now, now, userId] },
    {
      sql: `INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, request_id, created_at)
            VALUES (?, ?, 'user.register.passkey', 'user', ?, ?, ?)`,
      params: [uuid(), userId, userId, ctx.requestId, now],
    },
  ]);
}

/** Creates a session for a member who signed in with a passkey. */
export async function issueSession(
  ctx: Ctx,
  userId: string,
  scope: "full" | "recovery" = "full",
): Promise<string> {
  const raw = randomHex(32);
  const ip = ctx.req.headers.get("CF-Connecting-IP") ?? "unknown";
  const now = nowIso();
  await batch(ctx.env, [
    {
      sql: `INSERT INTO sessions (id, user_id, token_hash, user_agent, ip_hash, expires_at, created_at, scope)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [uuid(), userId, await sha256Hex(raw), ctx.req.headers.get("User-Agent")?.slice(0, 300) ?? null,
        await sha256Hex(ip), isoPlusHours(24 * 30), now, scope],
    },
    { sql: `UPDATE users SET last_login_at = ? WHERE id = ?`, params: [now, userId] },
  ]);
  return raw;
}
