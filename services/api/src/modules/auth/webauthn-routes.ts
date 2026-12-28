/**
 * Passkey HTTP surface. Public routes are rate-limited; authenticated routes require a session.
 */
import { Router } from "../../lib/router";
import { ok } from "../../lib/response";
import { ApiError } from "../../lib/errors";
import { requireUser } from "../../middleware/permissions";
import { requireFlag } from "../../lib/flags";
import { enforceRateLimit } from "../../middleware/rate-limit";
import { sessionCookie } from "../../middleware/auth";
import { sha256Hex } from "../../lib/crypto";
import { queryOne, queryAll, execute } from "../../lib/db";
import {
  activatePasskeySignup,
  beginPasskeySignup,
  buildAuthenticationOptions,
  buildRegistrationOptions,
  completeAuthentication,
  completeRegistration,
  credentialCount,
  issueSession,
  listCredentials,
  webauthnConfig,
} from "./webauthn";
import { finishRecovery } from "./recovery";
import { passkeySignupSchema } from "@createsphere/validation";

export const webauthnRoutes = new Router();

/** Public config probe so the client knows the relying party without hard-coding it. */
webauthnRoutes.get("/auth/webauthn/config", async (ctx) => {
  const config = webauthnConfig(ctx);
  return ok(ctx, { rpID: config.rpID, rpName: config.rpName });
}, false);

// ---------------------------------------------------------------- signup (passkey-first)

webauthnRoutes.post("/auth/webauthn/signup/options", async (ctx) => {
  // Same switch as password registration — otherwise closing signups would only close half of them.
  await requireFlag(ctx.env, "registration_open", "Registration is currently closed. Please check back soon.");
  const ip = ctx.req.headers.get("CF-Connecting-IP") ?? "unknown";
  await enforceRateLimit(ctx, "register", await sha256Hex(ip));

  const body = (await ctx.req.json().catch(() => ({}))) as Record<string, unknown>;
  const parsed = passkeySignupSchema.safeParse(body);
  if (!parsed.success) {
    throw ApiError.validation("Please check the highlighted fields", parsed.error.flatten());
  }

  const { userId, challengeId, options } = await beginPasskeySignup(ctx, parsed.data);
  return ok(ctx, { userId, challengeId, options }, { status: 201 });
}, false);

webauthnRoutes.post("/auth/webauthn/signup/verify", async (ctx) => {
  const body = (await ctx.req.json().catch(() => ({}))) as { userId?: string; challengeId?: string; response?: unknown };
  if (!body.userId || !body.challengeId || !body.response) throw ApiError.validation("Missing registration response");

  const user = await queryOne<{ id: string; account_status: string }>(ctx.env,
    `SELECT id, account_status FROM users WHERE id = ?`, [body.userId]);
  if (!user) throw ApiError.notFound("That signup attempt no longer exists");

  const result = await completeRegistration(ctx, {
    userId: user.id, challengeId: body.challengeId, response: body.response,
  });
  await activatePasskeySignup(ctx, user.id);

  const sessionToken = await issueSession(ctx, user.id);
  const profile = await queryOne<{ display_name: string | null; username: string }>(ctx.env,
    `SELECT p.display_name, u.username FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.id = ?`,
    [user.id]);

  return ok(ctx, {
    id: user.id,
    username: profile?.username,
    displayName: profile?.display_name,
    credentialId: result.credentialId,
    onboardingRequired: true,
  }, { status: 201, headers: { "Set-Cookie": sessionCookie(sessionToken) } });
}, false);

// ---------------------------------------------------------------- registration (add a passkey)

webauthnRoutes.post("/auth/webauthn/register/options", async (ctx) => {
  const user = requireUser(ctx);
  const row = await queryOne<{ display_name: string | null }>(ctx.env,
    `SELECT display_name FROM profiles WHERE user_id = ?`, [user.id]);
  const { challengeId, options } = await buildRegistrationOptions(ctx, {
    id: user.id, username: user.username, display_name: row?.display_name ?? null,
  });
  return ok(ctx, { challengeId, options });
});

webauthnRoutes.post("/auth/webauthn/register/verify", async (ctx) => {
  const user = requireUser(ctx);
  const body = (await ctx.req.json().catch(() => ({}))) as { challengeId?: string; response?: unknown; nickname?: string };
  if (!body.challengeId || !body.response) throw ApiError.validation("Missing registration response");
  const result = await completeRegistration(ctx, {
    userId: user.id,
    challengeId: body.challengeId,
    response: body.response,
    nickname: typeof body.nickname === "string" ? body.nickname.slice(0, 60) : undefined,
  });

  // If the member arrived through a recovery code, this new passkey is what finishes
  // the recovery: restore the session to full scope.
  const wasRecovering = ctx.session?.scope === "recovery";
  if (wasRecovering) await finishRecovery(ctx, user.id);

  return ok(ctx, { ...result, recoveryCompleted: wasRecovering }, { status: 201 });
});

// ---------------------------------------------------------------- authentication

