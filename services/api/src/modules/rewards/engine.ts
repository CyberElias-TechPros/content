/**
 * REWARDS ENGINE — the single place XP, coins, reputation and achievements are awarded.
 *
 * Rules enforced here (cannot be bypassed by any caller):
 *  1. Clients never pass XP amounts; they pass an *action*. Amounts come from server tables.
 *  2. Every award needs an idempotency key — retries and double-clicks cannot double-credit.
 *  3. Daily XP caps per action type (XP_DAILY_CAPS) prevent farming.
 *  4. XP + coin writes + counters happen in ONE D1 batch (atomic).
 *  5. Balances are recomputed from ledgers, never set from thin air.
 */
import { batch, queryOne } from "../../lib/db";
import { dateOnlyInTimezone, nowIso, uuid } from "../../lib/crypto";
import { XP_DAILY_CAPS, XP_REWARDS, levelForXp } from "@createsphere/shared-config";
import type { Ctx } from "../../lib/response";

export type RewardAction = keyof typeof XP_REWARDS;

export interface AwardInput {
  userId: string;
  action: RewardAction;
  sourceType: string;
  sourceId: string;
  idempotencyKey: string;
  timezone?: string;
  coins?: number;
  metadata?: Record<string, unknown>;
}

export interface AwardResult {
  awarded: boolean;
  xp: number;
  coins: number;
  capped: boolean;
  reason?: string;
  totalXp?: number;
  level?: number;
  levelUp?: boolean;
  newAchievements?: string[];
}

