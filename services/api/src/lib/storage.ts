/**
 * Object storage — one adapter, two states.
 *
 * R2 is Class F in the zero-cost register: it is usable only because the owner already has the free tier
 * enabled. Enabling it requires a payment method, so this code must never *assume* the binding exists —
 * `available()` is checked, and uploads fail closed with a clear message rather than throwing a runtime
 * error nobody can read.
 *
 * The other half of Class F is discipline: Cloudflare has no hard spending cap on R2, so the ceiling is
 * enforced here, in the application, below the free allowance (CAPACITY.md §7).
 */
import type { Env } from "./response";
import { ApiError } from "./errors";
import { queryOne } from "./db";

/** Below the 10 GB free allowance, leaving headroom for the metadata rows in D1. */
const DEFAULT_CEILING_BYTES = 8 * 1024 * 1024 * 1024;
/** Per-member ceiling — one member cannot fill the bucket. */
const DEFAULT_MEMBER_CEILING_BYTES = 100 * 1024 * 1024;
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

/**
 * Accepted types, derived from the bytes rather than trusted from the request header.
 * A `Content-Type: image/png` header on a zip file is not an image.
 */
const SIGNATURES: { type: string; ext: string; test: (b: Uint8Array) => boolean }[] = [
  { type: "image/jpeg", ext: "jpg", test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { type: "image/png", ext: "png", test: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { type: "image/gif", ext: "gif", test: (b) => b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 },
  { type: "image/webp", ext: "webp", test: (b) =>
      b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
      b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50 },
  { type: "image/avif", ext: "avif", test: (b) =>
      b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70 &&
      b[8] === 0x61 && b[9] === 0x76 && b[10] === 0x69 && b[11] === 0x66 },
  { type: "application/pdf", ext: "pdf", test: (b) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 },
];

export interface SniffedType {
  contentType: string;
  extension: string;
}

/** Returns null when the bytes are not an accepted type. Never trusts the client's Content-Type. */
export function sniffContentType(bytes: Uint8Array): SniffedType | null {
  if (bytes.length < 12) return null;
  for (const sig of SIGNATURES) {
    if (sig.test(bytes)) return { contentType: sig.type, extension: sig.ext };
  }
  return null;
}

export function assertUploadSize(bytes: Uint8Array): void {
  if (bytes.length === 0) throw ApiError.validation("The uploaded file is empty.");
  if (bytes.length > MAX_UPLOAD_BYTES) {
    throw ApiError.validation(`Images must be under ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} MB.`);
  }
}

export function storageAvailable(env: Env): boolean {
  return Boolean(env.MEDIA);
}

function requireStorage(env: Env): R2Bucket {
  if (!env.MEDIA) {
    throw new ApiError(
      "FEATURE_DISABLED",
      "Media storage is not configured on this deployment. Uploads are disabled until it is.",
    );
  }
  return env.MEDIA;
}

/** Opaque, unguessable, and never derived from user input. */
export function storageKey(ownerId: string, id: string, extension: string): string {
  return `media/${ownerId}/${id}.${extension}`;
}

export interface PutResult {
  key: string;
}

export async function putObject(
  env: Env,
  key: string,
  bytes: Uint8Array,
  contentType: string,
): Promise<PutResult> {
  const bucket = requireStorage(env);
  await bucket.put(key, bytes, {
    httpMetadata: { contentType, cacheControl: "public, max-age=31536000, immutable" },
  });
  return { key };
}

export async function getObject(
  env: Env,
  key: string,
): Promise<{ body: ArrayBuffer; contentType: string } | null> {
  const bucket = requireStorage(env);
  const obj = await bucket.get(key);
  if (!obj) return null;
  return {
    body: await obj.arrayBuffer(),
    contentType: obj.httpMetadata?.contentType ?? "application/octet-stream",
  };
}

export async function deleteObject(env: Env, key: string): Promise<void> {
  const bucket = requireStorage(env);
  await bucket.delete(key);
}

/**
 * Application-enforced ceiling. R2 has no spending cap, so this is the only thing standing between
 * "free tier" and "a bill". Counts live rows only — soft-deleted media is excluded and re-deletable.
 */
export async function assertStorageBudget(env: Env, ownerId: string, incomingBytes: number): Promise<void> {
  const totals = await queryOne<{ total: number | null; mine: number | null }>(env,
    `SELECT SUM(byte_size) AS total,
            SUM(CASE WHEN owner_id = ? THEN byte_size ELSE 0 END) AS mine
       FROM media_objects WHERE deleted_at IS NULL`, [ownerId]);

  const ceiling = Number(env.STORAGE_CEILING_BYTES ?? DEFAULT_CEILING_BYTES);
  const memberCeiling = Number(env.MEMBER_STORAGE_CEILING_BYTES ?? DEFAULT_MEMBER_CEILING_BYTES);

  if ((totals?.mine ?? 0) + incomingBytes > memberCeiling) {
    throw ApiError.quota(
      `That would take you past your ${Math.round(memberCeiling / 1024 / 1024)} MB upload allowance. Delete an older upload first.`,
    );
  }
  if ((totals?.total ?? 0) + incomingBytes > ceiling) {
    // Fail closed, and say why: this is the guard that keeps the project inside the free tier.
    throw ApiError.quota(
      "Media storage is at capacity across the platform. Uploads reopen as space is freed.",
    );
  }
}

export const STORAGE_LIMITS = {
  ceilingBytes: DEFAULT_CEILING_BYTES,
  memberCeilingBytes: DEFAULT_MEMBER_CEILING_BYTES,
  maxUploadBytes: MAX_UPLOAD_BYTES,
};
