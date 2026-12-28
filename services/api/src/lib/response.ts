/**
 * Response envelope helpers. Every response carries a requestId for support/debugging.
 */
import { ApiError } from "./errors";

export interface Env {
  DB: D1Database;
  MEDIA: R2Bucket;
  ENVIRONMENT: string;
  CORS_ORIGIN: string;
  SESSION_SECRET: string;
  /** WebAuthn relying party. Must match the deployed domain exactly or passkeys will fail. */
  WEBAUTHN_RP_ID?: string;
  WEBAUTHN_RP_NAME?: string;
  WEBAUTHN_ORIGIN?: string;
  WEBAUTHN_EXTRA_ORIGINS?: string;
  /** R2 has no spending cap, so the ceiling is enforced in code (CAPACITY.md §7). */
  STORAGE_CEILING_BYTES?: string;
  MEMBER_STORAGE_CEILING_BYTES?: string;
}

export type Ctx = {
  req: Request;
  env: Env;
  requestId: string;
  url: URL;
  params: Record<string, string>;
  user: { id: string; role: string; username: string } | null;
  session: { id: string; userId: string; scope: "full" | "recovery" } | null;
};

const jsonHeaders = (origin: string) => ({
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "Access-Control-Allow-Origin": origin,
  "Access-Control-Allow-Credentials": "true",
  "Access-Control-Allow-Headers": "Content-Type, Idempotency-Key, X-Request-Id",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, PUT, DELETE, OPTIONS",
  Vary: "Origin",
});

export function ok<T>(
  ctx: Ctx,
  data: T,
  init?: { status?: number; nextCursor?: string; hasMore?: boolean; headers?: Record<string, string> },
) {
  const meta: Record<string, unknown> = { requestId: ctx.requestId };
  if (init?.nextCursor) meta.nextCursor = init.nextCursor;
  if (init?.hasMore !== undefined) meta.hasMore = init.hasMore;
  return new Response(JSON.stringify({ data, meta }), {
    status: init?.status ?? 200,
    headers: { ...jsonHeaders(ctx.env.CORS_ORIGIN), ...(init?.headers ?? {}) },
  });
}

export function fail(ctx: Ctx, err: unknown) {
  const isApi = err instanceof ApiError;
  const status = isApi ? err.status : 500;
  const code = isApi ? err.code : "INTERNAL";
  const message = isApi ? err.message : "Something went wrong. Please try again.";
  if (!isApi) console.error(`[${ctx.requestId}] unhandled`, err);
  return new Response(
    JSON.stringify({
      error: {
        code,
        message,
        requestId: ctx.requestId,
        ...(isApi && err.details ? { details: err.details } : {}),
      },
    }),
    { status, headers: jsonHeaders(ctx.env.CORS_ORIGIN) },
  );
}

export function preflight(ctx: Ctx) {
  return new Response(null, { status: 204, headers: jsonHeaders(ctx.env.CORS_ORIGIN) });
}
