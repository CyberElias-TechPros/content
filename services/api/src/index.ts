/**
 * CreateSphere API entry point (Cloudflare Worker).
 * Modular monolith: every domain is a Router mounted below. One deploy, one DB, clear seams.
 *
 * Cost posture ($0):
 *  - No external SaaS calls on any request path.
 *  - Media served from R2; puzzles generated client-side.
 *  - Quota protection: catch D1 errors and degrade to a clear 503 with retry guidance.
 */
import { fail, ok, preflight, type Ctx, type Env } from "./lib/response";
import { cachedRead, PUBLIC_REVALIDATE } from "./lib/httpcache";
import { ApiError } from "./lib/errors";
import { Router } from "./lib/router";
import { queryOne } from "./lib/db";
import { authenticate } from "./middleware/auth";
import { authRoutes } from "./modules/auth/routes";
import { webauthnRoutes } from "./modules/auth/webauthn-routes";
import { recoveryRoutes } from "./modules/auth/recovery-routes";
import { mediaRoutes } from "./modules/media/routes";
import { userRoutes } from "./modules/users/routes";
import { communityRoutes } from "./modules/communities/routes";
import { postRoutes } from "./modules/posts/routes";
import { learningRoutes } from "./modules/learning/routes";
import { studioRoutes } from "./modules/studio/routes";
import { gameRoutes } from "./modules/games/routes";
import { resourceRoutes } from "./modules/resources/routes";
import { rewardsRoutes } from "./modules/rewards/routes";
import { notificationRoutes } from "./modules/notifications/routes";
import { moderationRoutes } from "./modules/moderation/routes";
import { analyticsRoutes } from "./modules/analytics/routes";
import { adminRoutes } from "./modules/admin/routes";
import { searchRoutes } from "./modules/search/routes";
import { assertBodyWithinLimit, PayloadTooLargeError, withSecurityHeaders } from "./lib/security";

export type { Env };

/**
 * The complete allow-list for a recovery-scoped session. Everything else is refused,
 * including reads — a stolen recovery session must not be able to browse the account.
 */
/**
 * Routes that accept raw binary bodies instead of JSON.
 *
 * The JSON requirement below is a CSRF defence: HTML forms can only send `application/x-www-form-urlencoded`,
 * `multipart/form-data` or `text/plain` cross-origin without a preflight. Media submission is a real case
 * where a body is not JSON, so the rule is relaxed for exactly these routes **and only for content types that
 * still force a CORS preflight** — the simple form-submittable types stay forbidden everywhere.
 */
const BINARY_UPLOAD_ROUTES = new Set(["POST /media"]);
const CSRF_SIMPLE_TYPES = ["application/x-www-form-urlencoded", "multipart/form-data", "text/plain"];

const RECOVERY_ALLOWED = new Set([
  "GET /auth/me",
  "POST /auth/logout",
  "GET /auth/webauthn/credentials",
  "POST /auth/webauthn/register/options",
  "POST /auth/webauthn/register/verify",
  "POST /auth/password",
  "GET /auth/recovery/status",
]);

const api = new Router();

// Compose the modular monolith: one deploy, one DB, explicit domain seams.
api
  .absorb(authRoutes)
  .absorb(webauthnRoutes)
  .absorb(recoveryRoutes)
  .absorb(userRoutes)
  .absorb(communityRoutes)
  .absorb(postRoutes)
  .absorb(learningRoutes)
  .absorb(studioRoutes)
  .absorb(gameRoutes)
  .absorb(resourceRoutes)
  .absorb(rewardsRoutes)
  .absorb(notificationRoutes)
  .absorb(moderationRoutes)
  .absorb(analyticsRoutes)
  .absorb(mediaRoutes)
  .absorb(adminRoutes)
  .absorb(searchRoutes);

/**
 * Liveness vs readiness, deliberately split.
 *
 * `/health` never touches the database. That is a hard rule, not a preference: an uptime monitor
 * polling a DB-touching health endpoint every 5 minutes will keep a scale-to-zero database awake
 * forever. On an engine that bills compute time that exhausts the free quota and suspends the
 * project mid-month; on D1 it wastes row reads. Keeping the edge probe dumb means the monitoring
 * strategy in ZERO_COST_STACK.md §5 stays compatible with any database we could migrate to.
 *
 * Deep checks are opt-in (?deep=1) and must be polled at low frequency — see CAPACITY.md §4.
 */
api.get("/health", async (ctx) => {
  const deep = ctx.url.searchParams.get("deep") === "1";
  if (!deep) {
    return ok(ctx, {
      status: "ok",
      environment: ctx.env.ENVIRONMENT,
      time: new Date().toISOString(),
      checks: { database: "not_checked" },
    });
  }
  const dbCheck = await queryOne<{ ok: number }>(ctx.env, "SELECT 1 AS ok").catch(() => null);
  return ok(ctx, {
    status: dbCheck?.ok === 1 ? "ok" : "degraded",
    environment: ctx.env.ENVIRONMENT,
    time: new Date().toISOString(),
    checks: { database: dbCheck?.ok === 1 ? "ok" : "unreachable" },
  });
}, false);

