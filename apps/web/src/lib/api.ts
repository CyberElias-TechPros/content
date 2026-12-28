import { createApiClient } from "@createsphere/api-client";

/**
 * In dev, Vite proxies /api → the local Worker, so relative URLs keep cookies same-origin.
 * In production the web app and API share a domain (Cloudflare), so this stays relative.
 */
export const api = createApiClient({ baseUrl: import.meta.env.VITE_API_BASE_URL ?? "/api/v1" });

export function errorMessage(err: unknown): string {
  if (typeof err === "object" && err !== null && "message" in err) {
    return String((err as { message: string }).message);
  }
  return "Something went wrong. Please try again.";
}
