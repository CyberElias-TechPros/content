import { Router } from "../../lib/router";
import { ok, type Ctx } from "../../lib/response";
import { ApiError } from "../../lib/errors";
import { parseBody } from "../../lib/validate";
import { createCommentSchema, createPostSchema, updatePostSchema } from "@createsphere/validation";
import { requireCommunityAccess, requireUser } from "../../middleware/permissions";
import { batch, decodeCursor, encodeCursor, execute, parseJson, queryAll, queryOne } from "../../lib/db";
import { dateOnlyInTimezone, nowIso, uuid } from "../../lib/crypto";
import { enforceRateLimit } from "../../middleware/rate-limit";
import { awardReward } from "../rewards/engine";
import { PUBLIC_REVALIDATE } from "../../lib/httpcache";

export const postRoutes = new Router();

const POST_COLUMNS = `p.id, p.author_id, p.community_id, p.post_type, p.title, p.body, p.link_url,
  p.media_ids, p.visibility, p.status, p.comment_count, p.reaction_count, p.bookmark_count,
  p.is_answered, p.pinned_at, p.edited_at, p.removed_reason, p.created_at, p.updated_at`;

postRoutes.get("/feed", async (ctx) => {
  const cursor = decodeCursor(ctx.url.searchParams.get("cursor") ?? undefined);
  const limit = Math.min(Number(ctx.url.searchParams.get("limit") ?? 20) || 20, 50);
  const scope = ctx.url.searchParams.get("scope") ?? "for-you";
  const communityId = ctx.url.searchParams.get("communityId");

  const user = ctx.user;

  if (scope === "following" && user) {
    const rows = await queryAll<Record<string, unknown> & { created_at: string; id: string }>(ctx.env,
      `SELECT ${POST_COLUMNS}, c.name AS community_name, c.slug AS community_slug,
              u.username AS author_username, pr.display_name AS author_name, pr.avatar_key AS author_avatar
         FROM posts p
         JOIN communities c ON c.id = p.community_id
         JOIN users u ON u.id = p.author_id
         LEFT JOIN profiles pr ON pr.user_id = p.author_id
        WHERE p.status = 'published' AND p.visibility = 'public'
          AND (p.author_id IN (SELECT following_id FROM follows WHERE follower_id = ?)
               OR p.community_id IN (SELECT community_id FROM community_members WHERE user_id = ? AND status = 'active'))
          ${cursor ? "AND (p.created_at < ? OR (p.created_at = ? AND p.id < ?))" : ""}
        ORDER BY p.created_at DESC LIMIT ?`,
      cursor ? [user.id, user.id, cursor.createdAt, cursor.createdAt, cursor.id, limit + 1] : [user.id, user.id, limit + 1]);
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];
    return ok(ctx, page.map(decorate), {
      hasMore,
      nextCursor: hasMore && last ? encodeCursor(last.created_at, last.id) : undefined,
      // "following" is personal, so `cacheHeaders` downgrades this to `private` when a session is present. Marking
      // it here only affects the anonymous case, which is the same feed for everybody.
      cache: PUBLIC_REVALIDATE,
    });
  }

  // "For you": interest-weighted. Deterministic ranking, no ML service, cheap in D1.
  const clauses = [`p.status = 'published'`, `p.visibility = 'public'`, `c.status = 'approved'`];
  const params: unknown[] = [];
  if (communityId) { clauses.push(`p.community_id = ?`); params.push(communityId); }
  if (cursor) { clauses.push(`(p.created_at < ? OR (p.created_at = ? AND p.id < ?))`); params.push(cursor.createdAt, cursor.createdAt, cursor.id); }

  const interestExpr = user
    ? `(SELECT COUNT(*) FROM user_interests ui WHERE ui.user_id = ? AND ui.category_id = c.category_id)`
    : `0`;
  const rankParams = user ? [...params.slice(0, params.length - (cursor ? 3 : 0)), user.id, ...(cursor ? params.slice(-3) : [])] : params;

  const rows = await queryAll<Record<string, unknown> & { created_at: string; id: string }>(ctx.env,
    `SELECT ${POST_COLUMNS}, c.name AS community_name, c.slug AS community_slug,
            u.username AS author_username, pr.display_name AS author_name, pr.avatar_key AS author_avatar,
            ${interestExpr} AS interest_match
       FROM posts p
       JOIN communities c ON c.id = p.community_id
       JOIN users u ON u.id = p.author_id
       LEFT JOIN profiles pr ON pr.user_id = p.author_id
      WHERE ${clauses.join(" AND ")}
      ORDER BY interest_match DESC,
               (p.reaction_count * 2 + p.comment_count * 3) DESC,
               p.created_at DESC
      LIMIT ?`,
    user ? [...rankParams, limit + 1] : [...params, limit + 1]);

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  const mediaIndex = await resolveMedia(ctx.env, page.flatMap((r) => parseJson<string[]>(r.media_ids, [])));
  return ok(ctx, page.map((r) => withMedia(r, mediaIndex)),
    {
      hasMore,
      nextCursor: hasMore && last ? encodeCursor(last.created_at, last.id) : undefined,
      // Identical for every anonymous visitor; `cacheHeaders` turns this into `private` the moment a session
      // cookie is present, which is what keeps a personalised ranking out of a shared cache.
      cache: PUBLIC_REVALIDATE,
    });
}, false);

