/**
 * Auth: register, login, logout, me. Session = opaque random token, stored as SHA-256 hash.
 * No third-party auth provider (Class A self-hosted logic, $0).
 */
import { Router } from "../../lib/router";
import { ok } from "../../lib/response";
import { ApiError } from "../../lib/errors";
import { parseBody } from "../../lib/validate";
import { loginSchema, passwordSchema, registerSchema } from "@createsphere/validation";
import { dateOnlyInTimezone, hashPassword, isoPlusDays, nowIso, randomHex, sha256Hex, uuid, verifyPassword } from "../../lib/crypto";
import { batch, execute, queryOne } from "../../lib/db";
import { requireFlag } from "../../lib/flags";
import { enforceRateLimit } from "../../middleware/rate-limit";
import { clearSessionCookie, readCookie, SESSION_COOKIE, sessionCookie } from "../../middleware/auth";
import { requireUser } from "../../middleware/permissions";

const SESSION_DAYS = 30;

export const authRoutes = new Router();

authRoutes.post("/auth/register", async (ctx) => {
  // Operational switch, enforced centrally: closing registration must not require a deploy.
  await requireFlag(ctx.env, "registration_open", "Registration is currently closed. Please check back soon.");
  const input = await parseBody(ctx.req, registerSchema);
  const ip = ctx.req.headers.get("CF-Connecting-IP") ?? "unknown";
  await enforceRateLimit(ctx, "register", await sha256Hex(ip));

  const emailNormalized = input.email.trim().toLowerCase();
  const usernameNormalized = input.username.trim().toLowerCase();

  const existing = await queryOne<{ id: string; email_normalized: string; username_normalized: string }>(
    ctx.env,
    `SELECT id, email_normalized, username_normalized FROM users
      WHERE email_normalized = ? OR username_normalized = ? LIMIT 1`,
    [emailNormalized, usernameNormalized],
  );
  if (existing) {
    throw ApiError.conflict(
      existing.email_normalized === emailNormalized ? "An account with that email already exists" : "That username is taken",
    );
  }

  const { hash, salt, iterations } = await hashPassword(input.password);
  const userId = uuid();
  const sessionId = uuid();
  const sessionRaw = randomHex(32);
  const sessionHash = await sha256Hex(sessionRaw);
  const now = nowIso();
  const today = dateOnlyInTimezone(input.timezone);
  const displayName = input.displayName?.trim() || input.username;

  await batch(ctx.env, [
    {
      sql: `INSERT INTO users (id, email, email_normalized, username, username_normalized, password_hash, password_salt,
              password_iterations, has_password, primary_auth, locale, timezone, terms_accepted_at, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 'password', ?, ?, ?, ?, ?)`,
      params: [userId, input.email.trim(), emailNormalized, input.username, usernameNormalized, hash, salt, iterations,
        input.locale, input.timezone, now, now, now],
    },
    {
      sql: `INSERT INTO profiles (user_id, display_name, created_at, updated_at) VALUES (?, ?, ?, ?)`,
      params: [userId, displayName, now, now],
    },
    {
      sql: `INSERT INTO user_preferences (user_id, updated_at) VALUES (?, ?)`,
      params: [userId, now],
    },
    {
      sql: `INSERT INTO onboarding_state (user_id, current_step, updated_at) VALUES (?, 'interests', ?)`,
      params: [userId, now],
    },
    {
      sql: `INSERT INTO user_progress (user_id, updated_at) VALUES (?, ?)`,
      params: [userId, now],
    },
    {
      sql: `INSERT INTO coin_balances (user_id, balance, lifetime_earned, updated_at) VALUES (?, 0, 0, ?)`,
      params: [userId, now],
    },
    {
      sql: `INSERT INTO reputation_scores (user_id, score, trust_tier, updated_at) VALUES (?, 0, 'new', ?)`,
      params: [userId, now],
    },
    {
      sql: `INSERT INTO credit_balances (user_id, balance, reserved, updated_at) VALUES (?, 0, 0, ?)`,
      params: [userId, now],
    },
    {
      sql: `INSERT INTO activity_days (user_id, activity_date) VALUES (?, ?)`,
      params: [userId, today],
    },
    {
      sql: `INSERT INTO sessions (id, user_id, token_hash, user_agent, ip_hash, expires_at, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      params: [sessionId, userId, sessionHash, ctx.req.headers.get("User-Agent")?.slice(0, 300) ?? null,
        await sha256Hex(ip), isoPlusDays(SESSION_DAYS), now],
    },
    {
      sql: `INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, request_id, created_at)
            VALUES (?, ?, 'user.register', 'user', ?, ?, ?)`,
      params: [uuid(), userId, userId, ctx.requestId, now],
    },
  ]);

  return ok(ctx, {
    id: userId,
    username: input.username,
    email: input.email.trim(),
    displayName,
    onboardingRequired: true,
  }, { status: 201, headers: { "Set-Cookie": sessionCookie(sessionRaw, SESSION_DAYS * 86400) } });
}, false);

authRoutes.post("/auth/login", async (ctx) => {
  const input = await parseBody(ctx.req, loginSchema);
  const ip = ctx.req.headers.get("CF-Connecting-IP") ?? "unknown";
  await enforceRateLimit(ctx, "login", await sha256Hex(`${ip}:${input.email.toLowerCase()}`));

  const user = await queryOne<{
    id: string; username: string; password_hash: string; password_salt: string;
    password_iterations: number; account_status: string; timezone: string; has_password: number;
  }>(ctx.env,
    `SELECT id, username, password_hash, password_salt, password_iterations, account_status, timezone, has_password
       FROM users WHERE email_normalized = ?`,
    [input.email.trim().toLowerCase()]);

  // Uniform failure message — prevents account enumeration.
  const invalid = ApiError.unauthenticated("Email or password is incorrect");
  if (!user) throw invalid;
  if (user.account_status === "suspended") throw ApiError.forbidden("This account is suspended");

  // Passkey-only accounts have no password to check. Said plainly, because "incorrect"
  // would send the member into a reset loop that cannot help them.
  if (user.has_password !== 1) {
    throw ApiError.validation("This account signs in with a passkey. Use “Sign in with a passkey” instead.");
  }

  const valid = await verifyPassword(input.password, {
    hash: user.password_hash, salt: user.password_salt, iterations: user.password_iterations,
  });
  if (!valid) throw invalid;

  const sessionId = uuid();
  const raw = randomHex(32);
  const now = nowIso();
  await batch(ctx.env, [
    {
      sql: `INSERT INTO sessions (id, user_id, token_hash, user_agent, ip_hash, expires_at, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      params: [sessionId, user.id, await sha256Hex(raw), ctx.req.headers.get("User-Agent")?.slice(0, 300) ?? null,
        await sha256Hex(ip), isoPlusDays(SESSION_DAYS), now],
    },
    { sql: `UPDATE users SET last_login_at = ? WHERE id = ?`, params: [now, user.id] },
  ]);

  return ok(ctx, { id: user.id, username: user.username }, {
    headers: { "Set-Cookie": sessionCookie(raw, SESSION_DAYS * 86400) },
  });
}, false);

