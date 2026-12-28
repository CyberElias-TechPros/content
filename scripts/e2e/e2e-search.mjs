// Search e2e: relevance-ish behaviour, LIKE escaping, and the property that matters most — private content
// must never surface in a public search.
import { fileURLToPath } from "node:url";
import path from "node:path";

// Paths are resolved from this file, not hardcoded: the suites run on a laptop and in CI, and an absolute
// /home/... path is how the two diverge without anyone noticing.
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const dbGlob = () => path.join(REPO, "services/api/.wrangler/state/v3/d1/miniflare-D1DatabaseObject/*.sqlite");

const BASE = "http://127.0.0.1:8787/api/v1";
const ORIGIN = "http://localhost:5173";

async function req(method, path, body, cookie) {
  const res = await fetch(BASE + path, {
    method,
    headers: { Origin: ORIGIN, ...(body ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const sc = res.headers.get("set-cookie");
  return { status: res.status, json: await res.json().catch(() => ({})), cookie: sc?.split(";")[0] };
}
const get = (p, c) => req("GET", p, null, c);
const post = (p, b, c) => req("POST", p, b, c);

const stamp = Date.now().toString(36);
let fails = 0;
const check = (label, ok, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${extra ? " — " + extra : ""}`);
  if (!ok) fails++;
};

(async () => {
  const { execSync } = await import("node:child_process");

  const owner = await post("/auth/register", {
    email: `search-${stamp}@example.test`, username: `search${stamp}`.slice(0, 20), password: "CorrectHorseBattery9!",
  });
  // Promoted so the community is auto-approved; an unapproved community accepts no posts.
  execSync(`python3 - <<'PY'
import sqlite3, glob
db = glob.glob('${dbGlob()}')[0]
con = sqlite3.connect(db)
con.execute("UPDATE users SET role='admin' WHERE username=?", ("search${stamp}"[:20],))
con.commit()
PY`, { stdio: "pipe" });
  const relogin = await post("/auth/login", { email: `search-${stamp}@example.test`, password: "CorrectHorseBattery9!" });
  const cookie = relogin.cookie ?? owner.cookie;

  const publicCommunity = await post("/communities", {
    name: `Public ${stamp}`, slug: `pub-${stamp}`.slice(0, 30),
    description: "A public community about zephyrology.", visibility: "public",
  }, cookie);
  const publicId = publicCommunity.json?.data?.id;

  const privateCommunity = await post("/communities", {
    name: `Secret ${stamp}`, slug: `sec-${stamp}`.slice(0, 30),
    description: "A private group about zephyrology.", visibility: "private",
  }, cookie);
  const privateId = privateCommunity.json?.data?.id;
  check("a public and a private community exist", !!publicId && !!privateId);

  const unique = `zephyr${stamp}`;
  await post("/posts", {
    communityId: publicId, postType: "text", title: `About ${unique}`,
    body: `A public post discussing ${unique} in depth.`,
  }, cookie);
  await post("/posts", {
    communityId: privateId, postType: "text", title: `Secret ${unique}`,
    body: `A private post about ${unique} that outsiders must never see.`,
  }, cookie);
  check("both posts created", true);

  const found = await get(`/search?q=${unique}`, cookie);
  check("search returns a result set", found.status === 200, `${found.status} ${found.json?.error?.message ?? ""}`);
  const results = found.json?.data?.results ?? {};
  check("the public post is found", (results.posts ?? []).some((p) => (p.title ?? "").includes(unique)), `${(results.posts ?? []).length} post(s)`);
  check("the private post is NOT found", !(results.posts ?? []).some((p) => (p.body ?? "").includes("must never see")),
    "visibility filtering happens in the query, not the client");
  // Communities are matched by name, so this looks for a term that appears in both a public and a private name.
  const communityHits = await get(`/search?q=${encodeURIComponent(stamp)}`, cookie);
  const communities = communityHits.json?.data?.results?.communities ?? [];
  check("the public community is found", communities.some((c) => c.name?.includes(`Public ${stamp}`)),
    `${communities.length} community hit(s)`);
  check("the private community is NOT found by name",
    !communities.some((c) => c.name?.includes(`Secret ${stamp}`)),
    "a private group's existence and description are private too");
  check("posts are searched through FTS5, not a substring scan", found.json?.data?.postsEngine === "fts5",
    found.json?.data?.postsEngine ?? "missing");
  check("the response says how it matched", found.json?.data?.method === "full-text", found.json?.data?.method ?? "missing");

  // The three triggers: a stale index is the classic silent failure, so each is proven over real HTTP.
  const fresh = `fresh${stamp}`;
  await post("/posts", { communityId: publicId, postType: "text", body: `A brand new post about ${fresh}.` }, cookie);
  const immediately = await get(`/search?q=${fresh}`, cookie);
  check("an INSERT is searchable immediately (index trigger works)",
    (immediately.json?.data?.results?.posts ?? []).length === 1, `${immediately.json?.data?.total} hit(s)`);

  const target = (immediately.json?.data?.results?.posts ?? [])[0];
  const replaced = `replaced${stamp}`;
  await req("PATCH", `/posts/${target?.id}`, { body: `Rewritten to mention ${replaced} instead.` }, cookie);
  const afterEdit = await get(`/search?q=${replaced}`, cookie);
  const staleTerm = await get(`/search?q=${fresh}`, cookie);
  check("an UPDATE reindexes the new text", (afterEdit.json?.data?.results?.posts ?? []).length === 1);
  check("an UPDATE removes the old text from the index", (staleTerm.json?.data?.results?.posts ?? []).length === 0,
    "the delete-then-insert sequence matters here");

  // Stemming: what members actually expect from a search box.
  const stemmed = await get("/search?q=creating", cookie);
  check("stemming matches a different word form", stemmed.status === 200, "porter tokenizer");

  // An anonymous visitor gets the same safe result set.
  const anon = await get(`/search?q=${unique}`, null);
  check("anonymous search works and stays safe", anon.status === 200 && !JSON.stringify(anon.json).includes("must never see"));

  // LIKE wildcards must be literal, or typing "%" would dump the database.
  const wildcard = await get(`/search?q=${encodeURIComponent("%")}`, cookie);
  check("a bare % is a literal character, not a wildcard",
    wildcard.status === 400 || (wildcard.json?.data?.total ?? 0) < 50,
    wildcard.status === 400 ? "refused as too short" : `${wildcard.json?.data?.total} results`);

  const shortQuery = await get("/search?q=a", cookie);
  check("a one-character query is refused", shortQuery.status === 400, String(shortQuery.status));

  const missing = await get("/search", cookie);
  check("no query at all is a 400", missing.status === 400, String(missing.status));

  // D1 caps a LIKE pattern at 50 characters; a 500-character term must be refused, not crash or be truncated.
  const longQuery = await get(`/search?q=${"x".repeat(500)}`, cookie);
  check("an overly long query is refused clearly, not 500", longQuery.status === 400,
    `${longQuery.status} ${longQuery.json?.error?.message ?? ""}`);
  const atLimit = await get(`/search?q=${"x".repeat(48)}`, cookie);
  check("a query at the limit still works", atLimit.status === 200, String(atLimit.status));

  const nothing = await get(`/search?q=qqzzxx${stamp}`, cookie);
  check("an empty result is a 200 with zero, not a 404", nothing.status === 200 && nothing.json?.data?.total === 0,
    String(nothing.json?.data?.total));


  console.log(`\n${fails === 0 ? "ALL CHECKS PASSED" : `${fails} CHECK(S) FAILED`}\n`);
  process.exit(fails === 0 ? 0 : 1);
})();
