/**
 * D1 helpers. All SQL lives in module files; this is the safe execution surface.
 * `batch` is used for atomic multi-statement writes (ledger + counter updates).
 */
import type { Env } from "./response";

/**
 * Lightweight statement counters.
 *
 * The capacity model in `docs/CAPACITY.md` says ~2,500 daily active members fit in D1's 100,000 rows-written
 * allowance, and that figure is an **estimate derived from ~40 writes per member-day**. This is how that estimate
 * becomes a measurement: every statement goes through this file, so counting here counts everything.
 *
 * Read the numbers honestly:
 *  - They are **per isolate**. Workers are short-lived and there are many of them, so this is a sample, not a
 *    total. Use it to size one request ("this action costs 4 writes"), not to audit the month.
 *  - It counts **statements**, not rows. A batch of three writes increments by three. That is the right proxy for
 *    the thing we control — how many statements an action issues — while accepting it is not D1's own metric.
 *  - It costs one integer increment per query, which is why it is always on rather than a debug flag.
 */
const stats = {
  since: Date.now(),
  statements: 0,
  reads: 0,
  writes: 0,
  batches: 0,
};

const WRITE_PREFIX = /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i;

function count(sql: string, statements = 1): void {
  stats.statements += statements;
  if (WRITE_PREFIX.test(sql)) stats.writes += statements;
  else stats.reads += statements;
}

export function dbStats() {
  return {
    ...stats,
    uptimeSeconds: Math.round((Date.now() - stats.since) / 1000),
    note: "Per-isolate counters: a sample of one running instance, not a billing total.",
  };
}

export async function queryAll<T>(env: Env, sql: string, params: unknown[] = []): Promise<T[]> {
  count(sql);
  const stmt = env.DB.prepare(sql).bind(...params);
  const res = await stmt.all<T>();
  return res.results ?? [];
}

export async function queryOne<T>(env: Env, sql: string, params: unknown[] = []): Promise<T | null> {
  count(sql);
  const stmt = env.DB.prepare(sql).bind(...params);
  return (await stmt.first<T>()) ?? null;
}

export async function execute(env: Env, sql: string, params: unknown[] = []) {
  count(sql);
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
  stats.batches += 1;
  for (const statement of statements) count(statement.sql);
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
