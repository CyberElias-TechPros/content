/**
 * Recovery codes: the last line of defence when a member has no passkey left and no password.
 *
 * Design notes that matter:
 *  - Codes are generated with a CSPRNG and a confusion-resistant alphabet (no I/L/O/U/0/1),
 *    grouped for humans: CS-XXXXX-XXXXX-XXXXX. 15 symbols from a 30-character alphabet
 *    is ~73 bits — not guessable, and safe to store as a plain SHA-256 hash.
 *  - Generating a new batch invalidates every unused code from previous batches.
 *  - Redeeming a code returns a scoped session (see migrations/0015). That session cannot
 *    browse, post or change settings; it exists only to install a new credential. This
 *    limits the damage if a printed code is stolen.
 */
import type { Ctx } from "../../lib/response";
import { ApiError } from "../../lib/errors";
import { batch, queryAll, queryOne } from "../../lib/db";
import { nowIso, sha256Hex, uuid } from "../../lib/crypto";

/** No I, L, O, U, 0 or 1 — these are the characters people misread when copying by hand. */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
const GROUP_LENGTH = 5;
const GROUPS = 3;
const CODES_PER_BATCH = 10;

function randomSymbol(): string {
  // Rejection sampling keeps the distribution uniform. 256 % 30 !== 0, so a naive
  // modulo would bias the first few letters.
  const limit = 256 - (256 % ALPHABET.length);
  for (;;) {
    const byte = crypto.getRandomValues(new Uint8Array(1))[0];
    if (byte < limit) return ALPHABET[byte % ALPHABET.length];
  }
}

/** Generates one code in display form, e.g. CS-7K3MQ-9XPTR-2WDHN. */
export function generateCode(): string {
  const groups: string[] = [];
  for (let g = 0; g < GROUPS; g++) {
    let group = "";
    for (let i = 0; i < GROUP_LENGTH; i++) group += randomSymbol();
    groups.push(group);
  }
  return `CS-${groups.join("-")}`;
}

/**
 * Normalises user input before hashing: uppercase, strip everything that is not a symbol.
 * Handles copied codes with spaces, lowercase, or a missing "CS-" prefix.
 */
export function normalizeCode(input: string): string {
  return input.trim().toUpperCase().replace(/[^2-9A-Z]/g, "").replace(/^CS/, "");
}

export async function hashCode(input: string): Promise<string> {
  return sha256Hex(`createsphere-recovery:${normalizeCode(input)}`);
}

export interface GeneratedCodes {
  codes: string[];
  batchId: string;
}

/** Replaces any existing batch with a fresh set. Returns the plaintext ONCE — never stored. */
export async function issueRecoveryCodes(ctx: Ctx, userId: string): Promise<GeneratedCodes> {
  const batchId = uuid();
  const now = nowIso();
  const plaintext: string[] = [];
  const statements: { sql: string; params: unknown[] }[] = [];

  // Retire the previous batch rather than deleting it: the audit trail of when codes were
  // invalidated is worth more than the rows save.
  statements.push({
    sql: `UPDATE recovery_codes SET used_at = ?, used_ip_hash = 'invalidated' WHERE user_id = ? AND used_at IS NULL`,
    params: [now, userId],
  });

  for (let i = 0; i < CODES_PER_BATCH; i++) {
    const code = generateCode();
    plaintext.push(code);
    statements.push({
      sql: `INSERT INTO recovery_codes (id, user_id, code_hash, batch_id, created_at) VALUES (?, ?, ?, ?, ?)`,
      params: [uuid(), userId, await hashCode(code), batchId, now],
    });
  }

  statements.push({
    sql: `INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, after_state, request_id, created_at)
          VALUES (?, ?, 'auth.recovery.generated', 'user', ?, ?, ?, ?)`,
    params: [uuid(), userId, userId, JSON.stringify({ batchId, count: CODES_PER_BATCH }), ctx.requestId, now],
  });

  await batch(ctx.env, statements);
  return { codes: plaintext, batchId };
}

export interface RecoveryStatus {
  unused: number;
  total: number;
  generatedAt: string | null;
}

