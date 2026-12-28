/**
 * Auth middleware — reads opaque HttpOnly session cookie, validates against DB.
 * Never trusts a client-supplied user id. Sessions are revocable server-side.
 */
import type { Ctx } from "../lib/response";
import { sha256Hex } from "../lib/crypto";
import { queryOne } from "../lib/db";

export const SESSION_COOKIE = "cs_session";

export function readCookie(req: Request, name: string): string | null {
  const header = req.headers.get("Cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

export function sessionCookie(token: string, maxAgeSeconds = 60 * 60 * 24 * 30): string {
  // SameSite=Lax + HttpOnly + Secure. No JS access, CSRF-resistant for state-changing POSTs
  // (additionally all mutations require JSON content-type, which blocks simple form CSRF).
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

export function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export async function authenticate(ctx: Ctx): Promise<void> {
  const token = readCookie(ctx.req, SESSION_COOKIE) ?? ctx.req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return;
  const tokenHash = await sha256Hex(token);
  const row = await queryOne<{
    id: string; user_id: string; account_status: string; role: string; username: string;
    expires_at: string; scope: string;
  }>(
    ctx.env,
    `SELECT s.id, s.user_id, s.expires_at, s.scope, u.account_status, u.role, u.username
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.revoked_at IS NULL`,
    [tokenHash],
  );
  if (!row) return;
  if (new Date(row.expires_at).getTime() < Date.now()) return;
  if (row.account_status === "suspended" || row.account_status === "deleted") return;
  ctx.session = { id: row.id, userId: row.user_id, scope: row.scope === "recovery" ? "recovery" : "full" };
  ctx.user = { id: row.user_id, role: row.role, username: row.username };
}
