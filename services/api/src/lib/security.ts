/**
 * Response hardening and request-size limits.
 *
 * Two separate concerns that share one property: they must be enforced centrally, in the Worker entry point,
 * because a per-route implementation is a rule that will eventually be forgotten by one route.
 *
 * ## Why these headers
 *
 * - `X-Frame-Options: DENY` and `frame-ancestors 'none'` stop the app being framed for clickjacking. Both are
 *   sent because the CSP directive is the modern control and the header is the one every old browser honours.
 * - `X-Content-Type-Options: nosniff` stops a response being reinterpreted as a different type. We already
 *   sniff uploads by magic bytes; this stops a *browser* disagreeing with the server about what it received.
 * - `Referrer-Policy` keeps full URLs (which contain ids) out of third-party referer headers.
 * - `Permissions-Policy` denies camera, microphone and geolocation. The app uses none of them, so the safest
 *   setting is the one that cannot be turned on by a compromised dependency.
 * - **HSTS is production-only.** Sending it from a local HTTP Worker would be meaningless at best and would
 *   lock a developer's browser to HTTPS for localhost at worst.
 * - The API's CSP is deliberately strict (`default-src 'none'`) because this origin only ever returns JSON or
 *   media bytes. It should never render a document.
 *
 * ## Why a body cap
 *
 * Every byte of a request is read inside a Worker with a 10 ms CPU budget on the free plan. An unbounded JSON
 * body is a cheap way to make us do expensive work, and `request.json()` will happily parse until it runs out
 * of memory. A `Content-Length` check is the cheap first line of defence; the content-type guard already
 * refuses form encodings, so a chunked body without a length is refused before it is read.
 */

import type { Env } from "./response";

/** Default cap for JSON endpoints. Far above any legitimate payload we define. */
export const MAX_JSON_BYTES = 64 * 1024;

/** Upload routes get a larger budget, matching the 5 MB media limit plus multipart-free headroom. */
export const MAX_UPLOAD_BYTES = 6 * 1024 * 1024;

/** Routes allowed to carry a body larger than MAX_JSON_BYTES. */
const LARGE_BODY_ROUTES = new Set(["POST /media"]);

export interface SecurityHeaderOptions {
  /** Set true only when served over HTTPS on a stable host; defaults to production only. */
  hsts?: boolean;
}

export function securityHeaders(env: Env, opts: SecurityHeaderOptions = {}): Record<string, string> {
  const hsts = opts.hsts ?? env.ENVIRONMENT === "production";
  const headers: Record<string, string> = {
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
    // This origin returns JSON and media bytes. It must never be treated as a document.
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  };
  if (hsts) {
    headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains";
  }
  return headers;
}

/**
 * Adds the security headers to a response without disturbing what the handler set.
 *
 * Headers are overwritten deliberately: a handler that sets its own `X-Frame-Options` is either wrong or
 * special-cased, and both cases are better resolved here than in fifteen files.
 */
export function withSecurityHeaders(response: Response, env: Env): Response {
  const secured = new Response(response.body, response);
  const headers = securityHeaders(env);

  for (const [key, value] of Object.entries(headers)) {
    if (key === "Content-Security-Policy") continue;
    secured.headers.set(key, value);
  }

  /*
   * CSP is the one header a handler may legitimately own, because a specific route can be *stricter* than the
   * default and nothing here can know better. Media delivery sets `default-src 'none'; sandbox` so a downloaded
   * file can never be rendered as a document — overwriting that with the generic policy would silently weaken it.
   * So: keep a handler's policy and guarantee only the directive that matters everywhere.
   */
  const handlerCsp = secured.headers.get("Content-Security-Policy");
  if (handlerCsp) {
    if (!/frame-ancestors/i.test(handlerCsp)) {
      secured.headers.set("Content-Security-Policy", `${handlerCsp}; frame-ancestors 'none'`);
    }
  } else {
    secured.headers.set("Content-Security-Policy", headers["Content-Security-Policy"]);
  }

  return secured;
}

export class PayloadTooLargeError extends Error {
  readonly limit: number;
  constructor(limit: number) {
    super(`Request body exceeds the ${Math.round(limit / 1024)} KB limit`);
    this.name = "PayloadTooLargeError";
    this.limit = limit;
  }
}

/**
 * Rejects an oversized body *before* any handler reads it.
 *
 * A missing `Content-Length` is not an error: browsers send it for our JSON calls, and a chunked upload
 * without one is still bounded by the media route's own byte check after the read.
 */
export function assertBodyWithinLimit(request: Request, path: string): void {
  const method = request.method.toUpperCase();
  if (!["POST", "PATCH", "PUT"].includes(method)) return;

  const limit = LARGE_BODY_ROUTES.has(`${method} ${path}`) ? MAX_UPLOAD_BYTES : MAX_JSON_BYTES;
  const declared = request.headers.get("Content-Length");
  if (declared === null) return;

  const length = Number(declared);
  // A non-numeric or negative Content-Length is a malformed request, not something to guess about.
  if (!Number.isFinite(length) || length < 0) throw new PayloadTooLargeError(limit);
  if (length > limit) throw new PayloadTooLargeError(limit);
}
