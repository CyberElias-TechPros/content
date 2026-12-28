/**
 * Games API. Server issues the seed + session, verifies plausibility, awards XP once.
 * The puzzle itself is solved entirely in the browser (zero server cost per move).
 */
import { Router } from "../../lib/router";
import { ok } from "../../lib/response";
import { ApiError } from "../../lib/errors";
import { parseBody } from "../../lib/validate";
import { submitGameResultSchema } from "@createsphere/validation";
import { requireUser } from "../../middleware/permissions";
import { batch, parseJson, queryAll, queryOne } from "../../lib/db";
import { dateOnlyInTimezone, isoPlusHours, nowIso, uuid } from "../../lib/crypto";
import { awardReward } from "../rewards/engine";
import { enforceRateLimit } from "../../middleware/rate-limit";

export const gameRoutes = new Router();

gameRoutes.get("/games", async (ctx) => {
  const rows = await queryAll<Record<string, unknown> & { config: string }>(ctx.env,
    `SELECT id, slug, name, description, game_type, xp_reward, daily_limit, config
       FROM games WHERE status IN ('active','beta') ORDER BY name`);
  return ok(ctx, rows.map((r) => ({ ...r, config: parseJson<Record<string, unknown>>(r.config, {}) })));
}, false);

gameRoutes.get("/games/:slug/leaderboard", async (ctx) => {
  const game = await queryOne<{ id: string }>(ctx.env, `SELECT id FROM games WHERE slug = ?`, [ctx.params.slug]);
  if (!game) throw ApiError.notFound("Game not found");
  const period = ctx.url.searchParams.get("period") ?? "week";
  const since = new Date(Date.now() - (period === "day" ? 86400000 : period === "month" ? 30 * 86400000 : 7 * 86400000)).toISOString();

  const rows = await queryAll(ctx.env,
    `SELECT u.username, p.display_name, p.avatar_key, MAX(gr.score) AS best_score,
            MIN(gr.duration_seconds) AS best_time, COUNT(*) AS plays
       FROM game_results gr
       JOIN users u ON u.id = gr.user_id
       LEFT JOIN profiles p ON p.user_id = gr.user_id
      WHERE gr.game_id = ? AND gr.created_at >= ? AND gr.verification_status = 'accepted'
      GROUP BY gr.user_id
      ORDER BY best_score DESC, best_time ASC LIMIT 25`, [game.id, since]);
  return ok(ctx, rows, { hasMore: false });
}, false);