interface MediaRef { id: string; url: string; contentType: string; byteSize: number; width: number | null; height: number | null }

/**
 * Resolves media ids to something a client can render, in one query per page.
 *
 * Two deliberate choices:
 *  - **One query for the whole page, not one per post.** A 20-post feed must not become 20 reads against a
 *    5M/day budget.
 *  - **Only live objects.** A deleted image must not resurrect through a stale post row, so `deleted_at` is
 *    filtered here rather than trusted from the stored JSON array.
 */
async function resolveMedia(env: Ctx["env"], ids: string[]): Promise<Map<string, MediaRef>> {
  const unique = [...new Set(ids)].filter(Boolean);
  if (unique.length === 0) return new Map();
  const placeholders = unique.map(() => "?").join(",");
  const rows = await queryAll<{
    id: string; content_type: string; byte_size: number; width: number | null; height: number | null;
  }>(env,
    `SELECT id, content_type, byte_size, width, height FROM media_objects
      WHERE id IN (${placeholders}) AND deleted_at IS NULL`, unique);
  return new Map(rows.map((r) => [r.id, {
    id: r.id, url: `/api/v1/media/${r.id}`, contentType: r.content_type,
    byteSize: r.byte_size, width: r.width, height: r.height,
  }]));
}

function decorate(row: Record<string, unknown>) {
  return { ...row, media_ids: parseJson<string[]>(row.media_ids, []) };
}

/** decorates a row and attaches resolved media objects, keeping `media_ids` for compatibility. */
function withMedia(row: Record<string, unknown>, index: Map<string, MediaRef>) {
  const base = decorate(row);
  return { ...base, media: base.media_ids.map((id) => index.get(id)).filter(Boolean) };
}

/**
 * Verifies that every id belongs to this member and is still live.
 *
 * This is the whole point of not trusting the client: without it, anyone could attach — and therefore publish
 * a link to — another member's private uploads.
 */
async function assertOwnedMedia(env: Ctx["env"], userId: string, ids: string[]): Promise<string[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const placeholders = unique.map(() => "?").join(",");
  const rows = await queryAll<{ id: string }>(env,
    `SELECT id FROM media_objects WHERE id IN (${placeholders}) AND owner_id = ? AND deleted_at IS NULL`,
    [...unique, userId]);
  const found = new Set(rows.map((r) => r.id));
  const missing = unique.filter((id) => !found.has(id));
  if (missing.length > 0) {
    // Deliberately does not say whether the id exists and belongs to someone else — only that it is not usable.
    throw ApiError.validation("One or more attachments are missing or not yours. Upload them again.");
  }
  return unique;
}