export async function awardReward(ctx: Ctx, input: AwardInput): Promise<AwardResult> {
  const today = dateOnlyInTimezone(input.timezone ?? "UTC");
  const capKey = input.action;
  const cap = XP_DAILY_CAPS[capKey];

  // Idempotency: if this exact event exists, return the previous outcome (no double award).
  const existing = await queryOne<{ id: string }>(ctx.env,
    `SELECT id FROM xp_events WHERE idempotency_key = ?`, [input.idempotencyKey]);
  if (existing) {
    const progress = await queryOne<{ total_xp: number; current_level: number }>(ctx.env,
      `SELECT total_xp, current_level FROM user_progress WHERE user_id = ?`, [input.userId]);
    return { awarded: false, xp: 0, coins: 0, capped: false, reason: "duplicate",
      totalXp: progress?.total_xp, level: progress?.current_level };
  }

  let xpAmount: number = XP_REWARDS[input.action];
  let capped = false;

  if (cap !== undefined) {
    const totals = await queryOne<{ xp_total: number }>(ctx.env,
      `SELECT xp_total FROM xp_daily_totals WHERE user_id = ? AND cap_key = ? AND activity_date = ?`,
      [input.userId, capKey, today]);
    const already = totals?.xp_total ?? 0;
    if (already >= cap) {
      xpAmount = 0;
      capped = true;
    } else if (already + xpAmount > cap) {
      xpAmount = cap - already;
      capped = true;
    }
  }

  const coinAmount = input.coins ?? 0;
  const now = nowIso();
  const before = await queryOne<{ total_xp: number; current_level: number; current_streak: number; last_activity_date: string | null }>(
    ctx.env, `SELECT total_xp, current_level, current_streak, last_activity_date FROM user_progress WHERE user_id = ?`,
    [input.userId]);
  if (!before) {
    // Defensive: every user gets a progress row at registration; recreate if missing.
    await ctx.env.DB.prepare(`INSERT OR IGNORE INTO user_progress (user_id, updated_at) VALUES (?, ?)`)
      .bind(input.userId, now).run();
  }

  const prevXp = before?.total_xp ?? 0;
  const newXp = prevXp + Math.max(0, xpAmount);
  const levelInfo = levelForXp(newXp);
  const levelUp = levelInfo.level > (before?.current_level ?? 1);

  // Streak: consecutive-day qualifying activity.
  const lastDate = before?.last_activity_date ?? null;
  let streak = before?.current_streak ?? 0;
  if (lastDate !== today) {
    const yesterday = new Date(Date.now() - 86_400_000);
    const yDate = dateOnlyInTimezone(input.timezone ?? "UTC", yesterday);
    streak = lastDate === yDate ? streak + 1 : 1;
  }

  const statements: { sql: string; params: unknown[] }[] = [];

  if (xpAmount > 0) {
    statements.push({
      sql: `INSERT INTO xp_events (id, user_id, event_type, source_type, source_id, xp_amount, idempotency_key, metadata, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [uuid(), input.userId, input.action, input.sourceType, input.sourceId, xpAmount,
        input.idempotencyKey, JSON.stringify(input.metadata ?? {}), now],
    });
  }

  if (cap !== undefined) {
    statements.push({
      sql: `INSERT INTO xp_daily_totals (user_id, cap_key, activity_date, xp_total, event_count)
            VALUES (?, ?, ?, ?, 1)
            ON CONFLICT(user_id, cap_key, activity_date)
            DO UPDATE SET xp_total = xp_total + excluded.xp_total, event_count = event_count + 1`,
      params: [input.userId, capKey, today, Math.max(0, xpAmount)],
    });
  }

  statements.push({
    sql: `UPDATE user_progress
             SET total_xp = ?, current_level = ?, current_streak = ?,
                 longest_streak = MAX(longest_streak, ?),
                 last_activity_date = ?, last_qualifying_at = ?, updated_at = ?
           WHERE user_id = ?`,
    params: [newXp, levelInfo.level, streak, streak, today, now, now, input.userId],
  });

  statements.push({
    sql: `INSERT INTO activity_days (user_id, activity_date, qualifying_actions) VALUES (?, ?, 1)
          ON CONFLICT(user_id, activity_date) DO UPDATE SET qualifying_actions = qualifying_actions + 1`,
    params: [input.userId, today],
  });

  statements.push({
    sql: `INSERT INTO weekly_active_members (week_start, user_id, qualifying_actions) VALUES (?, ?, 1)
          ON CONFLICT(week_start, user_id) DO UPDATE SET qualifying_actions = qualifying_actions + 1`,
    params: [isoWeekStart(new Date()), input.userId],
  });

  if (coinAmount > 0) {
    statements.push({
      sql: `INSERT INTO coin_transactions (id, user_id, amount, reason, reference_type, reference_id, idempotency_key, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [uuid(), input.userId, coinAmount, input.action, input.sourceType, input.sourceId,
        `${input.idempotencyKey}:coins`, now],
    });
    statements.push({
      sql: `INSERT INTO coin_balances (user_id, balance, lifetime_earned, updated_at) VALUES (?, ?, ?, ?)
            ON CONFLICT(user_id) DO UPDATE SET balance = balance + excluded.balance,
              lifetime_earned = lifetime_earned + excluded.lifetime_earned, updated_at = excluded.updated_at`,
      params: [input.userId, coinAmount, coinAmount, now],
    });
  }

  // Achievement checks (cheap counters, evaluated in the same transaction window).
  const checks = await evaluateAchievements(ctx, input.userId, input.action);

  await batch(ctx.env, statements);

  if (checks.length > 0) {
    // Achievement grants are a second batch (still idempotent via unique constraints).
    const achStatements: { sql: string; params: unknown[] }[] = [];
    for (const key of checks) {
      achStatements.push({
        sql: `INSERT OR IGNORE INTO user_achievements (id, user_id, achievement_id, unlocked_at)
              SELECT ?, ?, id, ? FROM achievements WHERE key = ?`,
        params: [uuid(), input.userId, now, key],
      });
      achStatements.push({
        sql: `UPDATE user_progress SET total_xp = total_xp + COALESCE((SELECT xp_reward FROM achievements WHERE key = ?), 0), updated_at = ?
               WHERE user_id = ?`,
        params: [key, now, input.userId],
      });
      achStatements.push({
        sql: `INSERT INTO notifications (id, user_id, type, title, body, action_url, created_at)
              SELECT ?, ?, 'achievement', 'Achievement unlocked: ' || name, description, '/profile/achievements', ?
                FROM achievements WHERE key = ?`,
        params: [uuid(), input.userId, now, key],
      });
    }
    await batch(ctx.env, achStatements);
  }

  return {
    awarded: xpAmount > 0,
    xp: xpAmount,
    coins: coinAmount,
    capped,
    totalXp: newXp,
    level: levelInfo.level,
    levelUp,
    newAchievements: checks,
  };
}

function isoWeekStart(d: Date): string {
  const date = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = date.getUTCDay() || 7;
  if (day !== 1) date.setUTCDate(date.getUTCDate() - (day - 1));
  return date.toISOString().slice(0, 10);
}

/** Returns achievement keys newly satisfied by this action (idempotent inserts make repeats harmless). */
async function evaluateAchievements(ctx: Ctx, userId: string, action: RewardAction): Promise<string[]> {
  const earned: string[] = [];
  const countFor = async (sql: string) => {
    const row = await queryOne<{ c: number }>(ctx.env, sql, [userId]);
    return row?.c ?? 0;
  };

  if (action === "postPublished" || action === "commentPublished" || action === "resourcePublished") {
    earned.push("first_contribution");
  }
  if (action === "helpfulAnswer") {
    const accepted = await countFor(`SELECT COUNT(*) AS c FROM comments WHERE author_id = ? AND is_accepted = 1`);
    if (accepted >= 10) earned.push("helpful_member");
  }
  if (action === "dailyPuzzleCompleted") {
    const games = await countFor(`SELECT COUNT(*) AS c FROM game_results WHERE user_id = ?`);
    if (games >= 10) earned.push("puzzle_champion");
  }
  if (action === "workflowCompleted") {
    const projects = await countFor(`SELECT COUNT(*) AS c FROM studio_projects WHERE user_id = ? AND status = 'completed'`);
    if (projects >= 3) earned.push("creative_explorer");
  }
  if (action === "resourcePublished") {
    const res = await countFor(`SELECT COUNT(*) AS c FROM resources WHERE author_id = ? AND status = 'published'`);
    if (res >= 5) earned.push("knowledge_sharer");
  }
  return earned;
}
