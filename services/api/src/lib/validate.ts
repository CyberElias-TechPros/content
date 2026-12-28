/**
 * Request validation using shared Zod schemas. Always validates server-side.
 */
import { z } from "zod";
import { ApiError } from "./errors";

export async function parseBody<T extends z.ZodTypeAny>(req: Request, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw ApiError.validation("Request body must be valid JSON");
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    throw ApiError.validation("Please check the highlighted fields", result.error.flatten());
  }
  return result.data;
}

export function parseQuery<T extends z.ZodTypeAny>(url: URL, schema: T): z.infer<T> {
  const obj: Record<string, string> = {};
  url.searchParams.forEach((v, k) => { obj[k] = v; });
  const result = schema.safeParse(obj);
  if (!result.success) {
    throw ApiError.validation("Invalid query parameters", result.error.flatten());
  }
  return result.data;
}

export function requireIdempotencyKey(req: Request): string {
  const key = req.headers.get("Idempotency-Key");
  if (!key || key.length < 8 || key.length > 128) {
    throw ApiError.validation("An Idempotency-Key header (8-128 chars) is required for this operation");
  }
  return key;
}
