/**
 * Cross-content search.
 *
 * All four content types are now backed by FTS5 (migrations 0018 and 0019): external-content indexes with porter
 * stemming, ranked by `bm25()`, kept current by triggers. `LIKE` remains only as a runtime fallback for a database
 * restored from a dump taken before those migrations.
 *
 * Two properties matter more than speed, and both are enforced inside the queries rather than filtered afterwards:
 *
 * 1. **Private content must never surface.** A member searching "budget" must not see a post from a private group.
 *    A post-visibility check applied after the query is one forgotten branch away from a leak, so the rule is part
 *    of every `WHERE`.
 * 2. **User input is data, not syntax.** For FTS5 every token is quoted and internal quotes doubled, so `C++`,
 *    `foo-bar` and `NEAR(a b)` are searched for rather than parsed as operators. For the `LIKE` fallback the
 *    wildcards `%` and `_` are escaped, so a member typing `100%` does not match the whole database.
 */
import { Router } from "../../lib/router";
import { ok } from "../../lib/response";
import { ApiError } from "../../lib/errors";
import { queryAll } from "../../lib/db";
import type { Env } from "../../lib/response";
import { PUBLIC_REVALIDATE } from "../../lib/httpcache";

export const searchRoutes = new Router();

/**
 * 48, not arbitrary: the `LIKE` fallback still runs against D1, which enforces SQLite's 50-character
 * `SQLITE_MAX_LIKE_PATTERN_LENGTH` on the final pattern, and the term is wrapped in two `%`. Measured, not assumed —
 * 40 characters returns 200 and 50 returns "LIKE or GLOB pattern too complex". Longer input is **rejected** rather
 * than truncated, because truncating answers a different question and never says so.
 */
const MAX_QUERY_LENGTH = 48;
const MIN_QUERY_LENGTH = 2;
const MAX_TERMS = 8;

/** Escapes LIKE wildcards so `%` and `_` are literal characters. */
export function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/**
 * Turns user input into a safe FTS5 `MATCH` expression.
 *
 * Every token is wrapped in double quotes, which makes FTS5 treat it as a phrase — and, crucially, stops it being
 * parsed as syntax. Unquoted input is a real bug source: `-`, `*`, `:`, `(`, `OR` and `NEAR` are all operators, so
 * a member searching for `C++` or `foo-bar` would otherwise get a 500 from a syntax error. Tokens are ANDed, which
 * is what a search box implies: "passkey recovery" means both words.
 */