authRoutes.post("/auth/logout", async (ctx) => {
  const token = readCookie(ctx.req, SESSION_COOKIE);
  if (token) {
    await execute(ctx.env, `UPDATE sessions SET revoked_at = ? WHERE token_hash = ?`, [nowIso(), await sha256Hex(token)]);
  }
  return new Response(JSON.stringify({ data: { ok: true }, meta: { requestId: ctx.requestId } }), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": ctx.env.CORS_ORIGIN,
      "Access-Control-Allow-Credentials": "true",
      "Set-Cookie": clearSessionCookie(),
    },
  });
}, false);

authRoutes.get("/auth/me", async (ctx) => {
  const auth = requireUser(ctx);
  const row = await queryOne<Record<string, unknown>>(ctx.env,
    `SELECT u.id, u.username, u.email, u.role, u.account_status, u.locale, u.timezone, u.created_at,
            p.display_name, p.bio, p.avatar_key, p.visibility,
            COALESCE(up.total_xp, 0) AS total_xp, COALESCE(up.current_level, 1) AS current_level,
            COALESCE(up.current_streak, 0) AS current_streak,
            COALESCE(cb.balance, 0) AS coins,
            COALESCE(rc.balance, 0) AS credits,
            COALESCE(rs.score, 0) AS reputation,
            u.has_password, u.primary_auth,
            (SELECT COUNT(*) FROM webauthn_credentials wc WHERE wc.user_id = u.id) AS passkey_count,
            os.completed_at AS onboarding_completed_at
       FROM users u
       LEFT JOIN profiles p ON p.user_id = u.id
       LEFT JOIN user_progress up ON up.user_id = u.id
       LEFT JOIN coin_balances cb ON cb.user_id = u.id
       LEFT JOIN credit_balances rc ON rc.user_id = u.id
       LEFT JOIN reputation_scores rs ON rs.user_id = u.id
       LEFT JOIN onboarding_state os ON os.user_id = u.id
      WHERE u.id = ?`, [auth.id]);
  if (!row) throw ApiError.notFound("Account not found");
  return ok(ctx, row);
});

