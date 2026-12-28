/**
 * Admin operations: feature flags and the pending-content queue.
 *
 * Kept together because both are "things an operator must be able to do at 2am without a deploy". They are also
 * the two screens whose absence made previous claims untrue:
 *
 *  - the flag table existed with nothing reading it (now lib/flags.ts enforces it and this exposes the switch)
 *  - posts entered `pending_review` with no screen or endpoint for anyone to clear them, so a new member's first
 *    post would silently vanish into a queue nobody could open. That is a retention problem disguised as a
 *    moderation problem.
 *
 * Every mutation writes an audit_logs row. Changing a flag is a privileged act and must be attributable.
 */
import { Router } from "../../lib/router";
import { ok } from "../../lib/response";
import { ApiError } from "../../lib/errors";
import { requireAdmin } from "../../middleware/permissions";
import { dbStats, execute, queryAll, queryOne } from "../../lib/db";
import { nowIso, uuid } from "../../lib/crypto";
import { clearFlagCache, listFlags, type FlagKey } from "../../lib/flags";

export const adminRoutes = new Router();

/** Flags that exist. Rejecting unknown keys keeps the API from becoming a key-value store. */
const KNOWN_FLAGS = new Set<FlagKey>([
  "registration_open",
  "uploads_enabled",
  "community_creation_open",
  "monetisation_enabled",
]);

/**
 * Database statement counters, so the capacity model can be checked against reality.
 *
 * `docs/CAPACITY.md` estimates ~40 writes per member-day and derives a ~2,500 DAU ceiling from it. That estimate
 * was never measured. This endpoint makes one action measurable: hit it, do the thing, hit it again, subtract.
 */
adminRoutes.get("/admin/diagnostics", async (ctx) => {
  requireAdmin(ctx);
  return ok(ctx, {
    database: dbStats(),
    environment: ctx.env.ENVIRONMENT,
    storageCeilingBytes: Number(ctx.env.STORAGE_CEILING_BYTES ?? 8 * 1024 * 1024 * 1024),
    memberCeilingBytes: Number(ctx.env.MEMBER_STORAGE_CEILING_BYTES ?? 100 * 1024 * 1024),
  });
});

adminRoutes.get("/admin/flags", async (ctx) => {
  requireAdmin(ctx);
  // Bare array, like every other list endpoint: the client unwraps `data` and pages read `.length`.
  return ok(ctx, await listFlags(ctx.env));
});

/**
 * Toggle a flag. Body: { enabled: boolean }.
 *
 * The cache is cleared immediately after a write so the switch is effective on this isolate at once; other
 * isolates converge within the 60s TTL documented in lib/flags.ts.
 */
adminRoutes.patch("/admin/flags/:key", async (ctx) => {
  const admin = requireAdmin(ctx);
  const key = ctx.params.key as FlagKey;
  if (!KNOWN_FLAGS.has(key)) throw ApiError.notFound(`Unknown flag: ${key}`);

  // Read the body defensively: this is a two-field endpoint and a malformed body should be a 400, not a 500.
  let body: unknown;
  try {
    body = await ctx.req.json();
  } catch {
    throw ApiError.validation("Body must be JSON: { enabled: boolean }");
  }
  const enabled = (body as { enabled?: unknown })?.enabled;
  if (typeof enabled !== "boolean") throw ApiError.validation("`enabled` must be true or false");

  const existing = await queryOne<{ enabled: number }>(ctx.env,
    `SELECT enabled FROM feature_flags WHERE key = ?`, [key]);
  const before = existing?.enabled === 1;
  const now = nowIso();

  if (existing) {
    await execute(ctx.env, `UPDATE feature_flags SET enabled = ?, updated_at = ? WHERE key = ?`,
      [enabled ? 1 : 0, now, key]);
  } else {
    // Defensive: migration 0017 seeds these, but an environment restored from an older dump may lack a row.
    await execute(ctx.env,
      `INSERT INTO feature_flags (key, description, enabled, updated_at) VALUES (?, NULL, ?, ?)`,
      [key, enabled ? 1 : 0, now]);
  }

  await execute(ctx.env,
    `INSERT INTO audit_logs (id, actor_id, actor_role, action, entity_type, entity_id, before_state, after_state, request_id, created_at)
     VALUES (lower(hex(randomblob(16))), ?, ?, 'flag.toggled', 'feature_flag', ?, ?, ?, ?, ?)`,
    [admin.id, admin.role, key, JSON.stringify({ enabled: before }), JSON.stringify({ enabled }), ctx.requestId, now]);

  clearFlagCache();
  return ok(ctx, { key, enabled });
});

/**
 * The queue that had no door.
 *
 * Returns pending posts with the author and community attached, because a moderator deciding on content without
 * knowing who wrote it and where it was posted is deciding blind.
 */
/**
 * How much is waiting for review, in one number.
 *
 * Added because the queue existed but nothing announced it: a moderator had to *remember* to open the admin page.
 * With no badge, a week-old report looks the same as a quiet morning, and the community's first impression of a
 * new post is silence. One cheap read, so it can poll.
 */
adminRoutes.get("/admin/queue", async (ctx) => {
  await requireAdmin(ctx);
  const row = await queryOne<{ posts: number; communities: number; resources: number }>(ctx.env,
    `SELECT
       (SELECT COUNT(*) FROM posts
         WHERE status = 'pending_review')                                                 AS posts,
       (SELECT COUNT(*) FROM communities
         WHERE status = 'pending_review' AND deleted_at IS NULL)                          AS communities,
       (SELECT COUNT(*) FROM resources
         WHERE status = 'pending_review')                                                 AS resources`);
  const posts = row?.posts ?? 0;
  const communities = row?.communities ?? 0;
  const resources = row?.resources ?? 0;
  return ok(ctx, {
    posts,
    communities,
    resources,
    total: posts + communities + resources,
    // Oldest first matters: the person who waited longest is the one about to give up.
    oldestWaitingSince: (await queryOne<{ at: string | null }>(ctx.env,
      // Posts have no deleted_at: removal is a status, not a soft delete. The audit caught this before the API did.
      `SELECT MIN(created_at) AS at FROM posts WHERE status = 'pending_review'`))?.at ?? null,
  });
}, false);

