import { Router } from "../../lib/router";
import { ok } from "../../lib/response";
import { ApiError } from "../../lib/errors";
import { parseBody } from "../../lib/validate";
import { createCommunitySchema } from "@createsphere/validation";
import { requireCommunityAccess, requireCommunityModerator, requireUser } from "../../middleware/permissions";
import { batch, changesOf, decodeCursor, encodeCursor, execute, parseJson, queryAll, queryOne } from "../../lib/db";
import { nowIso, uuid } from "../../lib/crypto";
import { requireFlag } from "../../lib/flags";
import { enforceRateLimit } from "../../middleware/rate-limit";
import { PUBLIC_REVALIDATE } from "../../lib/httpcache";

export const communityRoutes = new Router();

const COMMUNITY_COLUMNS = `c.id, c.name, c.slug, c.description, c.visibility, c.join_policy, c.status,
  c.icon_key, c.cover_key, c.member_count, c.post_count, c.language, c.region, c.created_at`;

communityRoutes.get("/communities", async (ctx) => {
  const cursor = decodeCursor(ctx.url.searchParams.get("cursor") ?? undefined);
  const limit = Math.min(Number(ctx.url.searchParams.get("limit") ?? 24) || 24, 60);
  const category = ctx.url.searchParams.get("category");
  const search = ctx.url.searchParams.get("q");
  const mine = ctx.url.searchParams.get("mine") === "true";

  if (mine) {
    const user = requireUser(ctx);
    const rows = await queryAll(ctx.env,
      `SELECT ${COMMUNITY_COLUMNS}, cm.role
         FROM community_members cm JOIN communities c ON c.id = cm.community_id
        WHERE cm.user_id = ? AND cm.status = 'active' AND c.status = 'approved' AND c.deleted_at IS NULL
        ORDER BY c.member_count DESC LIMIT ?`, [user.id, limit]);
    return ok(ctx, rows, { hasMore: false, cache: PUBLIC_REVALIDATE });
  }

  const clauses = [`c.status = 'approved'`, `c.deleted_at IS NULL`, `c.visibility <> 'unlisted'`];
  const params: unknown[] = [];
  if (category) { clauses.push(`cat.slug = ?`); params.push(category); }
  if (search) { clauses.push(`(LOWER(c.name) LIKE ? OR LOWER(c.description) LIKE ?)`); params.push(`%${search.toLowerCase()}%`, `%${search.toLowerCase()}%`); }
  if (cursor) { clauses.push(`(c.created_at < ? OR (c.created_at = ? AND c.id < ?))`); params.push(cursor.createdAt, cursor.createdAt, cursor.id); }

  const rows = await queryAll<{ created_at: string; id: string }>(ctx.env,
    `SELECT ${COMMUNITY_COLUMNS}
       FROM communities c LEFT JOIN categories cat ON cat.id = c.category_id
      WHERE ${clauses.join(" AND ")}
      ORDER BY c.member_count DESC, c.created_at DESC LIMIT ?`, [...params, limit + 1]);

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  return ok(ctx, page, {
    hasMore,
    nextCursor: hasMore && last ? encodeCursor(last.created_at, last.id) : undefined,
    // The directory is the same for everyone and changes a handful of times a day.
    cache: PUBLIC_REVALIDATE,
  });
}, false);

communityRoutes.get("/communities/:slug", async (ctx) => {
  const row = await queryOne<Record<string, unknown> & { id: string; visibility: string; owner_id: string }>(ctx.env,
    `SELECT ${COMMUNITY_COLUMNS}, c.owner_id, c.rules, c.category_id, cat.name AS category_name,
            p.display_name AS owner_display_name, u.username AS owner_username
       FROM communities c
       LEFT JOIN categories cat ON cat.id = c.category_id
       LEFT JOIN users u ON u.id = c.owner_id
       LEFT JOIN profiles p ON p.user_id = c.owner_id
      WHERE c.slug = ? AND c.deleted_at IS NULL`, [ctx.params.slug]);
  if (!row) throw ApiError.notFound("Community not found");

  let membership: { role: string; status: string } | null = null;
  if (ctx.user) {
    membership = await queryOne<{ role: string; status: string }>(ctx.env,
      `SELECT role, status FROM community_members WHERE community_id = ? AND user_id = ?`, [row.id, ctx.user.id]);
  }
  const isMember = membership?.status === "active";
  if (row.visibility === "private" && !isMember && ctx.user?.role !== "admin") {
    // Return a limited shell: no rules, no stats we consider private.
    return ok(ctx, {
      id: row.id, name: row.name, slug: row.slug, description: row.description,
      visibility: row.visibility, join_policy: row.join_policy, icon_key: row.icon_key,
      member_count: row.member_count, isPrivate: true, isMember: false, membership: null,
    });
  }

  return ok(ctx, {
    ...row,
    rules: parseJson<string[]>(row.rules, []),
    isMember,
    membership,
    canModerate: membership ? ["owner", "admin", "moderator"].includes(membership.role) || ctx.user?.role === "admin" : ctx.user?.role === "admin",
  });
}, false);

