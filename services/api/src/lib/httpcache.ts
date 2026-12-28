/**
 * HTTP caching for public reads.
 *
 * Every response used to be `no-store`, which is correct for anything personal and wasteful for anything that is
 * not. The cost is paid twice: the bytes are re-sent on every visit, and — because there is no validator — the
 * browser cannot even ask "has this changed?" cheaply.
 *
 * The policy chosen here is deliberately the **safe** one:
 *
 *   public, max-age=0, stale-while-revalidate=30
 *
 * `max-age=0` means the browser revalidates rather than serving from cache without asking, so nobody sees a list
 * that is minutes out of date because a cache decided so. `stale-while-revalidate` lets it show the previous copy
 * *instantly* while the revalidation happens, which removes the latency cost of revalidating. And the `ETag` makes
 * that revalidation a 304 with no body — the bandwidth saving without a staleness window wider than one request.
 *
 * What is *not* used, and why:
 *   - `max-age=60` on the same endpoints: a member who has just created a community would be shown a list without
 *     it, and would reasonably file a bug.
 *   - `immutable` anywhere except content-hashed static assets (see apps/web/public/_headers).
 *   - Caching anything with a session cookie. `cacheable()` refuses it, because a shared cache in front of a
 *     personalised response is not a performance problem, it is a data leak.
 */

/** Marker key on responses that may be cached by a browser or a shared cache. */
export interface CachePolicy {
  /** True only for responses identical for every viewer. */
  public: boolean;
  /** Seconds the browser may reuse the response without revalidating. 0 = revalidate every time. */
  maxAge?: number;
  /** Seconds a stale copy may be served while revalidating in the background. */
  staleWhileRevalidate?: number;
}

export const PUBLIC_REVALIDATE: CachePolicy = { public: true, maxAge: 0, staleWhileRevalidate: 30 };

/**
 * A weak ETag over the response body.
 *
 * FNV-1a rather than SHA: this runs synchronously inside a response helper that every route calls, and the hash's
 * only job is to change when the body changes. It is explicitly weak (`W/`), which is the honest signal that two
 * responses with the same tag are equivalent, not byte-identical.
 */
export function weakEtag(body: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < body.length; i++) {
    hash ^= body.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `W/"${body.length.toString(36)}-${(hash >>> 0).toString(36)}"`;
}

/**
 * True when the client already has this exact body.
 *
 * `If-None-Match` may carry a list, and may be `*`. Both are handled rather than compared as a single string,
 * because a mismatch here means a full body is sent to someone who already had it.
 */
export function matchesIfNoneMatch(header: string | null, etag: string): boolean {
  if (!header) return false;
  if (header.trim() === "*") return true;
  return header
    .split(",")
    .map((part) => part.trim())
    .some((part) => part === etag || part === etag.replace(/^W\//, ""));
}

/** Whether a request carries a session, and therefore must never receive a shared cache. */
export function requestHasSession(req: Request): boolean {
  return req.headers.get("cookie") !== null;
}

/** Turns a policy into header values. Refuses to make a personalised response cacheable. */
export function cacheHeaders(policy: CachePolicy, hasSession: boolean): Record<string, string> {
  if (hasSession || !policy.public) {
    // `private` rather than `no-store`: the browser may keep it, a shared cache may not, and revalidation still
    // works. Anything genuinely secret carries `no-store` from the caller instead.
    return { "Cache-Control": "private, max-age=0, must-revalidate" };
  }
  const parts = ["public", `max-age=${policy.maxAge ?? 0}`];
  if (policy.staleWhileRevalidate) parts.push(`stale-while-revalidate=${policy.staleWhileRevalidate}`);
  return { "Cache-Control": parts.join(", ") };
}

interface MicrocacheEntry {
  value: unknown;
  expiresAt: number;
}

/**
 * A tiny per-isolate cache for work that is identical for every visitor.
 *
 * Scoped to the isolate, so it is a best-effort saving rather than a correctness mechanism: it shortens the tail
 * of a hot endpoint by skipping a repeat query inside the same worker instance. It is keyed explicitly and
 * invalidated explicitly on writes, because the failure mode of a microcache is a member not seeing their own
 * action take effect.
 *
 * Kept small on purpose — 200 entries — so a popular deployment cannot turn it into a memory leak.
 */
const micro = new Map<string, MicrocacheEntry>();
const MICRO_MAX = 200;

export async function cachedRead<T>(key: string, ttlMs: number, compute: () => Promise<T>): Promise<T> {
  const hit = micro.get(key);
  const now = Date.now();
  if (hit && hit.expiresAt > now) return hit.value as T;
  const value = await compute();
  if (micro.size >= MICRO_MAX) {
    // Drop the oldest insertion rather than growing without bound; Map preserves insertion order.
    const oldest = micro.keys().next();
    if (!oldest.done) micro.delete(oldest.value);
  }
  micro.set(key, { value, expiresAt: now + ttlMs });
  return value;
}

/** Invalidates every cached read whose key starts with `prefix`. Called after any write that affects it. */
export function bustReads(...prefixes: string[]): void {
  for (const key of [...micro.keys()]) {
    if (prefixes.some((p) => key.startsWith(p))) micro.delete(key);
  }
}

/** Test seam: lets a unit test start from a known-empty cache. */
export function resetMicrocache(): void {
  micro.clear();
}
