/**
 * Central guards: security headers, request-size limits, and the feature-flag engine.
 *
 * These three share a failure mode worth testing explicitly — each is enforced *centrally*, so if it silently
 * stops working there is no single route that looks wrong. The tests assert the negative case first.
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  assertBodyWithinLimit,
  MAX_JSON_BYTES,
  MAX_UPLOAD_BYTES,
  PayloadTooLargeError,
  securityHeaders,
  withSecurityHeaders,
} from "../src/lib/security";
import { clearFlagCache, isEnabled, listFlags, requireFlag } from "../src/lib/flags";
import { ApiError } from "../src/lib/errors";
import { escapeLike } from "../src/modules/search/routes";
import type { Env } from "../src/lib/response";

const baseEnv = (overrides: Partial<Env> = {}): Env =>
  ({ ENVIRONMENT: "development", DB: {} as Env["DB"], ...overrides }) as Env;

/** D1 stand-in for the flag engine: one row, or nothing. */
const flagEnv = (value: 0 | 1 | null, overrides: Partial<Env> = {}): Env =>
  ({
    ENVIRONMENT: "test",
    DB: {
      prepare: () => ({
        bind: () => ({
          first: async () => (value === null ? null : { enabled: value }),
          all: async () => ({ results: value === null ? [] : [{ key: "registration_open", enabled: value, description: null, rollout_percent: 0 }] }),
        }),
      }),
    },
  }) as unknown as Env;

const post = (body = "{}", headers: Record<string, string> = {}) =>
  new Request("https://example.test/api/v1/posts", {
    method: "POST",
    body,
    headers: { "Content-Type": "application/json", ...headers },
  });

