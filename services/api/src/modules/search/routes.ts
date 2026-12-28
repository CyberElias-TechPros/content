/**
 * Cross-content search.
 *
 * This is a **substring search**, not a relevance engine, and it says so in the response so no caller can
 * mistake it for ranking. FTS5 is compiled into D1 and is the next step (trigger-maintained index, `MATCH`,
 * `bm25()`), but a correct unranked search beats a broken ranked one, and it ships today.
 *
 * Two properties matter more than speed here:
 *
 * 1. **Private content must never surface.** A member searching "budget" must not see a post from a private
 *    group they are not in. The filter is `c.visibility = 'public'` on posts — deliberately not an access check
 *    per row, because a per-row check across a page of results is both slow and easy to forget in one branch.
 * 2. **User input is escaped for `LIKE`.** `%` and `_` are wildcards; a member typing `100%` or `_` would
 *    otherwise match everything, which looks like a data leak to the person who typed it.
 */
import { Router } from "../../lib/router";
import { ok } from "../../lib/response";
import { ApiError } from "../../lib/errors";
import { queryAll } from "../../lib/db";

export const searchRoutes = new Router();

/**
 * 48, not arbitrary: D1 enforces SQLite's `SQLITE_MAX_LIKE_PATTERN_LENGTH` of 50 characters on the final
 * pattern, and we wrap the term in two `%`. Measured, not assumed — 40 characters returns 200 and 50 returns
 * `LIKE or GLOB pattern too complex`. Longer input is **rejected** rather than truncated: truncating would
 * answer a different question than the one asked and never say so.
 */
const MAX_QUERY_LENGTH = 48;
const MIN_QUERY_LENGTH = 2;

/** Escapes LIKE wildcards so `%` and `_` are literal characters. */
export function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

searchRoutes.get("/search", async (ctx) => {
  const raw = (ctx.url.searchParams.get("q") ?? "").trim();
  if (raw.length < MIN_QUERY_LENGTH) {
    throw ApiError.validation("Search for at least two characters");
  }
  if (raw.length > MAX_QUERY_LENGTH) {
    throw ApiError.validation(`Search terms are limited to ${MAX_QUERY_LENGTH} characters`);
  }
  const q = raw;
  const limit = Math.min(Number(ctx.url.searchParams.get("limit") ?? 5) || 5, 10);
  const pattern = `%${escapeLike(q)}%`;

  const [posts, communities, resources, courses] = await Promise.all([
    queryAll<{ id: string; title: string | null; body: string; community_name: string; community_slug: string }>(
      ctx.env,
      `SELECT p.id, p.title, substr(p.body, 1, 200) AS body, c.name AS community_name, c.slug AS community_slug
         FROM posts p
         JOIN communities c ON c.id = p.community_id
        WHERE p.status = 'published'
          AND c.visibility = 'public'
          AND c.status = 'approved'
          AND (p.title LIKE ? ESCAPE '\\' OR p.body LIKE ? ESCAPE '\\')
        ORDER BY p.created_at DESC
        LIMIT ?`,
      [pattern, pattern, limit],
    ),
    queryAll<{ id: string; name: string; slug: string; description: string | null }>(
      ctx.env,
      `SELECT id, name, slug, description
         FROM communities
        WHERE status = 'approved' AND deleted_at IS NULL
          -- A private group's name and description are themselves private: surfacing them would tell a
          -- stranger that the group exists and what it is about, even if its posts stay hidden.
          AND visibility = 'public'
          AND (name LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')
        ORDER BY member_count DESC
        LIMIT ?`,
      [pattern, pattern, limit],
    ),
    queryAll<{ id: string; title: string; slug: string; description: string | null }>(
      ctx.env,
      `SELECT id, title, slug, description
         FROM resources
        WHERE status = 'published'
          AND (title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')
        ORDER BY created_at DESC
        LIMIT ?`,
      [pattern, pattern, limit],
    ),
    queryAll<{ id: string; title: string; slug: string; description: string | null }>(
      ctx.env,
      `SELECT id, title, slug, description
         FROM courses
        WHERE status = 'published'
          AND (title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')
        ORDER BY created_at DESC
        LIMIT ?`,
      [pattern, pattern, limit],
    ),
  ]);

  return ok(ctx, {
    query: q,
    // Honest about what this is, so the UI can say it too rather than implying relevance ranking.
    method: "substring",
    results: { posts, communities, resources, courses },
    total: posts.length + communities.length + resources.length + courses.length,
  });
}, false);
