import { Router } from "../../lib/router";
import { ok } from "../../lib/response";
import { ApiError } from "../../lib/errors";
import { parseBody } from "../../lib/validate";
import { onboardingSchema, updateProfileSchema } from "@createsphere/validation";
import { requireUser } from "../../middleware/permissions";
import { batch, execute, queryAll, queryOne } from "../../lib/db";
import { nowIso, uuid } from "../../lib/crypto";
import { levelForXp } from "@createsphere/shared-config";

export const userRoutes = new Router();

userRoutes.patch("/users/me", async (ctx) => {
  const auth = requireUser(ctx);
  const input = await parseBody(ctx.req, updateProfileSchema);
  const now = nowIso();
  const statements: { sql: string; params: unknown[] }[] = [];

  if (input.displayName !== undefined || input.bio !== undefined || input.visibility !== undefined || input.countryCode !== undefined) {
    statements.push({
      sql: `UPDATE profiles SET
              display_name = COALESCE(?, display_name),
              bio = CASE WHEN ? THEN ? ELSE bio END,
              visibility = COALESCE(?, visibility),
              country_code = CASE WHEN ? THEN ? ELSE country_code END,
              updated_at = ?
            WHERE user_id = ?`,
      params: [
        input.displayName ?? null,
        input.bio !== undefined ? 1 : 0, input.bio ?? null,
        input.visibility ?? null,
        input.countryCode !== undefined ? 1 : 0, input.countryCode ?? null,
        now, auth.id,
      ],
    });
  }
  if (input.timezone !== undefined) statements.push({ sql: `UPDATE users SET timezone = ?, updated_at = ? WHERE id = ?`, params: [input.timezone, now, auth.id] });
  if (input.locale !== undefined) statements.push({ sql: `UPDATE users SET locale = ?, updated_at = ? WHERE id = ?`, params: [input.locale, now, auth.id] });

  if (statements.length === 0) return ok(ctx, { updated: false });
  await batch(ctx.env, statements);
  return ok(ctx, { updated: true });
});

userRoutes.post("/users/me/onboarding", async (ctx) => {
  const auth = requireUser(ctx);
  const input = await parseBody(ctx.req, onboardingSchema);
  const now = nowIso();
  const statements: { sql: string; params: unknown[] }[] = [];

  for (const slug of input.interests) {
    statements.push({
      sql: `INSERT OR IGNORE INTO user_interests (user_id, category_id, created_at)
            SELECT ?, id, ? FROM categories WHERE slug = ?`,
      params: [auth.id, now, slug],
    });
  }
  for (const communitySlug of input.joinCommunitySlugs) {
    statements.push({
      sql: `INSERT OR IGNORE INTO community_members (community_id, user_id, role, status, joined_at, updated_at)
            SELECT id, ?, 'member', CASE WHEN join_policy = 'open' THEN 'active' ELSE 'pending' END, ?, ?
              FROM communities WHERE slug = ? AND status = 'approved' AND deleted_at IS NULL`,
      params: [auth.id, now, now, communitySlug],
    });
  }
  statements.push({
    sql: `UPDATE onboarding_state SET current_step = 'complete', completed_at = ?, updated_at = ? WHERE user_id = ?`,
    params: [now, now, auth.id],
  });
  statements.push({
    sql: `UPDATE communities SET member_count = member_count + 1 WHERE id IN (
            SELECT community_id FROM community_members WHERE user_id = ? AND status = 'active'
              AND joined_at = ?)`,
    params: [auth.id, now],
  });

  await batch(ctx.env, statements);

  // Onboarding completion is itself a rewarded action (server-side amount).
  const { awardReward } = await import("../rewards/engine.js");
  const reward = await awardReward(ctx, {
    userId: auth.id, action: "onboardingCompleted", sourceType: "onboarding", sourceId: auth.id,
    idempotencyKey: `onboarding:${auth.id}`,
  });

  return ok(ctx, { completed: true, reward });
});

userRoutes.get("/users/:username", async (ctx) => {
  const row = await queryOne<Record<string, unknown>>(ctx.env,
    `SELECT u.id, u.username, u.created_at, p.display_name, p.bio, p.avatar_key, p.cover_key,
            p.visibility, p.country_code, COALESCE(up.total_xp,0) AS total_xp,
            COALESCE(up.current_level,1) AS current_level, COALESCE(up.current_streak,0) AS current_streak,
            COALESCE(rs.score,0) AS reputation, COALESCE(rs.trust_tier,'new') AS trust_tier
       FROM users u
       LEFT JOIN profiles p ON p.user_id = u.id
       LEFT JOIN user_progress up ON up.user_id = u.id
       LEFT JOIN reputation_scores rs ON rs.user_id = u.id
      WHERE u.username_normalized = ? AND u.account_status = 'active' AND u.deleted_at IS NULL`,
    [ctx.params.username.toLowerCase()]);
  if (!row) throw ApiError.notFound("Member not found");

  const totalXp = Number(row.total_xp ?? 0);
  const level = levelForXp(totalXp);
  const achievements = await queryAll(ctx.env,
    `SELECT a.key, a.name, a.description, ua.unlocked_at FROM user_achievements ua
       JOIN achievements a ON a.id = ua.achievement_id WHERE ua.user_id = ?
      ORDER BY ua.unlocked_at DESC LIMIT 20`, [row.id]);

  return ok(ctx, { ...row, level, achievements });
});

userRoutes.post("/users/:username/follow", async (ctx) => {
  const auth = requireUser(ctx);
  const target = await queryOne<{ id: string }>(ctx.env,
    `SELECT id FROM users WHERE username_normalized = ?`, [ctx.params.username.toLowerCase()]);
  if (!target) throw ApiError.notFound("Member not found");
  if (target.id === auth.id) throw ApiError.validation("You cannot follow yourself");
  await execute(ctx.env,
    `INSERT OR IGNORE INTO follows (follower_id, following_id) VALUES (?, ?)`, [auth.id, target.id]);
  return ok(ctx, { following: true });
});

userRoutes.delete("/users/:username/follow", async (ctx) => {
  const auth = requireUser(ctx);
  const target = await queryOne<{ id: string }>(ctx.env,
    `SELECT id FROM users WHERE username_normalized = ?`, [ctx.params.username.toLowerCase()]);
  if (!target) throw ApiError.notFound("Member not found");
  await execute(ctx.env, `DELETE FROM follows WHERE follower_id = ? AND following_id = ?`, [auth.id, target.id]);
  return ok(ctx, { following: false });
});

userRoutes.get("/users/:username/communities", async (ctx) => {
  const rows = await queryAll(ctx.env,
    `SELECT c.id, c.name, c.slug, c.description, c.visibility, c.member_count, cm.role
       FROM community_members cm
       JOIN communities c ON c.id = cm.community_id
       JOIN users u ON u.id = cm.user_id
      WHERE u.username_normalized = ? AND cm.status = 'active' AND c.status = 'approved'
      ORDER BY cm.joined_at DESC LIMIT 50`, [ctx.params.username.toLowerCase()]);
  return ok(ctx, rows);
});