describe("security headers", () => {
  it("denies framing, sniffing and referrer leakage", () => {
    const h = securityHeaders(baseEnv(), { hsts: false });
    expect(h["X-Frame-Options"]).toBe("DENY");
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
    expect(h["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(h["Permissions-Policy"]).toContain("camera=()");
    expect(h["Content-Security-Policy"]).toContain("frame-ancestors 'none'");
  });

  it("never sends HSTS from a development Worker", () => {
    // Sending HSTS locally would pin a developer's browser to HTTPS for localhost.
    expect(securityHeaders(baseEnv({ ENVIRONMENT: "development" }))["Strict-Transport-Security"]).toBeUndefined();
  });

  it("sends HSTS in production", () => {
    expect(securityHeaders(baseEnv({ ENVIRONMENT: "production" }))["Strict-Transport-Security"]).toContain("max-age=31536000");
  });

  it("hardens a response a handler built by hand", () => {
    const raw = new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
    const secured = withSecurityHeaders(raw, baseEnv());
    expect(secured.headers.get("X-Frame-Options")).toBe("DENY");
    expect(secured.headers.get("Content-Type")).toBe("application/json");
  });

  it("overrides a handler that set a weaker value itself", () => {
    const raw = new Response("{}", { headers: { "X-Frame-Options": "SAMEORIGIN" } });
    expect(withSecurityHeaders(raw, baseEnv()).headers.get("X-Frame-Options")).toBe("DENY");
  });

  it("keeps a handler's stricter CSP instead of overwriting it", () => {
    // Media delivery sets `sandbox` so bytes cannot be rendered as a document; a generic policy must not undo it.
    const raw = new Response("bytes", { headers: { "Content-Security-Policy": "default-src 'none'; sandbox" } });
    const csp = withSecurityHeaders(raw, baseEnv()).headers.get("Content-Security-Policy") ?? "";
    expect(csp).toContain("sandbox");
    expect(csp).toContain("frame-ancestors 'none'");
  });

  it("does not duplicate frame-ancestors when the handler already set it", () => {
    const raw = new Response("{}", { headers: { "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'" } });
    const csp = withSecurityHeaders(raw, baseEnv()).headers.get("Content-Security-Policy") ?? "";
    expect(csp.match(/frame-ancestors/gi)?.length).toBe(1);
  });

  it("preserves the status code of an error response", () => {
    const secured = withSecurityHeaders(new Response("{}", { status: 429 }), baseEnv());
    expect(secured.status).toBe(429);
  });
});

describe("request body limits", () => {
  it(`refuses a JSON body over ${MAX_JSON_BYTES} bytes`, () => {
    const req = post("{}", { "Content-Length": String(MAX_JSON_BYTES + 1) });
    expect(() => assertBodyWithinLimit(req, "/posts")).toThrow(PayloadTooLargeError);
  });

  it("allows a body at the limit", () => {
    const req = post("{}", { "Content-Length": String(MAX_JSON_BYTES) });
    expect(() => assertBodyWithinLimit(req, "/posts")).not.toThrow();
  });

  it("gives upload routes the larger budget and still bounds them", () => {
    const within = post("x", { "Content-Length": String(MAX_UPLOAD_BYTES) });
    expect(() => assertBodyWithinLimit(within, "/media")).not.toThrow();
    const over = post("x", { "Content-Length": String(MAX_UPLOAD_BYTES + 1) });
    expect(() => assertBodyWithinLimit(over, "/media")).toThrow(PayloadTooLargeError);
  });

  it("does not police GET or DELETE, which carry no body", () => {
    const get = new Request("https://example.test/api/v1/feed", { headers: { "Content-Length": "999999" } });
    expect(() => assertBodyWithinLimit(get, "/feed")).not.toThrow();
  });

  it("rejects a malformed Content-Length instead of guessing", () => {
    const req = post("{}", { "Content-Length": "banana" });
    expect(() => assertBodyWithinLimit(req, "/posts")).toThrow(PayloadTooLargeError);
  });

  it("lets a body through when no length is declared, so chunked clients still work", () => {
    const get = new Request("https://example.test/api/v1/posts", { method: "POST", body: "{}" });
    expect(() => assertBodyWithinLimit(get, "/posts")).not.toThrow();
  });
});

describe("feature flags", () => {
  beforeEach(() => clearFlagCache());

  it("returns the stored value when a row exists", async () => {
    expect(await isEnabled(flagEnv(1), "registration_open")).toBe(true);
    clearFlagCache();
    expect(await isEnabled(flagEnv(0), "registration_open")).toBe(false);
  });

  it("defaults to deny for an unknown flag with no row", async () => {
    // A typo must disable, never silently enable.
    expect(await isEnabled(flagEnv(null), "monetisation_enabled")).toBe(false);
  });

  it("fails to the safe default when the database is unreachable", async () => {
    const broken = {
      ENVIRONMENT: "test",
      DB: { prepare: () => { throw new Error("D1 down"); } },
    } as unknown as Env;
    await expect(isEnabled(broken, "monetisation_enabled")).resolves.toBe(false);
  });

  it("caches within the TTL so a hot path does not add a D1 read per request", async () => {
    let calls = 0;
    const counting = {
      ENVIRONMENT: "test",
      DB: {
        prepare: () => ({
          bind: () => ({ first: async () => { calls += 1; return { enabled: 1 }; } }),
        }),
      },
    } as unknown as Env;
    await isEnabled(counting, "uploads_enabled");
    await isEnabled(counting, "uploads_enabled");
    await isEnabled(counting, "uploads_enabled");
    expect(calls).toBe(1);
  });

  it("refuses a handler with FEATURE_DISABLED when the flag is off", async () => {
    await expect(requireFlag(flagEnv(0), "uploads_enabled", "Uploads paused")).rejects.toBeInstanceOf(ApiError);
  });

  it("lets a handler through when the flag is on", async () => {
    await expect(requireFlag(flagEnv(1), "uploads_enabled", "Uploads paused")).resolves.toBeUndefined();
  });

  it("lists every flag for the admin panel, including seeded ones", async () => {
    const flags = await listFlags(flagEnv(1));
    expect(flags.map((f) => f.key)).toContain("registration_open");
    expect(flags.every((f) => typeof f.enabled === "boolean")).toBe(true);
  });
});

describe("search input handling", () => {
  it("treats LIKE wildcards as literal characters", () => {
    // Without this, a member typing "%" would match the entire database and reasonably call it a leak.
    expect(escapeLike("100%")).toBe("100\\%");
    expect(escapeLike("a_b")).toBe("a\\_b");
    expect(escapeLike("50% off_now")).toBe("50\\% off\\_now");
  });

  it("leaves ordinary text untouched", () => {
    expect(escapeLike("how do passkeys work")).toBe("how do passkeys work");
  });

  it("escapes the escape character itself", () => {
    // A bare backslash would otherwise escape the following wildcard rather than being searched for.
    expect(escapeLike("c:\\path")).toBe("c:\\\\path");
  });
});

describe("image resizing arithmetic", () => {
  // This is the maths behind stripping EXIF and cutting bytes; wrong here means every photo is distorted.
  it("scales the longest edge down to the limit and keeps the aspect ratio", async () => {
    const { fitWithin } = await import("@createsphere/shared-config");
    expect(fitWithin(4000, 3000, 2048)).toEqual({ width: 2048, height: 1536 });
    expect(fitWithin(3000, 4000, 2048)).toEqual({ width: 1536, height: 2048 });
  });

  it("leaves an image that already fits untouched", async () => {
    const { fitWithin } = await import("@createsphere/shared-config");
    expect(fitWithin(800, 600, 2048)).toEqual({ width: 800, height: 600 });
  });

  it("never produces a zero dimension for an extreme panorama", async () => {
    const { fitWithin } = await import("@createsphere/shared-config");
    expect(fitWithin(20000, 10, 2048)).toEqual({ width: 2048, height: 1 });
  });

  it("returns zeros for nonsense input rather than NaN dimensions", async () => {
    const { fitWithin } = await import("@createsphere/shared-config");
    expect(fitWithin(0, 100, 2048)).toEqual({ width: 0, height: 0 });
    expect(fitWithin(Number.NaN, 100, 2048)).toEqual({ width: 0, height: 0 });
  });
});