export function toMatchQuery(input: string): string {
  const terms = input
    .split(/\s+/)
    .map((t) => t.replace(/"/g, '""'))
    .filter((t) => t.length > 0)
    .slice(0, MAX_TERMS);
  return terms.map((t) => `"${t}"`).join(" AND ");
}

interface SectionSpec {
  /** FTS table, e.g. `posts_fts`. */
  fts: string;
  /** Content table and its alias in the query, e.g. `posts` / `p`. */
  table: string;
  alias: string;
  /** Columns to select, already aliased. */
  columns: string;
  /** Extra joins required by the filter (e.g. posts need their community). */
  join?: string;
  /** The access rule. Always applied inside the query. */
  filter: string;
  /** Tie-breaker after `bm25()` so results are stable between identical scores. */
  order: string;
  /** Columns the LIKE fallback searches. */
  likeColumns: string[];
}

interface SectionResult<T> {
  items: T[];
  engine: "fts5" | "substring";
}

/**
 * Runs one section through FTS5, falling back to `LIKE` if the index is missing.
 *
 * The fallback exists for one realistic case — a database restored from a dump taken before migration 0018/0019 —
 * and it is deliberately **not silent**: the engine is reported in the response and the failure is logged. A
 * quietly degraded index that nobody notices is how "search doesn't find my post" becomes a support ticket weeks
 * later.
 */
async function runSection<T>(env: Env, spec: SectionSpec, q: string, likePattern: string, limit: number): Promise<SectionResult<T>> {
  const match = toMatchQuery(q);
  try {
    const items = await queryAll<T>(env,
      `SELECT ${spec.columns},
              snippet(${spec.fts}, 0, '', '', '…', 24) AS snippet
         FROM ${spec.fts}
         JOIN ${spec.table} ${spec.alias} ON ${spec.alias}.rowid = ${spec.fts}.rowid
         ${spec.join ?? ""}
        WHERE ${spec.fts} MATCH ?
          AND ${spec.filter}
        ORDER BY bm25(${spec.fts}), ${spec.order}
        LIMIT ?`,
      [match, limit]);
    return { items, engine: "fts5" };
  } catch (err) {
    console.error(`[search] FTS unavailable for ${spec.fts}, falling back to LIKE`, err);
    const likeWhere = spec.likeColumns
      .map((column) => `${column} LIKE ? ESCAPE '\\'`)
      .join(" OR ");
    const items = await queryAll<T>(env,
      `SELECT ${spec.columns}
         FROM ${spec.table} ${spec.alias}
         ${spec.join ?? ""}
        WHERE (${likeWhere})
          AND ${spec.filter}
        ORDER BY ${spec.order}
        LIMIT ?`,
      [...spec.likeColumns.map(() => likePattern), limit]);
    return { items, engine: "substring" };
  }
}

const SECTIONS = {
  posts: {
    fts: "posts_fts", table: "posts", alias: "p",
    columns: "p.id, p.title, p.body, c.name AS community_name, c.slug AS community_slug",
    join: "JOIN communities c ON c.id = p.community_id",
    filter: "p.status = 'published' AND c.visibility = 'public' AND c.status = 'approved'",
    order: "p.created_at DESC",
    likeColumns: ["p.title", "p.body"],
  },
  communities: {
    fts: "communities_fts", table: "communities", alias: "c",
    columns: "c.id, c.name, c.slug, c.description",
    // A private group's name and description are themselves private: surfacing them would tell a stranger the
    // group exists and what it is about, even if its posts stay hidden.
    filter: "c.status = 'approved' AND c.deleted_at IS NULL AND c.visibility = 'public'",
    order: "c.member_count DESC",
    likeColumns: ["c.name", "c.description"],
  },
  resources: {
    fts: "resources_fts", table: "resources", alias: "r",
    columns: "r.id, r.title, r.slug, r.description",
    filter: "r.status = 'published'",
    order: "r.created_at DESC",
    likeColumns: ["r.title", "r.description"],
  },
  courses: {
    fts: "courses_fts", table: "courses", alias: "co",
    columns: "co.id, co.title, co.slug, co.description",
    filter: "co.status = 'published'",
    order: "co.created_at DESC",
    likeColumns: ["co.title", "co.description"],
  },
} satisfies Record<string, SectionSpec>;

type PostHit = { id: string; title: string | null; body: string; community_name: string; community_slug: string };
type NamedHit = { id: string; title?: string; name?: string; slug: string; description: string | null };

searchRoutes.get("/search", async (ctx) => {
  const raw = (ctx.url.searchParams.get("q") ?? "").trim();
  if (raw.length < MIN_QUERY_LENGTH) {
    throw ApiError.validation("Search for at least two characters");
  }
  if (raw.length > MAX_QUERY_LENGTH) {
    throw ApiError.validation(`Search terms are limited to ${MAX_QUERY_LENGTH} characters`);
  }
  const limit = Math.min(Number(ctx.url.searchParams.get("limit") ?? 5) || 5, 10);
  const likePattern = `%${escapeLike(raw)}%`;

  const [posts, communities, resources, courses] = await Promise.all([
    runSection<PostHit>(ctx.env, SECTIONS.posts, raw, likePattern, limit),
    runSection<NamedHit>(ctx.env, SECTIONS.communities, raw, likePattern, limit),
    runSection<NamedHit>(ctx.env, SECTIONS.resources, raw, likePattern, limit),
    runSection<NamedHit>(ctx.env, SECTIONS.courses, raw, likePattern, limit),
  ]);

  const engines = [posts.engine, communities.engine, resources.engine, courses.engine];
  const engine = engines.every((e) => e === "fts5") ? "fts5" : engines.some((e) => e === "fts5") ? "mixed" : "substring";
  const total = posts.items.length + communities.items.length + resources.items.length + courses.items.length;

  return ok(ctx, {
    query: raw,
    // Which engine actually answered, so a broken index cannot masquerade as "no results" forever.
    postsEngine: posts.engine,
    engine,
    method: engine === "substring" ? "substring" : "full-text",
    results: {
      posts: posts.items,
      communities: communities.items,
      resources: resources.items,
      courses: courses.items,
    },
    total,
  }, { cache: PUBLIC_REVALIDATE });
}, false);