postRoutes.post("/posts", async (ctx) => {
  const user = requireUser(ctx);
  await enforceRateLimit(ctx, "post", user.id);
  const input = await parseBody(ctx.req, createPostSchema);
  const access = await requireCommunityAccess(ctx, input.communityId);
  if (!access.role) throw ApiError.forbidden("Join this community before posting");

  const membership = await queryOne<{ status: string; role: string }>(ctx.env,
    `SELECT status, role FROM community_members WHERE community_id = ? AND user_id = ?`, [input.communityId, user.id]);
  if (membership?.status !== "active" && ctx.user?.role !== "admin") {
    throw ApiError.forbidden("Your membership is pending approval");
  }

  const settings = await queryOne<{ require_post_approval: number }>(ctx.env,
    `SELECT require_post_approval FROM community_moderation_settings WHERE community_id = ?`, [input.communityId]);
  const needsReview = settings?.require_post_approval === 1 && ctx.user?.role !== "admin";
  const status = needsReview ? "pending_review" : "published";

  if (input.postType === "announcement" && !["owner", "admin", "moderator"].includes(membership?.role ?? "")) {
    throw ApiError.forbidden("Only community moderators can post announcements");
  }

  const mediaIds = await assertOwnedMedia(ctx.env, user.id, input.mediaIds ?? []);

  const id = uuid();
  const now = nowIso();
  await batch(ctx.env, [
    {
      sql: `INSERT INTO posts (id, author_id, community_id, post_type, title, body, link_url, media_ids, visibility, status, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [id, user.id, input.communityId, input.postType, input.title ?? null, input.body, null,
        JSON.stringify(mediaIds), input.visibility, status, now, now],
    },
    ...(status === "published"
      ? [{ sql: `UPDATE communities SET post_count = post_count + 1, updated_at = ? WHERE id = ?`, params: [now, input.communityId] }]
      : []),
    {
      sql: `INSERT INTO audit_logs (id, actor_id, actor_role, action, entity_type, entity_id, request_id, created_at)
            VALUES (?, ?, ?, 'post.create', 'post', ?, ?, ?)`,
      params: [uuid(), user.id, user.role, id, ctx.requestId, now],
    },
  ]);

  let reward = null;
  if (status === "published") {
    const tz = await queryOne<{ timezone: string }>(ctx.env, `SELECT timezone FROM users WHERE id = ?`, [user.id]);
    reward = await awardReward(ctx, {
      userId: user.id, action: "postPublished", sourceType: "post", sourceId: id,
      idempotencyKey: `post:${id}`, timezone: tz?.timezone ?? "UTC",
    });
  }

  return ok(ctx, { id, status, reward }, { status: 201 });
});

postRoutes.get("/posts/:id", async (ctx) => {
  const post = await queryOne<Record<string, unknown> & { community_id: string; visibility: string }>(ctx.env,
    `SELECT ${POST_COLUMNS}, c.name AS community_name, c.slug AS community_slug, c.visibility AS community_visibility,
            u.username AS author_username, pr.display_name AS author_name, pr.avatar_key AS author_avatar
       FROM posts p JOIN communities c ON c.id = p.community_id
       JOIN users u ON u.id = p.author_id
       LEFT JOIN profiles pr ON pr.user_id = p.author_id
      WHERE p.id = ? AND p.status IN ('published','pending_review')`, [ctx.params.id]);
  if (!post) throw ApiError.notFound("Post not found");

  if (post.community_visibility === "private") {
    await requireCommunityAccess(ctx, post.community_id as string);
  }
  if (post.visibility === "members_only") {
    await requireCommunityAccess(ctx, post.community_id as string);
  }

  const comments = await queryAll(ctx.env,
    `SELECT cm.id, cm.author_id, cm.parent_comment_id, cm.body, cm.reaction_count, cm.is_accepted,
            cm.created_at, u.username AS author_username, pr.display_name AS author_name, pr.avatar_key AS author_avatar
       FROM comments cm JOIN users u ON u.id = cm.author_id
       LEFT JOIN profiles pr ON pr.user_id = cm.author_id
      WHERE cm.post_id = ? AND cm.status = 'published'
      ORDER BY cm.is_accepted DESC, cm.created_at ASC LIMIT 200`, [ctx.params.id]);

  const mediaIndex = await resolveMedia(ctx.env, parseJson<string[]>(post.media_ids, []));
  return ok(ctx, { ...withMedia(post, mediaIndex), comments });
}, false);

/**
 * Edit your own post. Community moderators may also edit (to remove a link or a slur) but the audit log records
 * who did it, so "edited by a moderator" is never mistaken for the author's own words.
 *
 * `postType` and `communityId` are not editable: changing either would move a post between feeds after people
 * have already replied to it in the old one.
 */
postRoutes.patch("/posts/:id", async (ctx) => {
  const user = requireUser(ctx);
  await enforceRateLimit(ctx, "post", user.id);
  const input = await parseBody(ctx.req, updatePostSchema);

  const post = await queryOne<{ id: string; author_id: string; community_id: string; status: string }>(ctx.env,
    `SELECT id, author_id, community_id, status FROM posts WHERE id = ?`, [ctx.params.id]);
  if (!post) throw ApiError.notFound("Post not found");
  if (post.status === "removed") throw new ApiError("CONFLICT", "This post has been removed and cannot be edited");

  const actor = user.role === "admin" ? "admin" : await communityRole(ctx, post.community_id, user.id);
  const isAuthor = post.author_id === user.id;
  const canModerate = actor === "owner" || actor === "admin" || actor === "moderator";
  if (!isAuthor && !canModerate) throw ApiError.forbidden("You can only edit your own posts");

  const mediaIds = input.mediaIds ? await assertOwnedMedia(ctx.env, user.id, input.mediaIds) : undefined;

  const sets: string[] = [];
  const params: unknown[] = [];
  if (input.body !== undefined) { sets.push("body = ?"); params.push(input.body); }
  if (input.title !== undefined) { sets.push("title = ?"); params.push(input.title); }
  if (input.visibility !== undefined) { sets.push("visibility = ?"); params.push(input.visibility); }
  if (mediaIds !== undefined) { sets.push("media_ids = ?"); params.push(JSON.stringify(mediaIds)); }
  if (sets.length === 0) throw ApiError.validation("Nothing to update");

  const now = nowIso();
  sets.push("updated_at = ?", "edited_at = ?");
  params.push(now, now);

  await batch(ctx.env, [
    { sql: `UPDATE posts SET ${sets.join(", ")} WHERE id = ?`, params: [...params, post.id] },
    {
      sql: `INSERT INTO audit_logs (id, actor_id, actor_role, action, entity_type, entity_id, after_state, request_id, created_at)
            VALUES (?, ?, ?, 'post.edit', 'post', ?, ?, ?, ?)`,
      params: [uuid(), user.id, user.role, post.id,
        JSON.stringify({ byAuthor: isAuthor, fields: Object.keys(input) }), ctx.requestId, now],
    },
  ]);

  const fresh = await queryOne<Record<string, unknown>>(ctx.env,
    `SELECT ${POST_COLUMNS} FROM posts p WHERE p.id = ?`, [post.id]);
  const mediaIndex = await resolveMedia(ctx.env, parseJson<string[]>(fresh?.media_ids, []));
  return ok(ctx, fresh ? withMedia(fresh, mediaIndex) : { id: post.id });
});

/**
 * Delete your own post.
 *
 * A soft delete: `status = 'removed'` keeps the row so the audit trail, the comment replies and the XP already
 * awarded all remain consistent. XP is deliberately **not** refunded — otherwise publishing and deleting would
 * be a farming loop — and that is stated here because it is the kind of decision someone will later ask about.
 */
postRoutes.delete("/posts/:id", async (ctx) => {
  const user = requireUser(ctx);
  const post = await queryOne<{ id: string; author_id: string; community_id: string; status: string }>(ctx.env,
    `SELECT id, author_id, community_id, status FROM posts WHERE id = ?`, [ctx.params.id]);
  if (!post) throw ApiError.notFound("Post not found");

  const isAuthor = post.author_id === user.id;
  const role = user.role === "admin" ? "admin" : await communityRole(ctx, post.community_id, user.id);
  const canModerate = role === "owner" || role === "admin" || role === "moderator";
  if (!isAuthor && !canModerate) throw ApiError.forbidden("You can only delete your own posts");

  // Deleting twice is not an error worth showing anyone; it is the same end state.
  if (post.status === "removed") return ok(ctx, { id: post.id, status: "removed" });

  const now = nowIso();
  const reason = isAuthor ? "deleted_by_author" : `removed_by_${role}`;
  await batch(ctx.env, [
    { sql: `UPDATE posts SET status = 'removed', removed_reason = ?, updated_at = ? WHERE id = ?`,
      params: [reason, now, post.id] },
    // Keep the community counter honest, but never let it go negative.
    { sql: `UPDATE communities SET post_count = MAX(post_count - 1, 0), updated_at = ? WHERE id = ?`,
      params: [now, post.community_id] },
    {
      sql: `INSERT INTO audit_logs (id, actor_id, actor_role, action, entity_type, entity_id, after_state, request_id, created_at)
            VALUES (?, ?, ?, 'post.delete', 'post', ?, ?, ?, ?)`,
      params: [uuid(), user.id, user.role, post.id, JSON.stringify({ reason }), ctx.requestId, now],
    },
  ]);

  return ok(ctx, { id: post.id, status: "removed" });
});

/** The actor's role in a community, or null. Used only for edit/delete authority on a specific post. */
async function communityRole(ctx: Ctx, communityId: string, userId: string): Promise<string | null> {
  const row = await queryOne<{ role: string }>(ctx.env,
    `SELECT role FROM community_members WHERE community_id = ? AND user_id = ? AND status = 'active'`,
    [communityId, userId]);
  return row?.role ?? null;
}

postRoutes.get("/posts/:id/comments", async (ctx) => {
  const rows = await queryAll(ctx.env,
    `SELECT cm.id, cm.author_id, cm.parent_comment_id, cm.body, cm.reaction_count, cm.is_accepted,
            cm.created_at, u.username AS author_username, pr.display_name AS author_name, pr.avatar_key AS author_avatar
       FROM comments cm JOIN users u ON u.id = cm.author_id
       LEFT JOIN profiles pr ON pr.user_id = cm.author_id
      WHERE cm.post_id = ? AND cm.status = 'published'
      ORDER BY cm.created_at ASC LIMIT 200`, [ctx.params.id]);
  return ok(ctx, rows);
}, false);

postRoutes.post("/posts/:id/comments", async (ctx) => {
  const user = requireUser(ctx);
  await enforceRateLimit(ctx, "comment", user.id);
  const input = await parseBody(ctx.req, createCommentSchema);

  const post = await queryOne<{ id: string; community_id: string; visibility: string; author_id: string }>(ctx.env,
    `SELECT id, community_id, visibility, author_id FROM posts WHERE id = ? AND status = 'published'`, [ctx.params.id]);
  if (!post) throw ApiError.notFound("Post not found");
  const access = await requireCommunityAccess(ctx, post.community_id);
  if (!access.role) throw ApiError.forbidden("Join this community to comment");

  const id = uuid();
  const now = nowIso();
  await batch(ctx.env, [
    {
      sql: `INSERT INTO comments (id, post_id, author_id, parent_comment_id, body, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      params: [id, post.id, user.id, input.parentCommentId ?? null, input.body, now, now],
    },
    { sql: `UPDATE posts SET comment_count = comment_count + 1, updated_at = ? WHERE id = ?`, params: [now, post.id] },
    ...(post.author_id !== user.id
      ? [{
          sql: `INSERT INTO notifications (id, user_id, type, title, body, action_url, actor_id, entity_type, entity_id, created_at)
                VALUES (?, ?, 'comment', 'New comment on your post', ?, ?, ?, 'post', ?, ?)`,
          params: [uuid(), post.author_id, input.body.slice(0, 120), `/post/${post.id}`, user.id, post.id, now],
        }]
      : []),
    { sql: `INSERT INTO mission_progress (id, mission_id, user_id, progress_count, updated_at)
            SELECT ?, m.id, ?, 1, ? FROM missions m
             WHERE m.status = 'active' AND m.action_type = 'comment' AND m.ends_at > ?
            ON CONFLICT(mission_id, user_id) DO UPDATE SET progress_count = progress_count + 1, updated_at = excluded.updated_at`,
      params: [uuid(), user.id, now, now] },
  ]);

  const tz = await queryOne<{ timezone: string }>(ctx.env, `SELECT timezone FROM users WHERE id = ?`, [user.id]);
  const reward = await awardReward(ctx, {
    userId: user.id, action: "commentPublished", sourceType: "comment", sourceId: id,
    idempotencyKey: `comment:${id}`, timezone: tz?.timezone ?? "UTC",
  });

  return ok(ctx, { id, reward }, { status: 201 });
});

postRoutes.post("/posts/:id/accept-comment/:commentId", async (ctx) => {
  const user = requireUser(ctx);
  const post = await queryOne<{ author_id: string; community_id: string }>(ctx.env,
    `SELECT author_id, community_id FROM posts WHERE id = ?`, [ctx.params.id]);
  if (!post) throw ApiError.notFound("Post not found");
  if (post.author_id !== user.id && ctx.user?.role !== "admin") {
    throw ApiError.forbidden("Only the post author can accept an answer");
  }
  const comment = await queryOne<{ id: string; author_id: string }>(ctx.env,
    `SELECT id, author_id FROM comments WHERE id = ? AND post_id = ?`, [ctx.params.commentId, ctx.params.id]);
  if (!comment) throw ApiError.notFound("Comment not found");

  const now = nowIso();
  await batch(ctx.env, [
    { sql: `UPDATE comments SET is_accepted = 0 WHERE post_id = ?`, params: [ctx.params.id] },
    { sql: `UPDATE comments SET is_accepted = 1 WHERE id = ?`, params: [comment.id] },
    { sql: `UPDATE posts SET is_answered = 1, accepted_comment_id = ?, updated_at = ? WHERE id = ?`, params: [comment.id, now, ctx.params.id] },
    { sql: `INSERT OR IGNORE INTO reputation_events (id, user_id, amount, reason, source_type, source_id, idempotency_key, created_at)
            VALUES (?, ?, 5, 'accepted_answer', 'comment', ?, ?, ?)`,
      params: [uuid(), comment.author_id, comment.id, `accepted:${comment.id}`, now] },
    { sql: `UPDATE reputation_scores SET score = score + 5, updated_at = ? WHERE user_id = ?`, params: [now, comment.author_id] },
  ]);

  const reward = await awardReward(ctx, {
    userId: comment.author_id, action: "acceptedAnswer", sourceType: "comment", sourceId: comment.id,
    idempotencyKey: `accepted:${comment.id}`,
  });
  return ok(ctx, { accepted: true, reward });
});

postRoutes.post("/content/:type/:id/reactions", async (ctx) => {
  const user = requireUser(ctx);
  const body = (await ctx.req.json().catch(() => ({}))) as { reaction?: string };
  const reaction = body.reaction ?? "like";
  const type = ctx.params.type;
  if (!["post", "comment", "resource"].includes(type)) throw ApiError.validation("Unsupported content type");
  if (!["like", "love", "support", "insightful", "celebrate"].includes(reaction)) throw ApiError.validation("Unsupported reaction");

  if (type === "post") {
    const post = await queryOne<{ community_id: string; author_id: string }>(ctx.env,
      `SELECT community_id, author_id FROM posts WHERE id = ?`, [ctx.params.id]);
    if (!post) throw ApiError.notFound("Post not found");
    await requireCommunityAccess(ctx, post.community_id);
  }

  const existing = await queryOne<{ reaction: string }>(ctx.env,
    `SELECT reaction FROM reactions WHERE user_id = ? AND target_type = ? AND target_id = ?`,
    [user.id, type, ctx.params.id]);

  const now = nowIso();
  if (existing && existing.reaction === reaction) {
    await execute(ctx.env, `DELETE FROM reactions WHERE user_id = ? AND target_type = ? AND target_id = ?`,
      [user.id, type, ctx.params.id]);
    if (type === "post") await execute(ctx.env, `UPDATE posts SET reaction_count = MAX(0, reaction_count - 1) WHERE id = ?`, [ctx.params.id]);
    return ok(ctx, { reacted: false, reaction: null });
  }

  if (existing) {
    await execute(ctx.env, `UPDATE reactions SET reaction = ? WHERE user_id = ? AND target_type = ? AND target_id = ?`,
      [reaction, user.id, type, ctx.params.id]);
  } else {
    await execute(ctx.env, `INSERT INTO reactions (id, user_id, target_type, target_id, reaction, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      [uuid(), user.id, type, ctx.params.id, reaction, now]);
    if (type === "post") await execute(ctx.env, `UPDATE posts SET reaction_count = reaction_count + 1 WHERE id = ?`, [ctx.params.id]);
    if (type === "comment") await execute(ctx.env, `UPDATE comments SET reaction_count = reaction_count + 1 WHERE id = ?`, [ctx.params.id]);
  }
  return ok(ctx, { reacted: true, reaction });
});

postRoutes.post("/content/:type/:id/bookmark", async (ctx) => {
  const user = requireUser(ctx);
  const type = ctx.params.type;
  if (!["post", "resource", "course", "lesson"].includes(type)) throw ApiError.validation("Unsupported content type");
  const existing = await queryOne<{ id: string }>(ctx.env,
    `SELECT id FROM bookmarks WHERE user_id = ? AND target_type = ? AND target_id = ?`, [user.id, type, ctx.params.id]);
  if (existing) {
    await execute(ctx.env, `DELETE FROM bookmarks WHERE id = ?`, [existing.id]);
    if (type === "post") await execute(ctx.env, `UPDATE posts SET bookmark_count = MAX(0, bookmark_count - 1) WHERE id = ?`, [ctx.params.id]);
    return ok(ctx, { bookmarked: false });
  }
  await execute(ctx.env, `INSERT INTO bookmarks (id, user_id, target_type, target_id, created_at) VALUES (?, ?, ?, ?, ?)`,
    [uuid(), user.id, type, ctx.params.id, nowIso()]);
  if (type === "post") await execute(ctx.env, `UPDATE posts SET bookmark_count = bookmark_count + 1 WHERE id = ?`, [ctx.params.id]);
  return ok(ctx, { bookmarked: true });
});

postRoutes.get("/bookmarks", async (ctx) => {
  const user = requireUser(ctx);
  const rows = await queryAll(ctx.env,
    `SELECT b.target_type, b.target_id, b.created_at,
            COALESCE(p.title, r.title, co.title) AS title,
            COALESCE(p.body, r.description, co.description) AS excerpt
       FROM bookmarks b
       LEFT JOIN posts p ON b.target_type = 'post' AND p.id = b.target_id
       LEFT JOIN resources r ON b.target_type = 'resource' AND r.id = b.target_id
       LEFT JOIN courses co ON b.target_type = 'course' AND co.id = b.target_id
      WHERE b.user_id = ? ORDER BY b.created_at DESC LIMIT 100`, [user.id]);
  return ok(ctx, rows);
});
