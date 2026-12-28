/**
 * Media upload, delivery and deletion.
 *
 * Uploads are public-by-link: the id is an unguessable UUID and delivery needs no session, so images can be
 * embedded in a feed without an auth hop per image. That is a deliberate MVP trade and it has a hard
 * consequence — **do not upload media that belongs to a private group** until a signed-URL path exists.
 * Recorded in CAPACITY.md §7 and below.
 */
import { Router } from "../../lib/router";
import { ApiError } from "../../lib/errors";
import { ok } from "../../lib/response";
import { requireUser } from "../../middleware/permissions";
import { requireFlag } from "../../lib/flags";
import { enforceRateLimit } from "../../middleware/rate-limit";
import { execute, queryOne } from "../../lib/db";
import { nowIso, uuid, sha256Hex } from "../../lib/crypto";
import {
  assertStorageBudget,
  assertUploadSize,
  deleteObject,
  getObject,
  putObject,
  sniffContentType,
  storageAvailable,
  storageKey,
} from "../../lib/storage";

export const mediaRoutes = new Router();

const PURPOSES = new Set(["post", "avatar", "community", "resource", "studio"]);

interface MediaRow {
  id: string;
  owner_id: string;
  storage_key: string;
  content_type: string;
  byte_size: number;
  purpose: string;
}

/** POST /media?purpose=post — raw body upload, bytes sniffed rather than trusted. */
mediaRoutes.post("/media", async (ctx) => {
  const user = requireUser(ctx);
  if (!storageAvailable(ctx.env)) {
    throw new ApiError("FEATURE_DISABLED", "Media storage is not configured on this deployment.");
  }
  // Coarser than the byte ceiling and separate from it: the ceiling protects the quota, this protects a bad day.
  await requireFlag(ctx.env, "uploads_enabled", "Uploads are temporarily paused. Please try again shortly.");
  await enforceRateLimit(ctx, "upload", await sha256Hex(`media:${user.id}`));

  const purpose = ctx.url.searchParams.get("purpose") ?? "post";
  if (!PURPOSES.has(purpose)) throw ApiError.validation("Unknown upload purpose.");

  const buffer = await ctx.req.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  assertUploadSize(bytes);

  const sniffed = sniffContentType(bytes);
  if (!sniffed) {
    throw ApiError.validation(
      "That file type is not supported. Upload a JPEG, PNG, GIF, WebP, AVIF image or a PDF.",
    );
  }

  await assertStorageBudget(ctx.env, user.id, bytes.length);

  const id = uuid();
  const key = storageKey(user.id, id, sniffed.extension);
  await putObject(ctx.env, key, bytes, sniffed.contentType);

  await execute(ctx.env,
    `INSERT INTO media_objects
       (id, owner_id, storage_key, content_type, byte_size, purpose, original_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, user.id, key, sniffed.contentType, bytes.length, purpose,
      ctx.req.headers.get("X-File-Name")?.slice(0, 200) ?? null, nowIso()]);

  return ok(ctx, {
    id,
    url: `/api/v1/media/${id}`,
    contentType: sniffed.contentType,
    byteSize: bytes.length,
    purpose,
  }, { status: 201 });
});

/** GET /media/:id — public, immutable, long-cached. Costs one Worker request per cache miss. */
mediaRoutes.get("/media/:id", async (ctx) => {
  const row = await queryOne<MediaRow>(ctx.env,
    `SELECT id, owner_id, storage_key, content_type, byte_size, purpose
       FROM media_objects WHERE id = ? AND deleted_at IS NULL`, [ctx.params.id]);
  if (!row) throw ApiError.notFound("Media not found");

  const object = await getObject(ctx.env, row.storage_key);
  if (!object) throw ApiError.notFound("Media not found");

  return new Response(object.body, {
    status: 200,
    headers: {
      "Content-Type": object.contentType,
      "Content-Length": String(object.body.byteLength),
      // Immutable: the bytes behind an id never change, so the browser never needs to revalidate.
      "Cache-Control": "public, max-age=31536000, immutable",
      ETag: `"${row.id}"`,
      "Access-Control-Allow-Origin": ctx.env.CORS_ORIGIN,
      "X-Content-Type-Options": "nosniff",
      // Belt and braces: even if a content type slipped through, never render it as a document.
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}, false);

/** DELETE /media/:id — owner or admin. Soft-deletes the row, removes the bytes. */
mediaRoutes.delete("/media/:id", async (ctx) => {
  const user = requireUser(ctx);
  const row = await queryOne<MediaRow>(ctx.env,
    `SELECT id, owner_id, storage_key, content_type, byte_size, purpose
       FROM media_objects WHERE id = ? AND deleted_at IS NULL`, [ctx.params.id]);
  if (!row) throw ApiError.notFound("Media not found");

  if (row.owner_id !== user.id && user.role !== "admin") {
    throw ApiError.forbidden("You can only delete your own uploads.");
  }

  await deleteObject(ctx.env, row.storage_key);
  await execute(ctx.env, `UPDATE media_objects SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL`,
    [nowIso(), row.id]);
  return new Response(null, { status: 204, headers: { "Access-Control-Allow-Origin": ctx.env.CORS_ORIGIN } });
});

/** GET /media/me/usage — how much of the member's allowance is in use. */
mediaRoutes.get("/media/me/usage", async (ctx) => {
  const user = requireUser(ctx);
  const row = await queryOne<{ used: number | null; count: number }>(ctx.env,
    `SELECT SUM(byte_size) AS used, COUNT(*) AS count
       FROM media_objects WHERE owner_id = ? AND deleted_at IS NULL`, [user.id]);
  return ok(ctx, {
    usedBytes: row?.used ?? 0,
    objectCount: row?.count ?? 0,
    storageConfigured: storageAvailable(ctx.env),
  });
});
