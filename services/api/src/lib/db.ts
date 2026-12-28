/**
 * D1 helpers. All SQL lives in module files; this is the safe execution surface.
 * `batch` is used for atomic multi-statement writes (ledger + counter updates).
 */
import type { Env } from "./response";

export async function queryAll<T>(env: Env, sql: string, params: unknown[] = []): Promise<T[]> {
  const stmt = env.DB.prepare(sql).bind(...params);
  const res = await stmt.all<T>();
  return res.results ?? [];
}

export async function queryOne<T>(env: Env, sql: string, params: unknown[] = []): Promise<T | null> {
  const stmt = env.DB.prepare(sql).bind(...params);
  return (await stmt.first<T>()) ?? null;
}

export async function execute(env: Env, sql: string, params: unknown[] = []) {
  return env.DB.prepare(sql).bind(...params).run();
}

/**
 * Affected-row count, normalised away from D1's result shape.
 *
 * D1 reports it at `meta.changes`; libSQL/Turso reports `rowsAffected`, and node:sqlite reports
 * `changes`. Everything in this API that depends on "did that conditional UPDATE actually match a
 * row?" — recovery-code redemption, challenge consumption, moderation transitions — goes through
 * here so that swapping the engine means editing one function instead of hunting the codebase.
 */
export function changesOf(result: unknown): number {
  const r = result as { meta?: { changes?: number }; rowsAffected?: number; changes?: number } | null;
  if (!r) return 0;
  return r.meta?.changes ?? r.rowsAffected ?? r.changes ?? 0;
}

/** Run a single write and return how many rows it touched. */
export async function executeCount(env: Env, sql: string, params: unknown[] = []): Promise<number> {
  return changesOf(await execute(env, sql, params));
}

/** Atomic batch — D1 wraps this in a transaction. Use for any money/XP-moving write. */
export async function batch(env: Env, statements: { sql: string; params?: unknown[] }[]) {
  const prepared = statements.map((s) => env.DB.prepare(s.sql).bind(...(s.params ?? [])));
  return env.DB.batch(prepared);
}

/** Cursor pagination helper: keyset on (created_at, id) — never OFFSET. */
export function encodeCursor(createdAt: string, id: string): string {
  return btoa(`${createdAt}|${id}`).replace(/=+$/, "");
}

export function decodeCursor(cursor?: string): { createdAt: string; id: string } | null {
  if (!cursor) return null;
  try {
    const [createdAt, id] = atob(cursor).split("|");
    if (!createdAt || !id) return null;
    return { createdAt, id };
  } catch {
    return null;
  }
}

export function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string") return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}