adminRoutes.get("/admin/posts/pending", async (ctx) => {
  requireAdmin(ctx);
  const limit = Math.min(Number(ctx.url.searchParams.get("limit") ?? 25) || 25, 50);

  const rows = await queryAll<{
    id: string; title: string | null; body: string; created_at: string;
    author_id: string; username: string; community_id: string; community_name: string; community_slug: string;
  }>(ctx.env,
    `SELECT p.id, p.title, p.body, p.created_at,
            p.author_id, u.username,
            p.community_id, c.name AS community_name, c.slug AS community_slug
       FROM posts p
       JOIN users u ON u.id = p.author_id
       JOIN communities c ON c.id = p.community_id
      WHERE p.status = 'pending_review'
      ORDER BY p.created_at ASC
      LIMIT ?`, [limit]);

  return ok(ctx, rows);
});

/**
 * Approve or reject one pending post.
 *
 * Both outcomes are auditable and reversible-by-record: rejection keeps the row (soft status) so an appeal can be
 * judged against what was actually written, rather than a deletion.
 */
adminRoutes.post("/admin/posts/:id/review", async (ctx) => {
  const admin = requireAdmin(ctx);

  let body: unknown;
  try {
    body = await ctx.req.json();
  } catch {
    throw ApiError.validation("Body must be JSON: { decision: 'approve' | 'reject', reason?: string }");
  }
  const decision = (body as { decision?: unknown })?.decision;
  const reason = (body as { reason?: unknown })?.reason;
  if (decision !== "approve" && decision !== "reject") {
    throw ApiError.validation("`decision` must be 'approve' or 'reject'");
  }
  if (reason !== undefined && typeof reason !== "string") throw ApiError.validation("`reason` must be a string");

  const post = await queryOne<{ id: string; author_id: string; status: string; community_id: string; community_slug: string; community_name: string }>(ctx.env,
    `SELECT p.id, p.author_id, p.status, p.community_id, c.slug AS community_slug, c.name AS community_name
       FROM posts p JOIN communities c ON c.id = p.community_id
      WHERE p.id = ?`, [ctx.params.id]);
  if (!post) throw ApiError.notFound("Post not found");
  // Reviewing a published post is not a no-op we should silently allow: it would bypass the report flow.
  if (post.status !== "pending_review") {
    throw new ApiError("CONFLICT", `Post is '${post.status}', not awaiting review`);
  }

  /*
   * A rejection becomes 'removed', not a new 'rejected' state: `posts.status` is constrained by a CHECK from
   * migration 0003 to draft | pending_review | published | removed, and SQLite cannot widen a CHECK without
   * rebuilding the table. Inventing a value the constraint forbids would fail at write time in production while
   * passing every mock. The distinction between "rejected at review" and "removed later" lives in the audit log,
   * which is where an appeal would be judged anyway.
   */
  const nextStatus = decision === "approve" ? "published" : "removed";
  const now = nowIso();

  await execute(ctx.env, `UPDATE posts SET status = ?, updated_at = ? WHERE id = ?`, [nextStatus, now, post.id]);
  await execute(ctx.env,
    `INSERT INTO audit_logs (id, actor_id, actor_role, action, entity_type, entity_id, after_state, request_id, created_at)
     VALUES (lower(hex(randomblob(16))), ?, ?, 'post.reviewed', 'post', ?, ?, ?, ?)`,
    [admin.id, admin.role, post.id,
      JSON.stringify({ from: post.status, to: nextStatus, reason: reason ?? null }), ctx.requestId, now]);

  /*
   * Tell the author what happened.
   *
   * Without this, the approval queue's honest failure mode is silence: the member pressed Publish, saw "submitted
   * for review", and then nothing — ever. Silence reads as rejection, and a first-time poster who is rejected
   * without being told does not come back to try again.
   *
   * The rejection links to the community, not the post, because a removed post 404s for everyone including its
   * author — sending them to a dead link would be worse than saying nothing. `dedupe_key` makes a re-review of the
   * same post idempotent.
   */
  const approved = decision === "approve";
  const rejectionReason = typeof reason === "string" && reason.trim().length > 0 ? reason.trim().slice(0, 200) : null;
  if (post.author_id !== admin.id) {
    await execute(ctx.env,
      // INSERT OR IGNORE, not ON CONFLICT(dedupe_key): the uniqueness lives in a *partial* index, and naming a
      // bare column as the conflict target does not match it.
      `INSERT OR IGNORE INTO notifications (id, user_id, type, title, body, action_url, actor_id, entity_type, entity_id, dedupe_key, created_at)
       VALUES (?, ?, 'moderation', ?, ?, ?, ?, 'post', ?, ?, ?)`,
      [
        uuid(), post.author_id,
        approved ? `Your post is live in ${post.community_name}` : `Your post in ${post.community_name} was not published`,
        approved
          ? "A moderator approved it. Replies and reactions will start arriving."
          : rejectionReason ?? "A moderator asked for changes before it can go live. You are welcome to edit and post again.",
        approved ? `/post/${post.id}` : `/c/${post.community_slug}`,
        admin.id, post.id, `review:post:${post.id}`, now,
      ]);
  }

  return ok(ctx, { id: post.id, status: nextStatus, authorNotified: post.author_id !== admin.id });
});
