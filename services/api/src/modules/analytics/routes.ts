import { Router } from "../../lib/router";
import { ok } from "../../lib/response";
import { nowIso, uuid, dateOnlyInTimezone } from "../../lib/crypto";
import { queryAll, queryOne } from "../../lib/db";
import { requireAdmin, requireModerator } from "../../middleware/permissions";

export const analyticsRoutes = new Router();

/** Client-side product events. Fire-and-forget, no PII, no third-party tracker. */
analyticsRoutes.post("/analytics/events", async (ctx) => {
  if (!ctx.user) return ok(ctx, { accepted: false });
  const body = (await ctx.req.json().catch(() => ({}))) as { eventName?: string; properties?: Record<string, unknown> };
  if (!body.eventName) return ok(ctx, { accepted: false });
  await ctx.env.DB.prepare(
    `INSERT INTO analytics_events (id, user_id, event_name, properties, occurred_at) VALUES (?, ?, ?, ?, ?)`,
  ).bind(uuid(), ctx.user.id, body.eventName.slice(0, 80), JSON.stringify(body.properties ?? {}).slice(0, 4000), nowIso()).run();
  return ok(ctx, { accepted: true });
});

/** North Star + funnel. Admin/mod only; aggregate counts only (no member-level data). */
analyticsRoutes.get("/admin/analytics/overview", async (ctx) => {
  requireAdmin(ctx);
  const weekStart = (() => {
    const d = new Date();
    const day = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() - (day - 1));
    return d.toISOString().slice(0, 10);
  })();

  const [members, newThisWeek, wmam, posts, comments, lessons, projects, games, resources, reports] = await Promise.all([
    queryOne<{ c: number }>(ctx.env, `SELECT COUNT(*) AS c FROM users WHERE deleted_at IS NULL`),
    queryOne<{ c: number }>(ctx.env, `SELECT COUNT(*) AS c FROM users WHERE created_at >= ?`, [weekStart]),
    queryOne<{ c: number }>(ctx.env, `SELECT COUNT(*) AS c FROM weekly_active_members WHERE week_start = ?`, [weekStart]),
    queryOne<{ c: number }>(ctx.env, `SELECT COUNT(*) AS c FROM posts WHERE status = 'published'`),
    queryOne<{ c: number }>(ctx.env, `SELECT COUNT(*) AS c FROM comments WHERE status = 'published'`),
    queryOne<{ c: number }>(ctx.env, `SELECT COUNT(*) AS c FROM lesson_progress WHERE status = 'completed'`),
    queryOne<{ c: number }>(ctx.env, `SELECT COUNT(*) AS c FROM studio_projects WHERE status IN ('completed','shared')`),
    queryOne<{ c: number }>(ctx.env, `SELECT COUNT(*) AS c FROM game_results`),
    queryOne<{ c: number }>(ctx.env, `SELECT COUNT(*) AS c FROM resources WHERE status = 'published'`),
    queryOne<{ c: number }>(ctx.env, `SELECT COUNT(*) AS c FROM reports WHERE status = 'open'`),
  ]);

  const funnel = await queryAll<{ stage: string; count: number }>(ctx.env,
    `SELECT 'signed_up' AS stage, COUNT(*) AS count FROM users WHERE deleted_at IS NULL
     UNION ALL SELECT 'onboarded', COUNT(*) FROM onboarding_state WHERE completed_at IS NOT NULL
     UNION ALL SELECT 'joined_community', COUNT(DISTINCT user_id) FROM community_members WHERE status = 'active'
     UNION ALL SELECT 'contributed', COUNT(DISTINCT author_id) FROM posts
     UNION ALL SELECT 'learned', COUNT(DISTINCT user_id) FROM lesson_progress WHERE status = 'completed'`);

  return ok(ctx, {
    northStar: { label: "Weekly Meaningfully Active Members", value: wmam?.c ?? 0, weekStart },
    members: members?.c ?? 0,
    newThisWeek: newThisWeek?.c ?? 0,
    content: { posts: posts?.c ?? 0, comments: comments?.c ?? 0, resources: resources?.c ?? 0 },
    learning: { lessonsCompleted: lessons?.c ?? 0 },
    studio: { projectsCompleted: projects?.c ?? 0 },
    games: { results: games?.c ?? 0 },
    moderation: { openReports: reports?.c ?? 0 },
    funnel,
  });
});

analyticsRoutes.get("/admin/analytics/retention", async (ctx) => {
  requireModerator(ctx);
  const rows = await queryAll(ctx.env,
    `SELECT week_start, COUNT(*) AS active_members FROM weekly_active_members
      GROUP BY week_start ORDER BY week_start DESC LIMIT 12`);
  return ok(ctx, rows);
});