webauthnRoutes.post("/auth/webauthn/login/options", async (ctx) => {
  const ip = ctx.req.headers.get("CF-Connecting-IP") ?? "unknown";
  await enforceRateLimit(ctx, "login", await sha256Hex(`passkey:${ip}`));

  const body = (await ctx.req.json().catch(() => ({}))) as { username?: string };
  let userId: string | null = null;

  if (body.username) {
    const row = await queryOne<{ id: string }>(ctx.env,
      `SELECT id FROM users WHERE username_normalized = ? AND account_status = 'active'`,
      [body.username.trim().toLowerCase()]);
    // Deliberately not an error: a discoverable credential can still complete sign-in,
    // and a "no such user" reply would leak which usernames exist.
    userId = row?.id ?? null;
  }

  const { challengeId, options } = await buildAuthenticationOptions(ctx, userId);
  return ok(ctx, { challengeId, options });
}, false);

webauthnRoutes.post("/auth/webauthn/login/verify", async (ctx) => {
  const ip = ctx.req.headers.get("CF-Connecting-IP") ?? "unknown";
  await enforceRateLimit(ctx, "login", await sha256Hex(`passkey-verify:${ip}`));

  const body = (await ctx.req.json().catch(() => ({}))) as { username?: string; challengeId?: string; response?: unknown };
  if (!body.challengeId || !body.response) throw ApiError.validation("Missing authentication response");

  let expectedUserId: string | null = null;
  if (body.username) {
    const row = await queryOne<{ id: string }>(ctx.env,
      `SELECT id FROM users WHERE username_normalized = ?`, [body.username.trim().toLowerCase()]);
    expectedUserId = row?.id ?? null;
    if (!expectedUserId) throw ApiError.unauthenticated("That passkey could not be verified");
  }

  // The challenge was stored under the same user context used at options time.
  const result = await completeAuthentication(ctx, {
    userId: expectedUserId,
    challengeId: body.challengeId,
    response: body.response,
  });

  const sessionToken = await issueSession(ctx, result.userId);
  return ok(ctx, { id: result.userId, method: "passkey" }, {
    headers: { "Set-Cookie": sessionCookie(sessionToken) },
  });
}, false);

// ---------------------------------------------------------------- credential management

webauthnRoutes.get("/auth/webauthn/credentials", async (ctx) => {
  const user = requireUser(ctx);
  const rows = await queryAll<{
    id: string; transports: string; device_type: string; backed_up: number;
    nickname: string | null; created_at: string; last_used_at: string | null;
  }>(ctx.env,
    `SELECT id, transports, device_type, backed_up, nickname, created_at, last_used_at
       FROM webauthn_credentials WHERE user_id = ? ORDER BY created_at ASC`, [user.id]);

  const accounts = await queryOne<{ has_password: number; primary_auth: string }>(ctx.env,
    `SELECT has_password, primary_auth FROM users WHERE id = ?`, [user.id]);

  return ok(ctx, {
    credentials: rows.map((c) => ({
      id: c.id,
      // The public key is deliberately never returned — it has no client use.
      nickname: c.nickname,
      deviceType: c.device_type,
      // "multiDevice" means the passkey is synced (iCloud Keychain, Google Password Manager),
      // so losing this device does not lose the passkey. Worth surfacing to members.
      synced: c.backed_up === 1,
      createdAt: c.created_at,
      lastUsedAt: c.last_used_at,
      transports: JSON.parse(c.transports) as string[],
    })),
    count: rows.length,
    hasPassword: accounts?.has_password === 1,
    primaryAuth: accounts?.primary_auth ?? "password",
    sessionScope: ctx.session?.scope ?? "full",
  });
});

webauthnRoutes.delete("/auth/webauthn/credentials/:id", async (ctx) => {
  const user = requireUser(ctx);
  const rows = await listCredentials(ctx, user.id);
  const target = rows.find((c) => c.id === ctx.params.id);
  if (!target) throw ApiError.notFound("Passkey not found");

  const accounts = await queryOne<{ has_password: number }>(ctx.env,
    `SELECT has_password FROM users WHERE id = ?`, [user.id]);

  // Never allow someone to lock themselves out: the last passkey can only be removed
  // if a password exists as an alternative way in.
  if (rows.length === 1 && accounts?.has_password !== 1) {
    throw ApiError.validation("This is your only way to sign in. Set a password first, then remove it.");
  }

  await execute(ctx.env, `DELETE FROM webauthn_credentials WHERE id = ? AND user_id = ?`, [target.id, user.id]);
  const remaining = await credentialCount(ctx, user.id);
  if (remaining === 0) {
    await execute(ctx.env, `UPDATE users SET primary_auth = 'password' WHERE id = ?`, [user.id]);
  }
  await execute(ctx.env,
    `INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, request_id, created_at)
     VALUES (?, ?, 'auth.passkey.removed', 'webauthn_credential', ?, ?, ?)`,
    [crypto.randomUUID(), user.id, target.id, ctx.requestId, new Date().toISOString()]);

  return ok(ctx, { removed: true, remaining });
});
