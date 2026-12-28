// HTTP caching, over the wire.
//
// The unit tests prove the policy functions. This proves the router actually applies them, that a conditional
// request really returns a bodyless 304, and — the part that matters most — that a logged-in member never gets a
// response marked as shareable.
const BASE = (process.env.API ?? "http://127.0.0.1:8787") + "/api/v1";
const ORIGIN = "http://localhost:5173";

let pass = 0, fails = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  ok ? pass++ : fails++;
};

async function req(method, path, body, cookie) {
  const res = await fetch(BASE + path, {
    method,
    headers: { Origin: ORIGIN, ...(body ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const sc = res.headers.get("set-cookie");
  return { status: res.status, headers: res.headers, json: await res.json().catch(() => ({})), cookie: sc?.split(";")[0] };
}

const PUBLIC_PATHS = [
  "/communities?limit=5",
  "/learning/courses",
  "/resources?limit=5",
  "/search?q=design",
  "/feed?limit=5",
  "/openapi",
];

for (const path of PUBLIC_PATHS) {
  const res = await req("GET", path);
  const cc = res.headers.get("cache-control") ?? "";
  check(`${path} is revalidatable, not no-store`, cc.includes("public") && cc.includes("max-age=0"), cc || "(none)");
  check(`${path} carries a validator`, Boolean(res.headers.get("etag")), res.headers.get("etag") ?? "(none)");

  // The whole point: a second request with the tag must cost headers only.
  const etag = res.headers.get("etag");
  const conditional = await fetch(`${BASE}${path}`, { headers: { Origin: ORIGIN, "If-None-Match": etag } });
  const body = await conditional.text();
  check(`${path} answers a conditional request with 304`, conditional.status === 304, String(conditional.status));
  check(`${path} sends no body on 304`, body.length === 0, `${body.length} bytes`);
}

// The ETag must be stable for an unchanged resource, or every revalidation is a full download in disguise.
const a = await req("GET", "/communities?limit=5");
const b = await req("GET", "/communities?limit=5");
check("the ETag is stable across identical requests", a.headers.get("etag") === b.headers.get("etag"),
  `${a.headers.get("etag")} vs ${b.headers.get("etag")}`);
check("the requestId is not part of the validator", a.json.meta?.requestId !== b.json.meta?.requestId,
  "responses differ in requestId, ETags do not");

// A session gets a private response. This is the check that would fail loudly if someone later "optimised" the
// helper by removing the cookie test — and it is the difference between a cache and a leak.
const reg = await req("POST", "/auth/register", {
  email: `cache-${Date.now()}@example.test`,
  username: `cache${Date.now()}`.slice(0, 20),
  password: "CorrectHorseBattery9!",
});
check("a member registered", !!reg.cookie);
const authed = await req("GET", "/communities?limit=5", null, reg.cookie);
const authedCc = authed.headers.get("cache-control") ?? "";
check("a session gets a private response", authedCc.includes("private") && !authedCc.includes("public"), authedCc);

// The feed is the interesting one: identical for anonymous visitors, ranked by interests once signed in. The same
// route must therefore be public for one and private for the other.
const anonFeed = await req("GET", "/feed?limit=5");
check("an anonymous feed is shareable", (anonFeed.headers.get("cache-control") ?? "").includes("public"),
  anonFeed.headers.get("cache-control") ?? "(none)");
const meFeed = await req("GET", "/feed?limit=5", null, reg.cookie);
check("a signed-in feed is private — personalised ranking must never be shared",
  (meFeed.headers.get("cache-control") ?? "").includes("private"), meFeed.headers.get("cache-control") ?? "(none)");

// Anything personalized must stay uncacheable outright.
const me = await req("GET", "/users/me", null, reg.cookie);
check("a personal endpoint stays no-store", (me.headers.get("cache-control") ?? "").includes("no-store"),
  me.headers.get("cache-control") ?? "(none)");

// A mutation must not be cacheable, whatever the method's URL looked like.
const created = await req("POST", "/communities", {
  name: `Cache Test ${Date.now()}`, slug: `cache-${Date.now()}`.slice(0, 30),
  description: "A community created by the caching suite.",
}, reg.cookie);
check("a mutation is never cacheable", !(created.headers.get("cache-control") ?? "").includes("public"),
  created.headers.get("cache-control") ?? "(none)");

// 304 handling must not break the body for clients that ask without a tag.
const plain = await req("GET", "/communities?limit=5");
check("a request without a tag still gets a full body", plain.status === 200 && Boolean(plain.json.data), String(plain.status));

console.log(`\n${fails === 0 ? "ALL CHECKS PASSED" : `${fails} CHECK(S) FAILED`}\n`);
process.exit(fails === 0 ? 0 : 1);