/**
 * Sets or changes a password. For passkey-first members this is the "add a backup way in"
 * action; for password members it is a normal change.
 *
 * Note: this is the only request that performs PBKDF2. It is deliberately rare, and on the
 * Workers Free CPU budget it is the one endpoint that may be slow — see docs/ZERO_COST_STACK.md.
 */
authRoutes.post("/auth/password", async (ctx) => {
  const auth = requireUser(ctx);
  const ip = ctx.req.headers.get("CF-Connecting-IP") ?? "unknown";
  await enforceRateLimit(ctx, "login", await sha256Hex(`set-password:${auth.id}:${ip}`));

  const body = (await ctx.req.json().catch(() => ({}))) as { password?: string; currentPassword?: string };
  const parsed = passwordSchema.safeParse(body.password);
  if (!parsed.success) {
    throw ApiError.validation(parsed.error.issues[0]?.message ?? "Password does not meet requirements");
  }

  const user = await queryOne<{
    password_hash: string; password_salt: string; password_iterations: number; has_password: number;
  }>(ctx.env, `SELECT password_hash, password_salt, password_iterations, has_password FROM users WHERE id = ?`, [auth.id]);
  if (!user) throw ApiError.notFound("Account not found");

  // Changing an existing password requires proving you know the current one.
  if (user.has_password === 1) {
    if (!body.currentPassword) throw ApiError.validation("Enter your current password");
    const okCurrent = await verifyPassword(body.currentPassword, {
      hash: user.password_hash, salt: user.password_salt, iterations: user.password_iterations,
    });
    if (!okCurrent) throw ApiError.unauthenticated("Your current password is incorrect");
  }

  const { hash, salt, iterations } = await hashPassword(parsed.data);
  const now = nowIso();
  await batch(ctx.env, [
    {
      sql: `UPDATE users SET password_hash = ?, password_salt = ?, password_iterations = ?, has_password = 1, updated_at = ?
             WHERE id = ?`,
      params: [hash, salt, iterations, now, auth.id],
    },
    {
      sql: `INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, request_id, created_at)
            VALUES (?, ?, 'auth.password.set', 'user', ?, ?, ?)`,
      params: [uuid(), auth.id, auth.id, ctx.requestId, now],
    },
  ]);

  const wasRecovering = ctx.session?.scope === "recovery";
  if (wasRecovering) {
    const { finishRecovery } = await import("./recovery.js");
    await finishRecovery(ctx, auth.id);
  }

  return ok(ctx, { updated: true, recoveryCompleted: wasRecovering });
});
