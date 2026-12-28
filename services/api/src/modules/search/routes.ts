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
import type { Env } from "../../lib/response";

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

/**
 * Turns user input into a safe FTS5 `MATCH` expression.
 *
 * Every token is wrapped in double quotes, which makes FTS5 treat it as a phrase and — crucially — stops it being
 * parsed as syntax. Unquoted input is a real bug source: `-`, `*`, `:`, `(`, `OR` and `NEAR` are all operators, so
 * a member searching for `C++` or `foo-bar` would otherwise get a 500 from a syntax error. Any double quote inside
 * a token is doubled, per FTS5's own escaping rule.
 *
 * Tokens are ANDed: "passkey recovery" finds posts containing both, which is what a search box implies.
 */
export function toMatchQuery(input: string): string {
  const terms = input
    .split(/\s+/)
    .map((t) => t.replace(/"/g, '""'))
    .filter((t) => t.length > 0)
    .slice(0, 8);
  return terms.map((t) => `"${t}"`).join(" AND ");
}


interface PostHit {
  id: string; title: string | null; body: string;
  community_name: string; community_slug: string;
}

/**
 * Posts are searched through FTS5, with a LIKE fallback.
 *
 * The fallback exists for one realistic failure: a database restored from an older dump without migration 0018.
 * Search returning slightly worse results is better than search returning a 500 — but it must never be silent,
 * which is why the engine is reported in the response and the failure is logged. A quietly degraded index that
 * nobody notices is how "search doesn't find my post" becomes a support ticket six weeks later.
 */
async function searchPosts(
  env: Env, q: string, likePattern: string, limit: number,
): Promise<{ items: PostHit[]; engine: "fts5" | "substring" }> {
  const match = toMatchQuery(q);
  try {
    // snippet() with empty markers: the client gets plain text, so nothing can be injected into the DOM and no
    // caller can mistake markup for content. Ranking is bm25(), lower is better.
    const items = await queryAll<PostHit>(env,
      `SELECT p.id, p.title,
              snippet(posts_fts, 1, '', '', '…', 24) AS body,
              c.name AS community_name, c.slug AS community_slug
         FROM posts_fts
         JOIN posts p ON p.rowid = posts_fts.rowid
         JOIN communities c ON c.id = p.community_id
        WHERE posts_fts MATCH ?
          AND p.status = 'published'
          AND c.visibility = 'public'
          AND c.status = 'approved'
        ORDER BY bm25(posts_fts)
        LIMIT ?`,
      [match, limit]);
    return { items, engine: "fts5" };
  } catch (err) {
    console.error("[search] FTS5 unavailable, falling back to substring", err);
    const items = await queryAll<PostHit>(env,
      `SELECT p.id, p.title, substr(p.body, 1, 200) AS body, c.name AS community_name, c.slug AS community_slug
         FROM posts p
         JOIN communities c ON c.id = p.community_id
        WHERE p.status = 'published'
          AND c.visibility = 'public'
          AND c.status = 'approved'
          AND (p.title LIKE ? ESCAPE '\\' OR p.body LIKE ? ESCAPE '\\')
        ORDER BY p.created_at DESC
        LIMIT ?`,
      [likePattern, likePattern, limit]);
    return { items, engine: "substring" };
  }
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
    searchPosts(ctx.env, q, pattern, limit),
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
    // Which engine actually answered. Exposed so a broken index cannot masquerade as "no results" forever.
    postsEngine: posts.engine,
    // Honest about what this is, so the UI can say it too rather than implying relevance ranking.
    method: posts.engine === "fts5" ? "full-text" : "substring",
    results: { posts: posts.items, communities, resources, courses },
    total: posts.items.length + communities.length + resources.length + courses.length,
  });
}, false);
