#!/usr/bin/env node
/**
 * Post-deploy smoke test.
 *
 * Answers one question: **is the thing I just deployed actually working?** Not "does it compile" (CI does that)
 * and not "does the unit suite pass" (it runs against fakes). This talks to a real origin over HTTP and walks the
 * path a new member walks: health, contract, sign up, post, read it back, search for it.
 *
 * Usage:
 *   node scripts/smoke.mjs                         # against http://127.0.0.1:8787
 *   BASE_URL=https://example.com node scripts/smoke.mjs
 *
 * It creates one throwaway account per run. That is deliberate: a smoke test that needs a pre-existing account
 * stops working the first time someone changes a password, and then nobody runs it.
 */

const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:8787").replace(/\/$/, "");
const API = `${BASE}/api/v1`;
const ORIGIN = process.env.SMOKE_ORIGIN ?? BASE;

const stamp = Date.now().toString(36);
let failures = 0;
const results = [];

const check = (label, ok, detail = "") => {
  results.push({ label, ok, detail });
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
};

async function call(method, path, body, cookie) {
  const res = await fetch(API + path, {
    method,
    headers: {
      Origin: ORIGIN,
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get("set-cookie");
  const json = await res.json().catch(() => null);
  return { status: res.status, json, cookie: setCookie?.split(";")[0], headers: res.headers };
}

(async () => {
  console.log(`\nSmoke test → ${BASE}\n${"=".repeat(40)}`);

  // 1. The two endpoints an uptime monitor depends on.
  const health = await call("GET", "/health");
  check("edge health responds", health.status === 200, `${health.status}`);
  check("health does not query the database", health.json?.data?.checks?.database === "not_checked",
    "a 5-minute probe must not wake a database");

  const deep = await call("GET", "/health?deep=1");
  check("deep health reaches the database", ["ok", "unreachable"].includes(deep.json?.data?.checks?.database),
    `database: ${deep.json?.data?.checks?.database}`);

  // 2. The contract, generated from the live route table.
  const spec = await call("GET", "/openapi");
  const pathCount = Object.keys(spec.json?.data?.paths ?? {}).length;
  check("OpenAPI document is served", spec.status === 200 && pathCount > 50, `${pathCount} paths`);

  // 3. Response hardening is on in every environment.
  check("security headers are present", health.headers.get("x-frame-options") === "DENY",
    health.headers.get("x-frame-options") ?? "missing");

  // 4. Sign up.
  const email = `smoke-${stamp}@example.invalid`;
  const username = `smoke${stamp}`.slice(0, 20);
  const register = await call("POST", "/auth/register", { email, username, password: "CorrectHorseBattery9!" });
  if (register.status === 403 && register.json?.error?.code === "FEATURE_DISABLED") {
    // A closed beta is a legitimate state, not a failure — say so and stop before the noisy part.
    console.log("\nRegistration is closed on this deployment (feature flag). Signup path skipped.");
    console.log(`\n${failures === 0 ? "SMOKE PASSED (partial)" : `${failures} FAILURE(S)`}\n`);
    process.exit(failures === 0 ? 0 : 1);
  }
  check("a new member can register", register.status === 201 || register.status === 200, `${register.status}`);
  const cookie = register.cookie;
  check("registration sets a session cookie", Boolean(cookie), cookie ? "present" : "missing");

  const me = await call("GET", "/auth/me", null, cookie);
  check("the session reads back", me.status === 200 && Boolean(me.json?.data?.user ?? me.json?.data?.id),
    `${me.status}`);

  // 5. Content: a community to post in, then a post.
  const community = await call("POST", "/communities", {
    name: `Smoke ${stamp}`, slug: `smoke-${stamp}`.slice(0, 30),
    description: "Created by the smoke test and safe to delete.", visibility: "public",
  }, cookie);
  check("a community can be created", community.status === 201 || community.status === 200, `${community.status}`);

  const marker = `smokemark${stamp}`;
  let postId = null;
  if (community.json?.data?.id) {
    const post = await call("POST", "/posts", {
      communityId: community.json.data.id, postType: "text",
      title: `Smoke ${marker}`, body: `A post containing ${marker} for the smoke test.`,
    }, cookie);
    postId = post.json?.data?.id ?? null;
    check("a post can be created", Boolean(postId), `${post.status} ${post.json?.error?.code ?? ""}`);
  }

  // 6. Read it back through the feed, which is what a member actually sees.
  const feed = await call("GET", "/feed?scope=latest&limit=20", null, cookie);
  check("the feed responds", feed.status === 200 && Array.isArray(feed.json?.data), `${feed.status}`);

  // 7. Search, and the visibility rule behind it.
  //
  // A new member's community is `pending_review`, so public search must NOT return its posts. That is a privacy
  // assertion, which is worth more than "search found something" — an early version of this script asserted the
  // post would be found and failed, correctly, because the community was not approved yet.
  const communityStatus = community.json?.data?.status ?? "unknown";
  const search = await call("GET", `/search?q=${marker}`, null, cookie);
  const hits = search.json?.data?.results?.posts ?? [];
  check("search responds and reports its engine",
    search.status === 200 && ["fts5", "substring"].includes(search.json?.data?.postsEngine),
    `engine ${search.json?.data?.postsEngine ?? "missing"}`);
  if (communityStatus === "approved") {
    check("search finds a post in an approved community", hits.length >= 1, `${hits.length} hit(s)`);
  } else {
    check("a pending community's posts stay out of public search", hits.length === 0,
      `community is ${communityStatus}; ${hits.length} hit(s)`);
  }

  // 8. Media: a real 1×1 PNG, because the type is sniffed from the bytes and a fake body would be rejected.
  const png = Uint8Array.from(Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64"));
  const upload = await fetch(`${API}/media?purpose=post`, {
    method: "POST",
    headers: { "Content-Type": "image/png", Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}) },
    body: png,
  });
  const uploadJson = await upload.json().catch(() => null);
  const storageReady = uploadJson?.error?.code !== "FEATURE_DISABLED";
  check("media upload is either working or cleanly disabled",
    upload.status === 201 || (upload.status === 403 && uploadJson?.error?.code === "FEATURE_DISABLED"),
    `${upload.status} ${uploadJson?.error?.code ?? ""}`);
  if (upload.status === 201 && uploadJson?.data?.id) {
    const fetched = await fetch(`${API}/media/${uploadJson.data.id}`);
    check("uploaded bytes are served back", fetched.status === 200, `${fetched.status}`);
    check("media is cached immutably", (fetched.headers.get("cache-control") ?? "").includes("immutable"),
      fetched.headers.get("cache-control") ?? "missing");
  }

  // 9. Clean up what we created, so repeated runs do not fill the database with smoke content.
  if (postId) {
    const removed = await call("DELETE", `/posts/${postId}`, null, cookie);
    check("the smoke post can be removed", removed.status === 200, `${removed.status}`);
  }

  console.log(`\n${failures === 0 ? "SMOKE PASSED" : `${failures} FAILURE(S)`}${storageReady ? "" : " (storage disabled)"}\n`);
  process.exit(failures === 0 ? 0 : 1);
})();