/**
 * Machine-readable contract, generated from the route table rather than hand-written.
 *
 * Deliberately minimal and honest: it states paths, methods, auth requirements and the error envelope — the
 * things the router actually knows. It does not invent request/response schemas it cannot verify. Prose
 * contracts live in docs/API_REFERENCE.md; this exists so the advertised link is real and so CI can assert
 * the route surface has not changed unexpectedly.
 */
api.get("/openapi", async (ctx) => {
  /*
   * Built once per isolate instead of once per request.
   *
   * The document is derived entirely from the route table, which cannot change between requests within a
   * deployment, so assembling 93 route entries on every hit is pure waste. The 60 s TTL is a ceiling, not a
   * requirement: the value is constant, so a cache entry is only ever replaced by an identical one.
   */
  const document = await cachedRead("openapi", 60_000, async () => {
    const paths: Record<string, Record<string, unknown>> = {};
    for (const route of api.list()) {
      const key = route.path;
      paths[key] = paths[key] ?? {};
      paths[key][route.method.toLowerCase()] = {
        summary: route.path,
        security: route.requiresAuth ? [{ sessionCookie: [] }] : [],
        responses: {
          "200": { description: "Envelope: { data, meta }" },
          default: { description: "Error envelope: { error: { code, message }, meta: { requestId } }" },
        },
      };
    }
    return {
      openapi: "3.1.0",
      info: { title: "CreateSphere API", version: "0.1.0" },
      servers: [{ url: "/api/v1" }],
      components: {
        securitySchemes: {
          sessionCookie: { type: "apiKey", in: "cookie", name: "cs_session" },
        },
      },
      paths,
    };
  });
  return ok(ctx, document, { cache: PUBLIC_REVALIDATE });
}, false);

api.get("/", async (ctx) =>
  ok(ctx, {
    name: "CreateSphere API",
    version: "0.1.0",
    docs: "/api/v1/openapi",
    endpoints: api.list().filter((r) => !r.path.startsWith("/admin")),
  }, { cache: PUBLIC_REVALIDATE }), false);

async function dispatch(request: Request, env: Env): Promise<Response> {
    const requestId = crypto.randomUUID();
    const url = new URL(request.url);

    const ctx: Ctx = { req: request, env, requestId, url, params: {}, user: null, session: null };

    if (request.method === "OPTIONS") return preflight(ctx);

    // Path prefix: /api/v1/*
    const prefix = "/api/v1";
    if (!url.pathname.startsWith(prefix)) {
      return new Response(JSON.stringify({ error: { code: "NOT_FOUND", message: "Use /api/v1", requestId } }), {
        status: 404,
        headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": env.CORS_ORIGIN },
      });
    }
    const path = url.pathname.slice(prefix.length) || "/";

    const match = api.match(request.method, path);
    if (!match) {
      return fail(ctx, ApiError.notFound(`No route for ${request.method} ${path}`));
    }

    // Cheap size guard before any handler reads the body (SEC-02). Rejecting here keeps an oversized payload
    // from reaching request.json(), which would parse it at CPU cost we cannot afford on the free plan.
    try {
      assertBodyWithinLimit(request, path);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        return fail(ctx, ApiError.validation(err.message));
      }
      throw err;
    }

    try {
      ctx.params = match.params;
      await authenticate(ctx);
      if (match.requiresAuth && !ctx.user) {
        throw ApiError.unauthenticated();
      }
      // A recovery session is deliberately crippled: it may only install a new credential.
      // Enforced centrally so no individual handler can forget the rule.
      if (ctx.session?.scope === "recovery" && !RECOVERY_ALLOWED.has(`${request.method} ${path}`)) {
        throw new ApiError(
          "FORBIDDEN",
          "This session is only allowed to add a new passkey or password. Finish recovering your account first.",
        );
      }

      // CSRF defence-in-depth: state-changing requests must be JSON, except declared binary upload routes,
      // which must still avoid the content types an HTML form can send without a preflight.
      if (["POST", "PATCH", "PUT", "DELETE"].includes(request.method)) {
        const ct = (request.headers.get("Content-Type") ?? "").toLowerCase();
        if (request.method !== "DELETE") {
          if (BINARY_UPLOAD_ROUTES.has(`${request.method} ${path}`)) {
            if (!ct || CSRF_SIMPLE_TYPES.some((t) => ct.includes(t))) {
              throw ApiError.validation(
                "Binary uploads must send a specific Content-Type (for example image/png), not a form type.",
              );
            }
          } else if (!ct.includes("application/json")) {
            throw ApiError.validation("Content-Type must be application/json");
          }
        }
      }
      return await match.handler(ctx);
    } catch (err) {
      // D1 quota / platform limits surface as generic errors — translate to honest, actionable ones.
      const message = err instanceof Error ? err.message : String(err);
      if (/quota|too many requests|exceeded/i.test(message) && !(err instanceof ApiError)) {
        return fail(ctx, ApiError.quota());
      }
      return fail(ctx, err);
    }
}

export default {
  /**
   * Every response leaves through here, so the security headers cannot be forgotten by a single route. A handler
   * that returned a bare `new Response(...)` still gets hardened.
   */
  async fetch(request: Request, env: Env): Promise<Response> {
    const response = await dispatch(request, env);
    return withSecurityHeaders(response, env);
  },
};

export { api };
