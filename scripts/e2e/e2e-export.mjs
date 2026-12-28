// Data export e2e. A privacy policy that promises export is worthless unless the export is complete, scoped to
// the caller, and refuses to run without a session.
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

async function register(tag) {
  const username = `${tag}${stamp}`.slice(0, 20);
  const r = await post("/auth/register", { email: `${tag}-${stamp}@example.test`, username, password: "CorrectHorseBattery9!" });
  return { cookie: r.cookie, username, status: r.status };
}

(async () => {
  const alice = await register("expa");
  const bob = await register("expb");
  check("two members registered", alice.status === 201 && bob.status === 201);

  // Give alice something to export, so an empty object is not mistaken for success.
  const community = await post("/communities", {
    name: `Export ${stamp}`, slug: `export-${stamp}`.slice(0, 30), description: "Export test.", visibility: "public",
  }, alice.cookie);
  const communityId = community.json?.data?.id;
  const posted = await post("/posts", {
    communityId, postType: "text", title: "Exportable", body: `A post by alice ${stamp}.`,
  }, alice.cookie);
  check("alice created content to export", !!posted.json?.data?.id);

  const anon = await get("/users/me/export", null);
  check("export requires a session", anon.status === 401, String(anon.status));

  const exported = await get("/users/me/export", alice.cookie);
  check("export succeeds", exported.status === 200, `${exported.status}`);
  const data = exported.json?.data ?? {};

  // Every section a policy claims.
  for (const section of ["account", "profile", "interests", "communities", "posts", "comments", "reactions",
    "bookmarks", "progression", "learning", "games", "studio", "media", "notifications", "reportsFiled", "sessions"]) {
    check(`export includes ${section}`, section in data);
  }

  check("account carries the identity", data.account?.username === alice.username, data.account?.username ?? "missing");
  check("progression carries both ledgers",
    Array.isArray(data.progression?.xpEvents) && Array.isArray(data.progression?.coinTransactions));
  check("the post appears in the export",
    (data.posts ?? []).some((p) => (p.body ?? "").includes(stamp)), `${(data.posts ?? []).length} post(s)`);
  check("empty sections are empty arrays, not nulls",
    Array.isArray(data.comments) && Array.isArray(data.notifications) && Array.isArray(data.sessions));
  check("no password material is exported",
    !JSON.stringify(data).toLowerCase().includes("password_hash"), "a hash is still a secret");

  // Scope: bob's export must not contain alice's post or username.
  const bobsExport = await get("/users/me/export", bob.cookie);
  const bobText = JSON.stringify(bobsExport.json?.data ?? {});
  check("another member's export does not contain my content", !bobText.includes(`A post by alice ${stamp}`));
  check("another member's export is their own account", bobsExport.json?.data?.account?.username === bob.username);

  // The export must be attributable and versioned, or a support request cannot be answered against it.
  check("export is timestamped and versioned",
    typeof data.exportedAt === "string" && data.formatVersion === 1,
    `${data.formatVersion} @ ${data.exportedAt}`);

  console.log(`\n${fails === 0 ? "ALL CHECKS PASSED" : `${fails} CHECK(S) FAILED`}\n`);
  process.exit(fails === 0 ? 0 : 1);
})();
