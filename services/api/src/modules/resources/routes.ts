import { Router } from "../../lib/router";
import { ok } from "../../lib/response";
import { ApiError } from "../../lib/errors";
import { requireUser } from "../../middleware/permissions";
import { batch, queryAll, queryOne } from "../../lib/db";
import { nowIso, uuid } from "../../lib/crypto";
import { awardReward } from "../rewards/engine";
import { PUBLIC_REVALIDATE } from "../../lib/httpcache";

export const resourceRoutes = new Router();

resourceRoutes.get("/resources", async (ctx) => {
  const type = ctx.url.searchParams.get("type");
  const q = ctx.url.searchParams.get("q");
  const clauses = [`r.status = 'published'`];
  const params: unknown[] = [];
  if (type) { clauses.push(`r.resource_type = ?`); params.push(type); }
  if (q) { clauses.push(`(LOWER(r.title) LIKE ? OR LOWER(r.description) LIKE ?)`); params.push(`%${q.toLowerCase()}%`, `%${q.toLowerCase()}%`); }

  const rows = await queryAll(ctx.env,
    `SELECT r.id, r.title, r.slug, r.description, r.resource_type, r.licence, r.access_level,
            r.download_count, r.save_count, r.created_at, u.username AS author_username,
            p.display_name AS author_name, cat.name AS category_name
       FROM resources r
       JOIN users u ON u.id = r.author_id
       LEFT JOIN profiles p ON p.user_id = r.author_id
       LEFT JOIN categories cat ON cat.id = r.category_id
      WHERE ${clauses.join(" AND ")}
      ORDER BY r.save_count DESC, r.created_at DESC LIMIT 60`, params);
  return ok(ctx, rows, { cache: PUBLIC_REVALIDATE });
}, false);

resourceRoutes.get("/resources/:slug", async (ctx) => {
  const row = await queryOne<Record<string, unknown> & { id: string }>(ctx.env,
    `SELECT r.*, u.username AS author_username, p.display_name AS author_name
       FROM resources r JOIN users u ON u.id = r.author_id
       LEFT JOIN profiles p ON p.user_id = r.author_id
      WHERE r.slug = ? AND r.status = 'published'`, [ctx.params.slug]);
  if (!row) throw ApiError.notFound("Resource not found");
  const tags = await queryAll<{ tag: string }>(ctx.env, `SELECT tag FROM resource_tags WHERE resource_id = ?`, [row.id]);
  return ok(ctx, { ...row, tags: tags.map((t) => t.tag) });
}, false);

/** Members can submit resources; they enter moderation before appearing publicly. */
resourceRoutes.post("/resources", async (ctx) => {
  const user = requireUser(ctx);
  const body = (await ctx.req.json().catch(() => ({}))) as {
    title?: string; description?: string; body?: string; resourceType?: string; licence?: string; tags?: string[];
  };
  if (!body.title || body.title.trim().length < 3) throw ApiError.validation("A title is required");
  if (!body.description || body.description.trim().length < 10) throw ApiError.validation("Add a short description");

  const slugBase = body.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
  const slug = `${slugBase}-${uuid().slice(0, 6)}`;
  const id = uuid();
  const now = nowIso();

  await batch(ctx.env, [
    {
      sql: `INSERT INTO resources (id, author_id, title, slug, description, body, resource_type, licence, status, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending_review', ?, ?)`,
      params: [id, user.id, body.title.trim(), slug, body.description.trim(), body.body ?? null,
        body.resourceType ?? "guide", body.licence ?? "all_rights_reserved", now, now],
    },
    ...((body.tags ?? []).slice(0, 10).map((tag) => ({
      sql: `INSERT OR IGNORE INTO resource_tags (resource_id, tag) VALUES (?, ?)`,
      params: [id, tag.toLowerCase().slice(0, 40)],
    }))),
  ]);

  return ok(ctx, { id, slug, status: "pending_review" }, { status: 201 });
});

resourceRoutes.get("/admin/resources/pending", async (ctx) => {
  const { requireModerator } = await import("../../middleware/permissions.js");
  requireModerator(ctx);
  const rows = await queryAll(ctx.env,
    `SELECT r.id, r.title, r.slug, r.description, r.resource_type, r.created_at,
            u.username AS author_username, p.display_name AS author_name
       FROM resources r JOIN users u ON u.id = r.author_id
       LEFT JOIN profiles p ON p.user_id = r.author_id
      WHERE r.status = 'pending_review' ORDER BY r.created_at ASC LIMIT 100`);
  return ok(ctx, rows);
});

resourceRoutes.post("/admin/resources/:id/review", async (ctx) => {
  const { requireModerator } = await import("../../middleware/permissions.js");
  const mod = requireModerator(ctx);
  const body = (await ctx.req.json().catch(() => ({}))) as { decision?: string; reason?: string };
  const approved = body.decision === "approve";
  const now = nowIso();

  const resource = await queryOne<{ id: string; author_id: string; title: string }>(ctx.env,
    `SELECT id, author_id, title FROM resources WHERE id = ? AND status = 'pending_review'`, [ctx.params.id]);
  if (!resource) throw ApiError.notFound("No pending resource found");

  await batch(ctx.env, [
    {
      sql: `UPDATE resources SET status = ?, reviewed_by = ?, reviewed_at = ?, rejection_reason = ?, updated_at = ?
            WHERE id = ?`,
      params: [approved ? "published" : "rejected", mod.id, now, approved ? null : (body.reason ?? null), now, resource.id],
    },
    {
      sql: `INSERT INTO notifications (id, user_id, type, title, body, action_url, created_at) VALUES (?, ?, 'system', ?, ?, ?, ?)`,
      params: [uuid(), resource.author_id,
        approved ? "Resource published" : "Resource needs changes",
        approved ? `"${resource.title}" is now live in the Resource Library.` : (body.reason ?? "Please review our publishing guidelines and resubmit."),
        "/resources", now],
    },
    {
      sql: `INSERT INTO audit_logs (id, actor_id, actor_role, action, entity_type, entity_id, after_state, request_id, created_at)
            VALUES (?, ?, ?, ?, 'resource', ?, ?, ?, ?)`,
      params: [uuid(), mod.id, mod.role, approved ? "resource.approve" : "resource.reject", resource.id,
        JSON.stringify({ decision: approved ? "approve" : "reject" }), ctx.requestId, now],
    },
  ]);

  let reward = null;
  if (approved) {
    reward = await awardReward(ctx, {
      userId: resource.author_id, action: "resourcePublished", sourceType: "resource", sourceId: resource.id,
      idempotencyKey: `resource-published:${resource.id}`,
    });
  }
  return ok(ctx, { status: approved ? "published" : "rejected", reward });
});
