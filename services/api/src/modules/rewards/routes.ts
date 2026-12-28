import { Router } from "../../lib/router";
import { ok } from "../../lib/response";
import { requireUser } from "../../middleware/permissions";
import { queryAll, queryOne, decodeCursor, encodeCursor } from "../../lib/db";
import { LEVELS, levelForXp } from "@createsphere/shared-config";

export const rewardsRoutes = new Router();

rewardsRoutes.get("/rewards/me", async (ctx) => {
  const user = requireUser(ctx);
  const progress = await queryOne<{
    total_xp: number; current_level: number; current_streak: number; longest_streak: number;
    last_activity_date: string | null;
  }>(ctx.env, `SELECT total_xp, current_level, current_streak, longest_streak, last_activity_date
                 FROM user_progress WHERE user_id = ?`, [user.id]);

  const totalXp = progress?.total_xp ?? 0;
  const info = levelForXp(totalXp);
  const current = LEVELS.find((l) => l.level === info.level)!;
  const next = LEVELS.find((l) => l.level === info.level + 1) ?? null;

  const achievements = await queryAll<Record<string, unknown>>(ctx.env,
    `SELECT a.key, a.name, a.description, a.xp_reward, ua.unlocked_at
       FROM achievements a
       LEFT JOIN user_achievements ua ON ua.achievement_id = a.id AND ua.user_id = ?
      ORDER BY a.category, a.name`, [user.id]);

  const balances = await queryOne<{ coins: number; credits: number; reputation: number; trust_tier: string }>(ctx.env,
    `SELECT COALESCE(cb.balance,0) AS coins, COALESCE(cr.balance,0) AS credits,
            COALESCE(rs.score,0) AS reputation, COALESCE(rs.trust_tier,'new') AS trust_tier
       FROM users u
       LEFT JOIN coin_balances cb ON cb.user_id = u.id
       LEFT JOIN credit_balances cr ON cr.user_id = u.id
       LEFT JOIN reputation_scores rs ON rs.user_id = u.id
      WHERE u.id = ?`, [user.id]);

  return ok(ctx, {
    xp: { total: totalXp, level: info.level, levelName: info.name,
      currentLevelXp: current.xpRequired, nextLevelXp: next?.xpRequired ?? null },
    streak: { current: progress?.current_streak ?? 0, longest: progress?.longest_streak ?? 0,
      lastActivityDate: progress?.last_activity_date ?? null },
    // Four separate systems, surfaced separately on purpose.
    balances: {
      coins: balances?.coins ?? 0,
      credits: balances?.credits ?? 0,
      reputation: balances?.reputation ?? 0,
      trustTier: balances?.trust_tier ?? "new",
    },
    achievements,
    levels: LEVELS,
  });
});

rewardsRoutes.get("/rewards/me/history", async (ctx) => {
  const user = requireUser(ctx);
  const cursor = decodeCursor(ctx.url.searchParams.get("cursor") ?? undefined);
  const limit = Math.min(Number(ctx.url.searchParams.get("limit") ?? 20) || 20, 50);

  const rows = await queryAll<{ id: string; event_type: string; xp_amount: number; created_at: string; source_type: string }>(
    ctx.env,
    `SELECT id, event_type, xp_amount, created_at, source_type FROM xp_events
      WHERE user_id = ? ${cursor ? "AND (created_at < ? OR (created_at = ? AND id < ?))" : ""}
      ORDER BY created_at DESC, id DESC LIMIT ?`,
    cursor ? [user.id, cursor.createdAt, cursor.createdAt, cursor.id, limit + 1] : [user.id, limit + 1],
  );
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  return ok(ctx, page, {
    hasMore,
    nextCursor: hasMore && last ? encodeCursor(last.created_at, last.id) : undefined,
  });
});

rewardsRoutes.get("/missions", async (ctx) => {
  const user = requireUser(ctx);
  const rows = await queryAll<Record<string, unknown>>(ctx.env,
    `SELECT m.id, m.key, m.title, m.description, m.mission_type, m.action_type, m.target_count,
            m.reward_xp, m.reward_coins, m.starts_at, m.ends_at,
            COALESCE(mp.progress_count, 0) AS progress_count, mp.completed_at, mp.claimed_at
       FROM missions m
       LEFT JOIN mission_progress mp ON mp.mission_id = m.id AND mp.user_id = ?
      WHERE m.status = 'active' AND m.ends_at > strftime('%Y-%m-%dT%H:%M:%fZ','now')
      ORDER BY m.mission_type, m.reward_xp DESC`, [user.id]);
  return ok(ctx, rows);
});
