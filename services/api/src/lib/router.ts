/**
 * Tiny zero-dependency router. Method + path pattern matching with `:param` segments.
 * Explicitly NOT a framework — keeps the bundle small and Workers cold starts fast.
 */
import type { Ctx } from "./response";

export type Handler = (ctx: Ctx) => Promise<Response> | Response;

interface Route {
  method: string;
  segments: string[];
  handler: Handler;
  requiresAuth: boolean;
}

export class Router {
  protected routes: Route[] = [];

  private add(method: string, pattern: string, handler: Handler, requiresAuth: boolean) {
    this.routes.push({ method, segments: pattern.split("/").filter(Boolean), handler, requiresAuth });
    return this;
  }

  get(p: string, h: Handler, auth = true) { return this.add("GET", p, h, auth); }
  post(p: string, h: Handler, auth = true) { return this.add("POST", p, h, auth); }
  patch(p: string, h: Handler, auth = true) { return this.add("PATCH", p, h, auth); }
  put(p: string, h: Handler, auth = true) { return this.add("PUT", p, h, auth); }
  delete(p: string, h: Handler, auth = true) { return this.add("DELETE", p, h, auth); }

  match(method: string, pathname: string): { handler: Handler; requiresAuth: boolean; params: Record<string, string> } | null {
    const parts = pathname.split("/").filter(Boolean);
    for (const route of this.routes) {
      if (route.method !== method) continue;
      if (route.segments.length !== parts.length) continue;
      const params: Record<string, string> = {};
      let matched = true;
      for (let i = 0; i < route.segments.length; i++) {
        const seg = route.segments[i];
        if (seg.startsWith(":")) params[seg.slice(1)] = decodeURIComponent(parts[i]);
        else if (seg !== parts[i]) { matched = false; break; }
      }
      if (matched) return { handler: route.handler, requiresAuth: route.requiresAuth, params };
    }
    return null;
  }

  list(): { method: string; path: string; requiresAuth: boolean }[] {
    return this.routes.map((r) => ({
      method: r.method,
      path: "/" + r.segments.map((s) => (s.startsWith(":") ? `{${s.slice(1)}}` : s)).join("/"),
      requiresAuth: r.requiresAuth,
    }));
  }

  /** Merge another router's routes into this one (used to compose the modular monolith). */
  absorb(source: Router): this {
    this.routes.push(...source.routes);
    return this;
  }
}