communityRoutes.post("/communities", async (ctx) => {
  // Non-admins can be paused from creating communities if moderation cannot keep up.
  if (ctx.user?.role !== "admin") {
    await requireFlag(ctx.env, "community_creation_open", "Community creation is paused right now.");
  }
  const user = requireUser(ctx);
  await enforceRateLimit(ctx, "post", `community:${user.id}`);
  const input = await parseBody(ctx.req, createCommunitySchema);

  const clash = await queryOne<{ id: string }>(ctx.env, `SELECT id FROM communities WHERE slug = ?`, [input.slug]);
  if (clash) throw ApiError.conflict("That community URL is already taken");

  const id = uuid();
  const now = nowIso();
  // Moderated creation: new communities start pending_review (PRD §3.4). Admins auto-approve.
  const status = user.role === "admin" ? "approved" : "pending_review";

  await batch(ctx.env, [
    {
      sql: `INSERT INTO communities (id, owner_id, name, slug, description, category_id, visibility, join_policy,
              status, rules, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [id, user.id, input.name, input.slug, input.description ?? null, input.categoryId ?? null,
        input.visibility, input.joinPolicy, status, JSON.stringify(input.rules), now, now],
    },
    {
      sql: `INSERT INTO community_members (community_id, user_id, role, status, joined_at, updated_at)
            VALUES (?, ?, 'owner', 'active', ?, ?)`,
      params: [id, user.id, now, now],
    },
    { sql: `INSERT INTO community_moderation_settings (community_id) VALUES (?)`, params: [id] },
    {
      sql: `UPDATE communities SET member_count = 1 WHERE id = ?`, params: [id],
    },
    {
      sql: `INSERT INTO notifications (id, user_id, type, title, body, action_url, created_at)
            VALUES (?, ?, 'system', ?, ?, ?, ?)`,
      params: [uuid(), user.id,
        status === "approved" ? "Community created" : "Community submitted for review",
        status === "approved"
          ? "Your community is live. Invite your first members."
          : "We review new communities within 24 hours. You can start drafting posts now.",
        `/community/${input.slug}`, now],
    },
  ]);

  return ok(ctx, { id, slug: input.slug, status }, { status: 201 });
});

communityRoutes.post("/communities/:id/join", async (ctx) => {
  const user = requireUser(ctx);
  const community = await queryOne<{ id: string; join_policy: string; visibility: string; status: string }>(ctx.env,
    `SELECT id, join_policy, visibility, status FROM communities WHERE id = ? AND deleted_at IS NULL`, [ctx.params.id]);
  if (!community) throw ApiError.notFound("Community not found");
  if (community.status !== "approved") throw ApiError.forbidden("This community is not open yet");

  const existing = await queryOne<{ status: string; role: string }>(ctx.env,
    `SELECT status, role FROM community_members WHERE community_id = ? AND user_id = ?`, [community.id, user.id]);
  if (existing?.status === "banned") throw ApiError.forbidden("You are banned from this community");
  if (existing?.status === "active") return ok(ctx, { joined: true, status: "active" });

  const now = nowIso();
  const newStatus = community.join_policy === "open" ? "active" : "pending";

  await batch(ctx.env, [
    {
      sql: `INSERT INTO community_members (community_id, user_id, role, status, joined_at, updated_at)
            VALUES (?, ?, 'member', ?, ?, ?)
            ON CONFLICT(community_id, user_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`,
      params: [community.id, user.id, newStatus, now, now],
    },
    ...(newStatus === "active"
      ? [{ sql: `UPDATE communities SET member_count = member_count + 1, updated_at = ? WHERE id = ?`, params: [now, community.id] }]
      : []),
  ]);

  return ok(ctx, { joined: newStatus === "active", status: newStatus, requiresApproval: newStatus === "pending" });
});

communityRoutes.post("/communities/:id/leave", async (ctx) => {
  const user = requireUser(ctx);
  const membership = await queryOne<{ role: string; status: string }>(ctx.env,
    `SELECT role, status FROM community_members WHERE community_id = ? AND user_id = ?`, [ctx.params.id, user.id]);
  if (!membership) throw ApiError.notFound("You are not a member of this community");
  if (membership.role === "owner") throw ApiError.validation("Transfer ownership before leaving this community");
  const now = nowIso();
  await batch(ctx.env, [
    { sql: `UPDATE community_members SET status = 'left', updated_at = ? WHERE community_id = ? AND user_id = ?`,
      params: [now, ctx.params.id, user.id] },
    { sql: `UPDATE communities SET member_count = MAX(0, member_count - 1), updated_at = ? WHERE id = ? AND member_count > 0`,
      params: [now, ctx.params.id] },
  ]);
  return ok(ctx, { left: true });
});

communityRoutes.get("/communities/:id/members", async (ctx) => {
  const access = await requireCommunityAccess(ctx, ctx.params.id);
  if (!access.role && (access.community.visibility === "private" || access.community.visibility === "unlisted")) {
    throw ApiError.forbidden("Membership required");
  }
  const rows = await queryAll(ctx.env,
    `SELECT u.id, u.username, p.display_name, p.avatar_key, cm.role, cm.joined_at
       FROM community_members cm
       JOIN users u ON u.id = cm.user_id
       LEFT JOIN profiles p ON p.user_id = u.id
      WHERE cm.community_id = ? AND cm.status = 'active'
      ORDER BY CASE cm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'moderator' THEN 2 ELSE 3 END,
               cm.joined_at ASC LIMIT 100`, [ctx.params.id]);
  return ok(ctx, rows);
});

/** Moderator actions on pending members |
 *  Enforced server-side; the UI hides these controls but the checks are here. */
communityRoutes.post("/communities/:id/members/:userId/approve", async (ctx) => {
  await requireCommunityModerator(ctx, ctx.params.id);
  const now = nowIso();
  const result = await execute(ctx.env,
    `UPDATE community_members SET status = 'active', approved_by = ?, updated_at = ?
      WHERE community_id = ? AND user_id = ? AND status = 'pending'`,
    [ctx.user!.id, now, ctx.params.id, ctx.params.userId]);
  if (changesOf(result) === 0) throw ApiError.notFound("No pending membership found");
  await execute(ctx.env, `UPDATE communities SET member_count = member_count + 1 WHERE id = ?`, [ctx.params.id]);
  return ok(ctx, { approved: true });
});

communityRoutes.post("/communities/:id/members/:userId/ban", async (ctx) => {
  await requireCommunityModerator(ctx, ctx.params.id);
  const target = await queryOne<{ role: string }>(ctx.env,
    `SELECT role FROM community_members WHERE community_id = ? AND user_id = ?`, [ctx.params.id, ctx.params.userId]);
  if (target?.role === "owner") throw ApiError.forbidden("The owner cannot be banned");
  await execute(ctx.env,
    `UPDATE community_members SET status = 'banned', updated_at = ? WHERE community_id = ? AND user_id = ?`,
    [nowIso(), ctx.params.id, ctx.params.userId]);
  return ok(ctx, { banned: true });
});

/** Admin review queue for community creation (server-side admin only). */
communityRoutes.get("/admin/communities/pending", async (ctx) => {
  const { requireAdmin } = await import("../../middleware/permissions.js");
  requireAdmin(ctx);
  const rows = await queryAll(ctx.env,
    `SELECT c.id, c.name, c.slug, c.description, c.visibility, c.created_at,
            u.username AS owner_username, p.display_name AS owner_name
       FROM communities c JOIN users u ON u.id = c.owner_id
       LEFT JOIN profiles p ON p.user_id = c.owner_id
      WHERE c.status = 'pending_review' ORDER BY c.created_at ASC LIMIT 100`);
  return ok(ctx, rows);
});

communityRoutes.post("/admin/communities/:id/review", async (ctx) => {
  const { requireAdmin } = await import("../../middleware/permissions.js");
  const admin = requireAdmin(ctx);
  const body = (await ctx.req.json().catch(() => ({}))) as { decision?: string; reason?: string };
  const decision = body.decision === "approve" ? "approved" : "rejected";
  const now = nowIso();
  const changes = await execute(ctx.env,
    `UPDATE communities SET status = ?, reviewed_by = ?, reviewed_at = ?, rejection_reason = ?, updated_at = ?
      WHERE id = ? AND status = 'pending_review'`,
    [decision, admin.id, now, decision === "rejected" ? (body.reason ?? null) : null, now, ctx.params.id]);
  if (changesOf(changes) === 0) throw ApiError.notFound("No pending community found");
  return ok(ctx, { status: decision });
});
