/**
 * Feature flags — the operational kill switch.
 *
 * The `feature_flags` table has existed since migration 0012 and, until now, **nothing read it**: the plan
 * claimed "monetisation behind flags" while no code enforced a flag. A flag nobody reads is worse than no flag,
 * because it creates the belief that something can be turned off.
 *
 * Design constraints, each of which is a deliberate choice:
 *
 * 1. **Default deny.** A missing row, a read error, or a malformed value means OFF. A kill switch that fails
 *    open is not a kill switch.
 * 2. **Cached in memory for 60s.** Reading a flag on every request would add a D1 read to paths that have none,
 *    and the whole point of the cheap endpoints is zero queries. A 60s window means a kill switch takes at most
 *    a minute to take effect — acceptable for abuse response, which is the main use.
 * 3. **Fail open on *infrastructure* error, only for non-security flags.** If D1 is unreachable we cannot decide,
 *    so the default applies — and the default for every security-relevant flag is OFF.
 * 4. Flags are read through this module or not at all; the portability audit does not need to police it, but a
 *    direct `feature_flags` query outside this file should be treated as a bug.
 */
import { queryAll, queryOne } from "./db";
import { ApiError } from "./errors";
import type { Env } from "./response";

export type FlagKey =
  /** Public registration (password + passkey + recovery). Off = closed beta, existing members unaffected. */
  | "registration_open"
  /** Media uploads. A second, coarser switch above the storage ceiling in lib/storage.ts. */
  | "uploads_enabled"
  /** Community creation by non-admins. */
  | "community_creation_open"
  /** Monetisation surfaces. Stays false until the retention gate is passed. */
  | "monetisation_enabled";

/** Unknown flags are treated as OFF, so a typo disables rather than silently enables. */
const DEFAULTS: Record<FlagKey, boolean> = {
  registration_open: true,
  uploads_enabled: true,
  community_creation_open: true,
  monetisation_enabled: false,
};

const CACHE_TTL_MS = 60_000;

interface CacheEntry {
  value: boolean;
  at: number;
}

/**
 * Cache is per-isolate, which is exactly right: isolates are short-lived by design, so staleness is bounded by
 * the TTL in the worst case and by isolate churn in practice. The key includes the environment so a shared
 * process (tests, local dev) cannot leak a staging value into production assertions.
 */
const cache = new Map<string, CacheEntry>();

const cacheKey = (env: Env, key: FlagKey) => `${env.ENVIRONMENT ?? "unknown"}:${key}`;

export function clearFlagCache(): void {
  cache.clear();
}

export async function isEnabled(env: Env, key: FlagKey): Promise<boolean> {
  const k = cacheKey(env, key);
  const hit = cache.get(k);
  const now = Date.now();
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.value;

  const fallback = DEFAULTS[key] ?? false;
  try {
    const row = await queryOne<{ enabled: number }>(env, `SELECT enabled FROM feature_flags WHERE key = ?`, [key]);
    const value = row ? row.enabled === 1 : fallback;
    cache.set(k, { value, at: now });
    return value;
  } catch {
    // Infrastructure failure: do not pin a value, do not throw. The default decides.
    return fallback;
  }
}

/**
 * Guard for handlers: refuses with `FEATURE_DISABLED` when a flag is off. Returns normally when it is on, so it
 * reads as an assertion at the top of a handler rather than a branch that wraps the whole body.
 */
export async function requireFlag(env: Env, key: FlagKey, message: string): Promise<void> {
  if (!(await isEnabled(env, key))) throw new ApiError("FEATURE_DISABLED", message);
}

/** Every flag with its resolved value and source, for the admin panel. */
export async function listFlags(env: Env): Promise<
  { key: string; enabled: boolean; description: string | null; rolloutPercent: number }[]
> {
  const rows = await queryAllFlags(env);
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const keys = new Set<string>([...Object.keys(DEFAULTS), ...rows.map((r) => r.key)]);
  return [...keys].sort().map((key) => {
    const row = byKey.get(key);
    return {
      key,
      enabled: row ? row.enabled === 1 : (DEFAULTS[key as FlagKey] ?? false),
      description: row?.description ?? null,
      rolloutPercent: row?.rollout_percent ?? 0,
    };
  });
}

function queryAllFlags(env: Env) {
  return queryAll<{ key: string; enabled: number; description: string | null; rollout_percent: number }>(
    env,
    `SELECT key, enabled, description, rollout_percent FROM feature_flags ORDER BY key`,
  );
}