/** Starts a session. One open session per user per game per day; seed is server-chosen. */
gameRoutes.post("/games/:id/sessions", async (ctx) => {
  const user = requireUser(ctx);
  const game = await queryOne<{ id: string; daily_limit: number; xp_reward: number; config: string }>(ctx.env,
    `SELECT id, daily_limit, xp_reward, config FROM games WHERE id = ? AND status IN ('active','beta')`, [ctx.params.id]);
  if (!game) throw ApiError.notFound("Game not found");

  const tz = await queryOne<{ timezone: string }>(ctx.env, `SELECT timezone FROM users WHERE id = ?`, [user.id]);
  const today = dateOnlyInTimezone(tz?.timezone ?? "UTC");

  const open = await queryOne<{ id: string; seed: string; difficulty: string; expires_at: string }>(ctx.env,
    `SELECT id, seed, difficulty, expires_at FROM game_sessions
      WHERE game_id = ? AND user_id = ? AND status = 'started' AND puzzle_date = ? AND expires_at > ?
      ORDER BY started_at DESC LIMIT 1`, [game.id, user.id, today, nowIso()]);
  if (open) return ok(ctx, { sessionId: open.id, seed: open.seed, difficulty: open.difficulty, resumed: true });

  const playsToday = await queryOne<{ c: number }>(ctx.env,
    `SELECT COUNT(*) AS c FROM game_results WHERE game_id = ? AND user_id = ?
      AND substr(created_at, 1, 10) = ?`, [game.id, user.id, today]);
  if ((playsToday?.c ?? 0) >= game.daily_limit) {
    throw ApiError.quota(`You have reached today's limit of ${game.daily_limit} games. Come back tomorrow!`);
  }

  const sessionId = uuid();
  const seed = `${today}:${game.id}:${user.id}`;
  const now = nowIso();
  await ctx.env.DB.prepare(
    `INSERT INTO game_sessions (id, game_id, user_id, seed, puzzle_date, started_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).bind(sessionId, game.id, user.id, seed, today, now, isoPlusHours(2)).run();

  const config = parseJson<{ categories?: string[]; sizes?: number[] }>(game.config, {});
  return ok(ctx, {
    sessionId, seed, resumed: false,
    categories: config.categories ?? ["animals"], sizes: config.sizes ?? [10],
    expiresAt: isoPlusHours(2),
  }, { status: 201 });
});

/** Result submission. Server sanity-checks, caps XP at the game's reward, awards once. */
gameRoutes.post("/games/sessions/results", async (ctx) => {
  const user = requireUser(ctx);
  await enforceRateLimit(ctx, "game", user.id);
  const input = await parseBody(ctx.req, submitGameResultSchema);

  const session = await queryOne<{ id: string; game_id: string; user_id: string; status: string; started_at: string; expires_at: string }>(
    ctx.env, `SELECT id, game_id, user_id, status, started_at, expires_at FROM game_sessions WHERE id = ?`, [input.sessionId]);
  if (!session) throw ApiError.notFound("Game session not found");
  if (session.user_id !== user.id) throw ApiError.forbidden("This session belongs to another member");
  if (session.status !== "started") throw ApiError.conflict("This session has already been submitted");
  if (new Date(session.expires_at).getTime() < Date.now()) throw ApiError.validation("This session expired. Start a new game.");

  const elapsed = Math.max(1, Math.round((Date.now() - new Date(session.started_at).getTime()) / 1000));
  const wordsFound = Number((input.result as { wordsFound?: number } | undefined)?.wordsFound ?? 0);
  const wordsTotal = Number((input.result as { wordsTotal?: number } | undefined)?.wordsTotal ?? 1);

  // Implausibility checks: cannot find more words than exist, cannot finish 12 words in 3 seconds.
  const implausible = wordsFound > wordsTotal || (wordsFound >= 6 && elapsed < 5);
  const verification = implausible ? "flagged" : "accepted";

  const resultId = uuid();
  const now = nowIso();
  await batch(ctx.env, [
    {
      sql: `INSERT INTO game_results (id, session_id, game_id, user_id, score, duration_seconds, words_found, words_total,
              idempotency_key, verification_status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [resultId, session.id, session.game_id, user.id, input.score, elapsed, wordsFound, wordsTotal,
        input.idempotencyKey, verification, now],
    },
    { sql: `UPDATE game_sessions SET status = 'submitted', submitted_at = ? WHERE id = ?`, params: [now, session.id] },
    {
      sql: `INSERT INTO mission_progress (id, mission_id, user_id, progress_count, updated_at)
            SELECT ?, m.id, ?, 1, ? FROM missions m
             WHERE m.status = 'active' AND m.action_type = 'play_game' AND m.ends_at > ?
            ON CONFLICT(mission_id, user_id) DO UPDATE SET progress_count = progress_count + 1, updated_at = excluded.updated_at`,
      params: [uuid(), user.id, now, now],
    },
  ]);

  let reward = null;
  if (verification === "accepted") {
    const tz = await queryOne<{ timezone: string }>(ctx.env, `SELECT timezone FROM users WHERE id = ?`, [user.id]);
    reward = await awardReward(ctx, {
      userId: user.id, action: "dailyPuzzleCompleted", sourceType: "game_result", sourceId: resultId,
      idempotencyKey: `game:${session.id}`, timezone: tz?.timezone ?? "UTC",
    });
  }

  return ok(ctx, { resultId, score: input.score, durationSeconds: elapsed, verification, reward }, { status: 201 });
});

gameRoutes.get("/games/my-results", async (ctx) => {
  const user = requireUser(ctx);
  const rows = await queryAll(ctx.env,
    `SELECT gr.id, gr.score, gr.duration_seconds, gr.words_found, gr.words_total, gr.created_at, g.name
       FROM game_results gr JOIN games g ON g.id = gr.game_id
      WHERE gr.user_id = ? ORDER BY gr.created_at DESC LIMIT 50`, [user.id]);
  return ok(ctx, rows);
});
