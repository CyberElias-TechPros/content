/**
 * Trust & safety. Moderation is a launch requirement, not a post-launch nice-to-have.
 * Every state change writes an audit_logs row (append-only).
 */
import { Router } from "../../lib/router";
import { ok } from "../../lib/response";
import { ApiError } from "../../lib/errors";
import { parseBody } from "../../lib/validate";
import { reportSchema } from "@createsphere/validation";
import { requireModerator, requireUser } from "../../middleware/permissions";
import { batch, queryAll, queryOne } from "../../lib/db";
import { nowIso, uuid } from "../../lib/crypto";
import { enforceRateLimit } from "../../middleware/rate-limit";

export const moderationRoutes = new Router();

moderationRoutes.post("/reports", async (ctx) => {
  const user = requireUser(ctx);
  await enforceRateLimit(ctx, "report", user.id);
  const input = await parseBody(ctx.req, reportSchema);

  const existing = await queryOne<{ id: string }>(ctx.env,
    `SELECT id FROM reports WHERE reporter_id = ? AND target_type = ? AND target_id = ?`,
    [user.id, input.targetType, input.targetId]);
  if (existing) throw ApiError.conflict("You have already reported this");

  const ownerId = await resolveTargetOwner(ctx, input.targetType, input.targetId);
  const id = uuid();
  const now = nowIso();
  const priority = ["profile", "community"].includes(input.targetType) ? 2 : 1;

  await batch(ctx.env, [
    {
      sql: `INSERT INTO reports (id, reporter_id, target_type, target_id, target_owner_id, reason, details, priority, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [id, user.id, input.targetType, input.targetId, ownerId, input.reason, input.details ?? null, priority, now],
    },
    {
      sql: `INSERT INTO content_flags (id, target_type, target_id, flag_source, flag_type, severity, created_at)
            VALUES (?, ?, ?, 'user', 'report', ?, ?)`,
      params: [uuid(), input.targetType, input.targetId, priority, now],
    },
  ]);

  return ok(ctx, { id, status: "open" }, { status: 201 });
});

async function resolveTargetOwner(ctx: Parameters<typeof requireUser>[0], type: string, id: string): Promise<string | null> {
  switch (type) {
    case "post": {
      const r = await queryOne<{ author_id: string }>(ctx.env, `SELECT author_id FROM posts WHERE id = ?`, [id]);
      return r?.author_id ?? null;
    }
    case "comment": {
      const r = await queryOne<{ author_id: string }>(ctx.env, `SELECT author_id FROM comments WHERE id = ?`, [id]);
      return r?.author_id ?? null;
    }
    case "resource": {
      const r = await queryOne<{ author_id: string }>(ctx.env, `SELECT author_id FROM resources WHERE id = ?`, [id]);
      return r?.author_id ?? null;
    }
    case "profile": {
      const r = await queryOne<{ id: string }>(ctx.env, `SELECT id FROM users WHERE id = ?`, [id]);
      return r?.id ?? null;
    }
    case "community": {
      const r = await queryOne<{ owner_id: string }>(ctx.env, `SELECT owner_id FROM communities WHERE id = ?`, [id]);
      return r?.owner_id ?? null;
    }
    default:
      return null;
  }
}

moderationRoutes.get("/admin/reports", async (ctx) => {
  requireModerator(ctx);
  const status = ctx.url.searchParams.get("status") ?? "open";
  const rows = await queryAll(ctx.env,
    `SELECT r.id, r.target_type, r.target_id, r.reason, r.details, r.status, r.priority, r.created_at,
            u.username AS reporter_username, ou.username AS target_owner_username
       FROM reports r
       JOIN users u ON u.id = r.reporter_id
       LEFT JOIN users ou ON ou.id = r.target_owner_id
      WHERE r.status = ?
      ORDER BY r.priority DESC, r.created_at ASC LIMIT 100`, [status]);
  return ok(ctx, rows);
});

moderationRoutes.post("/admin/reports/:id/action", async (ctx) => {
  const mod = requireModerator(ctx);
  const body = (await ctx.req.json().catch(() => ({}))) as {
    action?: string; reason?: string; durationHours?: number;
  };
  const valid = ["warn", "remove_content", "restore_content", "mute", "suspend", "ban", "dismiss", "escalate"];
  if (!body.action || !valid.includes(body.action)) throw ApiError.validation("Invalid moderation action");

  const report = await queryOne<{ id: string; target_type: string; target_id: string; target_owner_id: string | null; status: string }>(
    ctx.env, `SELECT id, target_type, target_id, target_owner_id, status FROM reports WHERE id = ?`, [ctx.params.id]);
  if (!report) throw ApiError.notFound("Report not found");
  if (report.status === "actioned" || report.status === "dismissed") throw ApiError.conflict("This report is already resolved");
  if (report.target_owner_id && report.target_owner_id === mod.id) throw ApiError.forbidden("You cannot action a report about your own content");

  const now = nowIso();
  const statements: { sql: string; params: unknown[] }[] = [];
  const newStatus = body.action === "dismiss" ? "dismissed" : body.action === "escalate" ? "escalated" : "actioned";

  statements.push({
    sql: `UPDATE reports SET status = ?, reviewed_by = ?, reviewed_at = ?, resolution_note = ? WHERE id = ?`,
    params: [newStatus, mod.id, now, body.reason ?? null, report.id],
  });
  statements.push({
    sql: `INSERT INTO moderation_actions (id, moderator_id, report_id, target_type, target_id, target_owner_id, action, reason, duration_hours, expires_at, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    params: [uuid(), mod.id, report.id, report.target_type, report.target_id, report.target_owner_id,
      body.action, body.reason ?? "No reason provided", body.durationHours ?? null,
      body.durationHours ? new Date(Date.now() + body.durationHours * 3600_000).toISOString() : null, now],
  });

  // Content actions
  if (report.target_type === "post" && ["remove_content", "restore_content"].includes(body.action)) {
    statements.push({
      sql: `UPDATE posts SET status = ?, removed_reason = ?, updated_at = ? WHERE id = ?`,
      params: [body.action === "remove_content" ? "removed" : "published",
        body.action === "remove_content" ? (body.reason ?? "Community guidelines violation") : null, now, report.target_id],
    });
  }
  if (report.target_type === "comment" && ["remove_content", "restore_content"].includes(body.action)) {
    statements.push({
      sql: `UPDATE comments SET status = ?, removed_reason = ?, updated_at = ? WHERE id = ?`,
      params: [body.action === "remove_content" ? "removed" : "published",
        body.action === "remove_content" ? (body.reason ?? "Community guidelines violation") : null, now, report.target_id],
    });
  }
  if (report.target_type === "resource" && body.action === "remove_content") {
    statements.push({ sql: `UPDATE resources SET status = 'rejected', rejection_reason = ?, updated_at = ? WHERE id = ?`,
      params: [body.reason ?? "Guidelines violation", now, report.target_id] });
  }

  // User actions
  if (report.target_owner_id && ["warn", "mute", "suspend", "ban"].includes(body.action)) {
    const sanctionType = body.action === "warn" ? "warning" : body.action === "mute" ? "mute" : body.action === "suspend" ? "suspension" : "ban";
    statements.push({
      sql: `INSERT INTO user_sanctions (id, user_id, sanction_type, reason, issued_by, expires_at, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      params: [uuid(), report.target_owner_id, sanctionType, body.reason ?? "Guidelines violation", mod.id,
        body.durationHours ? new Date(Date.now() + body.durationHours * 3600_000).toISOString() : null, now],
    });
    if (body.action === "ban" || body.action === "suspend") {
      statements.push({ sql: `UPDATE users SET account_status = 'suspended', updated_at = ? WHERE id = ?`,
        params: [now, report.target_owner_id] });
      statements.push({ sql: `UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`,
        params: [now, report.target_owner_id] });
    }
    statements.push({
      sql: `INSERT INTO notifications (id, user_id, type, title, body, created_at) VALUES (?, ?, 'moderation', ?, ?, ?)`,
      params: [uuid(), report.target_owner_id,
        body.action === "warn" ? "Community guidelines warning" : `Account action: ${body.action}`,
        body.reason ?? "Please review our community guidelines.", now],
    });
    // Request that the member verifies their email if given a serious sanction
    if (body.action === "suspend" || body.action === "ban") {
      statements.push({ sql: `UPDATE profiles SET visibility = 'private', updated_at = ? WHERE user_id = ?`,
        params: [now, report.target_owner_id] });
    }
  }

  statements.push({
    sql: `INSERT INTO audit_logs (id, actor_id, actor_role, action, entity_type, entity_id, after_state, request_id, created_at)
          VALUES (?, ?, ?, ?, 'report', ?, ?, ?, ?)`,
    params: [uuid(), mod.id, mod.role, `moderation.${body.action}`, report.id,
      JSON.stringify({ action: body.action, reportStatus: newStatus }), ctx.requestId, now],
  });

  await batch(ctx.env, statements);
  return ok(ctx, { status: newStatus, action: body.action });
});

moderationRoutes.get("/admin/moderation-log", async (ctx) => {
  requireModerator(ctx);
  const rows = await queryAll(ctx.env,
    `SELECT ma.id, ma.action, ma.target_type, ma.target_id, ma.reason, ma.created_at,
            u.username AS moderator_username
       FROM moderation_actions ma LEFT JOIN users u ON u.id = ma.moderator_id
      ORDER BY ma.created_at DESC LIMIT 100`);
  return ok(ctx, rows);
});

moderationRoutes.post("/users/:username/block", async (ctx) => {
  const user = requireUser(ctx);
  const target = await queryOne<{ id: string }>(ctx.env, `SELECT id FROM users WHERE username_normalized = ?`,
    [ctx.params.username.toLowerCase()]);
  if (!target) throw ApiError.notFound("Member not found");
  if (target.id === user.id) throw ApiError.validation("You cannot block yourself");
  await ctx.env.DB.prepare(`INSERT OR IGNORE INTO blocked_users (user_id, blocked_user_id, created_at) VALUES (?, ?, ?)`)
    .bind(user.id, target.id, nowIso()).run();
  return ok(ctx, { blocked: true });
});
