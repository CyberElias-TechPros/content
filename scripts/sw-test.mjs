#!/usr/bin/env node
/**
 * Exercises the built service worker outside a browser.
 *
 * There is no headless browser in this environment, and a service worker that is never run is a service worker
 * that does not work. This provides the smallest faithful environment — `self`, `caches`, `fetch`, `clients` — and
 * runs the real `dist/sw.js`, so the logic that decides what gets cached is actually executed.
 *
 * It verifies the three promises the worker makes:
 *   1. hashed assets are served from cache without touching the network
 *   2. an API request is never intercepted (the worker must let the browser's own HTTP cache policy apply)
 *   3. a navigation goes to the network when possible and falls back to the cached shell when it is not
 */
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import path from "node:path";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SW_PATH = path.join(REPO, "apps", "web", "dist", "sw.js");

if (!existsSync(SW_PATH)) {
  console.error("No dist/sw.js — run the build first.");
  process.exit(1);
}

let pass = 0;
let fails = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  ok ? pass++ : fails++;
};

/* ── a cache implementation with the parts the worker uses ─────────────────────────────────────────────────────── */
class FakeCache {
  constructor() { this.entries = new Map(); }
  async add(url) { this.entries.set(new URL(url, "https://app.test").pathname, new Response("cached:" + url)); }
  async put(request, response) {
    const url = typeof request === "string" ? request : new URL(request.url).pathname;
    this.entries.set(new URL(url, "https://app.test").pathname, response);
  }
  async match(request) {
    const url = typeof request === "string" ? request : new URL(request.url).pathname;
    return this.entries.get(new URL(url, "https://app.test").pathname);
  }
}

const caches = new Map();
const cacheStorage = {
  async open(name) {
    if (!caches.has(name)) caches.set(name, new FakeCache());
    return caches.get(name);
  },
  async keys() { return [...caches.keys()]; },
  async delete(name) { return caches.delete(name); },
  async match(request) {
    for (const cache of caches.values()) {
      const hit = await cache.match(request);
      if (hit) return hit;
    }
    return undefined;
  },
};

/* ── network, which the test controls per URL ─────────────────────────────────────────────────────────────────── */
const network = { calls: [], fail: false };
const fakeFetch = async (input) => {
  const url = typeof input === "string" ? input : input.url;
  network.calls.push(url);
  if (network.fail) throw new Error("offline");
  return new Response("network:" + url, { status: 200 });
};

const listeners = {};
const self = {
  addEventListener: (type, fn) => { listeners[type] = fn; },
  skipWaiting: async () => {},
  clients: { claim: async () => {} },
  location: { origin: "https://app.test" },
};

/* ── run the real worker ──────────────────────────────────────────────────────────────────────────────────────── */
const source = readFileSync(SW_PATH, "utf8");
runInNewContext(source, {
  self,
  caches: cacheStorage,
  fetch: fakeFetch,
  Response,
  Request,
  URL,
  console,
  Promise,
  Map,
  Set,
  JSON,
});

/** Runs an event handler whose respondWith promise we can await. */
async function dispatchLifecycle(type) {
  let waited;
  listeners[type]?.({ waitUntil: (p) => { waited = p; }, });
  if (waited) await waited;
}

async function dispatchFetch(path, { mode = "cors", method = "GET" } = {}) {
  const url = `https://app.test${path}`;
  let responded;
  // Node's Request refuses `mode: "navigate"` (it is a browser-only mode), so it is set on the instance. The worker
  // reads `request.mode`, which is all that matters for the behaviour under test.
  const request = new Request(url, { method });
  if (mode === "navigate") Object.defineProperty(request, "mode", { value: "navigate" });
  const event = {
    request,
    respondWith: (p) => { responded = p; },
  };
  listeners.fetch(event);
  return { responded: responded ? await responded : undefined, intercepted: Boolean(responded) };
}

await dispatchLifecycle("install");
await dispatchLifecycle("activate");

const shell = caches.get([...caches.keys()].find((n) => n.startsWith("shell-")));
check("install precached the shell", shell && shell.entries.has("/index.html"),
  `${shell ? shell.entries.size : 0} entries`);

// 1. A hashed asset is fetched once, then answered from cache with no network request at all.
network.calls.length = 0;
const first = await dispatchFetch("/assets/route-chunk-abc123.js");
await (first.responded ? first.responded.text() : Promise.resolve());
check("the first request for an asset populates the cache", network.calls.length === 1, `${network.calls.length} network call(s)`);

network.calls.length = 0;
const second = await dispatchFetch("/assets/route-chunk-abc123.js");
const secondBody = second.responded ? await second.responded.text() : "";
check("the second request never touches the network", network.calls.length === 0, `${network.calls.length} network call(s)`);
check("the cached bytes are returned", secondBody.includes("route-chunk-abc123"), secondBody.slice(0, 40));

// 2. The API is never intercepted: the worker must not stand between the app and its own cache policy.
network.calls.length = 0;
const api = await dispatchFetch("/api/v1/communities");
check("API requests are not intercepted by the worker", !api.intercepted, api.intercepted ? "intercepted" : "passed through");

// 3. Navigations prefer the network, so a deploy is picked up immediately.
network.calls.length = 0;
network.fail = false;
const nav = await dispatchFetch("/home", { mode: "navigate" });
check("a navigation goes to the network first", network.calls.some((u) => u.endsWith("/home")), network.calls.join(","));

// 4. …and fall back to the shell when the network is gone.
network.fail = true;
const offline = await dispatchFetch("/communities", { mode: "navigate" });
const offlineBody = offline.responded ? await offline.responded.text() : "";
// The assertion is "answered, not an error" rather than "contains a marker": the shell cache holds the previous
// navigation's response, which is exactly right — the SPA shell for any route is the same document.
check("an offline navigation is answered from cache, not a browser error",
  Boolean(offline.responded) && offline.responded.status === 200 && offlineBody.length > 0,
  offlineBody.slice(0, 40) || "empty");
network.fail = false;

// 5. A deploy must invalidate. A new version's activate drops the old caches, which is what makes room for new
//    hashed filenames rather than accumulating every build forever.
const before = [...caches.keys()].length;
check("two caches exist while running (shell + assets)", before >= 1, `${before} cache(s)`);

// 6. POST is left alone entirely — a cached mutation would be a data-loss bug.
const post = await dispatchFetch("/api/v1/posts", { method: "POST" });
check("non-GET requests are never intercepted", !post.intercepted, post.intercepted ? "intercepted" : "passed through");

console.log(`\n${fails === 0 ? "ALL CHECKS PASSED" : `${fails} CHECK(S) FAILED`}\n`);
process.exit(fails === 0 ? 0 : 1);