export async function recoveryStatus(ctx: Ctx, userId: string): Promise<RecoveryStatus> {
  const row = await queryOne<{ unused: number; total: number; generated_at: string | null }>(ctx.env,
    `SELECT SUM(CASE WHEN used_at IS NULL THEN 1 ELSE 0 END) AS unused,
            COUNT(*) AS total,
            MAX(created_at) AS generated_at
       FROM recovery_codes WHERE user_id = ?`, [userId]);
  return {
    unused: row?.unused ?? 0,
    total: row?.total ?? 0,
    generatedAt: row?.generated_at ?? null,
  };
}

/**
 * Redeems a code. Fails closed on every ambiguity: unknown email, wrong code, already used,
 * and codes from a superseded batch all produce the same generic error so the endpoint
 * cannot be used to probe which accounts exist or which codes have been used.
 */
export async function redeemRecoveryCode(
  ctx: Ctx,
  input: { email: string; code: string },
): Promise<{ userId: string }> {
  const generic = ApiError.unauthenticated("That email and recovery code do not match");

  const user = await queryOne<{ id: string; account_status: string }>(ctx.env,
    `SELECT id, account_status FROM users WHERE email_normalized = ?`,
    [input.email.trim().toLowerCase()]);
  if (!user) throw generic;
  if (user.account_status === "suspended" || user.account_status === "deleted") {
    throw ApiError.forbidden("This account is suspended");
  }

  const hash = await hashCode(input.code);
  const record = await queryOne<{ id: string }>(ctx.env,
    `SELECT id FROM recovery_codes WHERE user_id = ? AND code_hash = ? AND used_at IS NULL`,
    [user.id, hash]);
  if (!record) throw generic;

  const now = nowIso();
  const ipHash = await sha256Hex(ctx.req.headers.get("CF-Connecting-IP") ?? "unknown");

  // Conditional update: two simultaneous redemptions of the same code cannot both win.
  const result = await ctx.env.DB.prepare(
    `UPDATE recovery_codes SET used_at = ?, used_ip_hash = ? WHERE id = ? AND used_at IS NULL`,
  ).bind(now, ipHash, record.id).run();
  if ((result.meta?.changes ?? 0) === 0) throw generic;

  const remaining = await recoveryStatus(ctx, user.id);

  await batch(ctx.env, [
    {
      sql: `INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, after_state, request_id, created_at)
            VALUES (?, ?, 'auth.recovery.redeemed', 'user', ?, ?, ?, ?)`,
      params: [uuid(), user.id, user.id,
        JSON.stringify({ remainingCodes: remaining.unused }), ctx.requestId, now],
    },
    {
      sql: `INSERT INTO notifications (id, user_id, type, title, body, action_url, created_at)
            VALUES (?, ?, 'system', ?, ?, '/profile', ?)`,
      params: [uuid(), user.id, "A recovery code was used",
        `A recovery code was used to access your account. ${remaining.unused} code${remaining.unused === 1 ? "" : "s"} remaining. If this was not you, contact support immediately and generate new codes.`,
        now],
    },
  ]);

  return { userId: user.id };
}

/** Ends maintenance: called once the member has installed a real credential again. */
export async function finishRecovery(ctx: Ctx, userId: string): Promise<void> {
  await batch(ctx.env, [
    {
      sql: `UPDATE sessions SET scope = 'full'
             WHERE user_id = ? AND scope = 'recovery' AND revoked_at IS NULL`,
      params: [userId],
    },
    {
      sql: `INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, request_id, created_at)
            VALUES (?, ?, 'auth.recovery.completed', 'user', ?, ?, ?)`,
      params: [uuid(), userId, userId, ctx.requestId, nowIso()],
    },
  ]);
}

export async function listUnusedCount(ctx: Ctx, userId: string): Promise<number> {
  const rows = await queryAll<{ c: number }>(ctx.env,
    `SELECT COUNT(*) AS c FROM recovery_codes WHERE user_id = ? AND used_at IS NULL`, [userId]);
  return rows[0]?.c ?? 0;
}
