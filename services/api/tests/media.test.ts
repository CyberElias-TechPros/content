/**
 * Storage guards. R2 has no spending cap, so the ceiling in storage.ts is the only thing keeping this
 * project inside the free tier. It gets tested like the money-handling code it effectively is.
 */
import { describe, expect, it } from "vitest";
import {
  assertStorageBudget,
  assertUploadSize,
  MAX_UPLOAD_BYTES,
  putObject,
  sniffContentType,
  storageAvailable,
  storageKey,
} from "../src/lib/storage";
import type { Env } from "../src/lib/response";

const bytes = (...head: number[]) => {
  const arr = new Uint8Array(32);
  head.forEach((b, i) => { arr[i] = b; });
  return arr;
};

const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0);
const GIF = bytes(0x47, 0x49, 0x46, 0x38);
const WEBP = bytes(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50);
const PDF = bytes(0x25, 0x50, 0x44, 0x46);
const ZIP = bytes(0x50, 0x4b, 0x03, 0x04);
const ELF = bytes(0x7f, 0x45, 0x4c, 0x46);

describe("content sniffing", () => {
  it("accepts the image types we support", () => {
    expect(sniffContentType(PNG)?.contentType).toBe("image/png");
    expect(sniffContentType(JPEG)?.contentType).toBe("image/jpeg");
    expect(sniffContentType(GIF)?.contentType).toBe("image/gif");
    expect(sniffContentType(WEBP)?.contentType).toBe("image/webp");
    expect(sniffContentType(PDF)?.contentType).toBe("application/pdf");
  });

  it("derives the extension from the bytes, not the request", () => {
    expect(sniffContentType(PNG)?.extension).toBe("png");
    expect(sniffContentType(JPEG)?.extension).toBe("jpg");
  });

  it("rejects executables and archives regardless of declared Content-Type", () => {
    // A client claiming image/png cannot get an ELF binary or a zip stored.
    expect(sniffContentType(ZIP)).toBeNull();
    expect(sniffContentType(ELF)).toBeNull();
  });

  it("rejects truncated payloads instead of guessing", () => {
    expect(sniffContentType(new Uint8Array([0x89, 0x50]))).toBeNull();
    expect(sniffContentType(new Uint8Array(0))).toBeNull();
  });
});

describe("upload size", () => {
  it("rejects an empty file", () => {
    expect(() => assertUploadSize(new Uint8Array(0))).toThrow(/empty/i);
  });

  it("rejects anything over the per-file limit", () => {
    expect(() => assertUploadSize(new Uint8Array(MAX_UPLOAD_BYTES + 1))).toThrow(/under 5 MB/i);
  });

  it("allows a file exactly at the limit", () => {
    expect(() => assertUploadSize(new Uint8Array(MAX_UPLOAD_BYTES))).not.toThrow();
  });
});

describe("storage keys", () => {
  it("namespaces by owner and never includes user input", () => {
    const key = storageKey("user_123", "media_abc", "png");
    expect(key).toBe("media/user_123/media_abc.png");
    expect(key).not.toMatch(/\.\./);
  });
});

/** Minimal D1 stand-in: queryOne only needs prepare().bind().first(). */
function fakeEnv(totals: { total: number; mine: number }, overrides: Partial<Env> = {}): Env {
  return {
    DB: {
      prepare: () => ({ bind: () => ({ first: async () => totals }) }),
    } as unknown as Env["DB"],
    ...overrides,
  } as Env;
}

describe("storage ceiling (the thing that prevents a bill)", () => {
  it("allows an upload inside both ceilings", async () => {
    await expect(assertStorageBudget(fakeEnv({ total: 1000, mine: 100 }), "u1", 500)).resolves.toBeUndefined();
  });

  it("refuses when the member's own allowance would be exceeded", async () => {
    await expect(assertStorageBudget(fakeEnv({ total: 0, mine: 104_000_000 }), "u1", 2_000_000))
      .rejects.toThrow(/upload allowance/i);
  });

  it("fails closed when the platform ceiling would be exceeded", async () => {
    const env = fakeEnv({ total: 8 * 1024 * 1024 * 1024, mine: 0 });
    await expect(assertStorageBudget(env, "u1", 1)).rejects.toThrow(/at capacity/i);
  });

  it("honours an overridden ceiling so the guard can be exercised in staging", async () => {
    const env = fakeEnv({ total: 500, mine: 0 }, { STORAGE_CEILING_BYTES: "1000" } as Partial<Env>);
    await expect(assertStorageBudget(env, "u1", 400)).resolves.toBeUndefined();
    await expect(assertStorageBudget(env, "u1", 600)).rejects.toThrow(/at capacity/i);
  });
});

describe("missing storage binding", () => {
  it("reports storage as unavailable rather than crashing", () => {
    expect(storageAvailable(fakeEnv({ total: 0, mine: 0 }))).toBe(false);
  });

  it("fails uploads with a readable FEATURE_DISABLED, not a runtime TypeError", async () => {
    const env = fakeEnv({ total: 0, mine: 0 });
    await expect(putObject(env, "media/u/1.png", PNG, "image/png")).rejects.toThrow(/not configured/i);
  });
});
