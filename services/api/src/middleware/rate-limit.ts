/**
 * Distributed-ish rate limiting backed by D1 (no Redis on the free tier).
 * Fixed-window counters; deliberately cheap (one UPSERT) to stay inside D1 row limits.
 * Fallback behaviour: if the limiter itself fails, we ALLOW the request (fail-open) but log,
 * because blocking all traffic on limiter error is worse than a brief overage.
 */
import type { Ctx } from "../lib/response";
import { queryOne } from "../lib/db";
import { ApiError } from "../lib/errors";

export interface RateLimitOptions {
  key: string;
  limit: number;
  windowSeconds: number;
}

const LIMITS: Record<string, RateLimitOptions> = {
  login: { key: "auth_login", limit: 10, windowSeconds: 300 },
  register: { key: "auth_register", limit: 5, windowSeconds: 3600 },
  post: { key: "content_post", limit: 20, windowSeconds: 3600 },
  upload: { key: "media_upload", limit: 30, windowSeconds: 3600 },
  comment: { key: "content_comment", limit: 60, windowSeconds: 3600 },
  report: { key: "moderation_report", limit: 20, windowSeconds: 3600 },
  game: { key: "game_submit", limit: 20, windowSeconds: 3600 },
};

export async function enforceRateLimit(ctx: Ctx, name: keyof typeof LIMITS, subjectId: string) {
  const opts = LIMITS[name];
  const windowStart = Math.floor(Date.now() / 1000 / opts.windowSeconds) * opts.windowSeconds;
  const id = `${opts.key}:${subjectId}:${windowStart}`;
  try {
    const res = await queryOne<{ count: number }>(ctx.env,
      `INSERT INTO rate_limits (id, bucket, window_start, count)
       VALUES (?, ?, ?, 1)
       ON CONFLICT(id) DO UPDATE SET count = count + 1
       RETURNING count`,
      [id, opts.key, windowStart]);
    if (res && res.count > opts.limit) {
      const retryAfter = windowStart + opts.windowSeconds - Math.floor(Date.now() / 1000);
      throw new ApiError("RATE_LIMITED", "Too many requests. Please slow down and try again shortly.", { retryAfter });
    }
  } catch (err) {
    if (err instanceof ApiError) throw err;
    console.warn(`[${ctx.requestId}] rate limiter unavailable, failing open`, err);
  }
}
