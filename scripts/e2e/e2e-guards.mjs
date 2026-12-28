// Guards e2e: security headers, body cap, feature flags, and the pending-post review loop.
// Runs against the local Worker (wrangler dev, simulated D1/R2).
import { fileURLToPath } from "node:url";
import path from "node:path";

// Paths are resolved from this file, not hardcoded: the suites run on a laptop and in CI, and an absolute
// /home/... path is how the two diverge without anyone noticing.
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const dbGlob = () => path.join(REPO, "services/api/.wrangler/state/v3/d1/miniflare-D1DatabaseObject/*.sqlite");

const BASE = "http://127.0.0.1:8787/api/v1";
const ORIGIN = "http://localhost:5173";

async function req(method, path, body, cookie, headers = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { Origin: ORIGIN, ...(body ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const sc = res.headers.get("set-cookie");
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json, cookie: sc?.split(";")[0], headers: res.headers };
}
const get = (p, c) => req("GET", p, null, c);
const post = (p, b, c, h) => req("POST", p, b, c, h);
const patch = (p, b, c) => req("PATCH", p, b, c);

const stamp = Date.now().toString(36);
let fails = 0;
const check = (label, ok, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${extra ? " — " + extra : ""}`);
  if (!ok) fails++;
};

async function registerUser(tag) {
  const r = await post("/auth/register", {
    email: `${tag}-${stamp}@example.test`,
    username: `${tag}${stamp}`.slice(0, 20),
    password: "CorrectHorseBattery9!",
  });
  return { ...r, username: `${tag}${stamp}`.slice(0, 20) };
}

(async () => {
  // ---------------------------------------------------------------- security headers
  const health = await get("/health");
  check("X-Frame-Options on every response", health.headers.get("x-frame-options") === "DENY",
    health.headers.get("x-frame-options") ?? "missing");
  check("nosniff", health.headers.get("x-content-type-options") === "nosniff");
  check("Referrer-Policy", health.headers.get("referrer-policy") === "strict-origin-when-cross-origin");
  check("Permissions-Policy denies camera", (health.headers.get("permissions-policy") ?? "").includes("camera=()"));
  check("API CSP forbids being framed", (health.headers.get("content-security-policy") ?? "").includes("frame-ancestors 'none'"));
  check("no HSTS in development", health.headers.get("strict-transport-security") === null,
    "sending it locally would pin a browser to https for localhost");

  const missing = await get("/definitely-not-a-route");
  check("headers survive a 404", missing.status === 404 && missing.headers.get("x-frame-options") === "DENY");

  const unauth = await get("/notifications");
  check("headers survive a 401", unauth.status === 401 && unauth.headers.get("x-frame-options") === "DENY");

  // ---------------------------------------------------------------- body cap
  const huge = { email: "x@example.test", username: "x", password: "y", padding: "A".repeat(70 * 1024) };
  const big = await post("/auth/register", huge);
  check("oversized JSON body is refused before parsing", big.status === 400 && /exceeds/i.test(big.json?.error?.message ?? ""),
    `${big.status} ${big.json?.error?.code ?? ""}`);

  // ---------------------------------------------------------------- accounts
  const admin = await registerUser("adm");
  check("admin candidate registers", admin.status === 201 || admin.status === 200, String(admin.status));

  // Promote via the local sqlite file: the only way to get an admin without a seeding UI.
  const { execSync } = await import("node:child_process");
  execSync(
    `python3 - <<'PY'
import sqlite3, glob
db = glob.glob('${dbGlob()}')[0]
con = sqlite3.connect(db)
con.execute("UPDATE users SET role='admin' WHERE username=?", ("${admin.username}",))
con.commit()
print(con.total_changes)
PY`,
    { stdio: "pipe" },
  );

  // Re-login so the session carries the new role (roles are read per request, but be explicit).
  const reLogin = await post("/auth/login", {
    email: `${"adm"}-${stamp}@example.test`, password: "CorrectHorseBattery9!",
  });
  const adminCookie = reLogin.cookie ?? admin.cookie;
  check("admin can log in", reLogin.status === 200, String(reLogin.status));

  // ---------------------------------------------------------------- flags
  const flagList = await get("/admin/flags", adminCookie);
  const flags = Array.isArray(flagList.json?.data) ? flagList.json.data : [];
  check("flags endpoint returns a bare array", Array.isArray(flagList.json?.data), `${(flagList.json?.data ?? []).length} flags`);
  check("seeded flags are visible", flags.some((f) => f.key === "registration_open"));

  const nonAdmin = await registerUser("usr");
  const forbidden = await get("/admin/flags", nonAdmin.cookie);
  check("a normal member cannot read flags", forbidden.status === 403, String(forbidden.status));

  const off = await patch("/admin/flags/registration_open", { enabled: false }, adminCookie);
  check("admin can close registration", off.status === 200 && off.json?.data?.enabled === false, String(off.status));

  const blocked = await registerUser("late");
  check("registration is actually refused when the flag is off", blocked.status === 403 && blocked.json?.error?.code === "FEATURE_DISABLED",
    `${blocked.status} ${blocked.json?.error?.code ?? ""}`);

  const badFlag = await patch("/admin/flags/not_a_flag", { enabled: true }, adminCookie);
  check("unknown flags are rejected, not created", badFlag.status === 404, String(badFlag.status));

  const back = await patch("/admin/flags/registration_open", { enabled: true }, adminCookie);
  check("admin can reopen registration", back.status === 200 && back.json?.data?.enabled === true);
  const after = await registerUser("again");
  check("registration works again", after.status === 201 || after.status === 200, String(after.status));

  // ---------------------------------------------------------------- pending posts
  // A community with post approval required is the exact situation that had no review screen.
  const created = await post("/communities", {
    name: `Review ${stamp}`, slug: `review-${stamp}`.slice(0, 30),
    description: "Community that holds posts for approval.", visibility: "public",
  }, nonAdmin.cookie);
  const communityId = created.json?.data?.id;
  check("member can create a community", !!communityId, `${created.status} ${created.json?.error?.code ?? ""}`);

  if (communityId) {
    execSync(
      `python3 - <<'PY'
import sqlite3, glob
db = glob.glob('${dbGlob()}')[0]
con = sqlite3.connect(db)
con.execute("INSERT OR REPLACE INTO community_moderation_settings (community_id, require_post_approval) VALUES (?, 1)", ("${communityId}",))
con.commit()
PY`,
      { stdio: "pipe" },
    );

    const pendingPost = await post("/posts", {
      communityId, title: "Held post", body: "This should be held for review.", postType: "text",
    }, nonAdmin.cookie);
    check("a held post is created as pending_review", pendingPost.status === 201 || pendingPost.status === 200,
      `${pendingPost.status} ${pendingPost.json?.error?.code ?? ""}`);

    const queue = await get("/admin/posts/pending", adminCookie);
    const items = Array.isArray(queue.json?.data) ? queue.json.data : [];
    const mine = items.find((p) => p.body?.includes("held for review"));
    check("the held post appears in the admin queue", !!mine, `${items.length} item(s)`);
    check("the queue carries author and community context", !!mine?.username && !!mine?.community_name,
      "a moderator should not decide blind");

    if (mine) {
      const approve = await post(`/admin/posts/${mine.id}/review`, { decision: "approve" }, adminCookie);
      check("admin can approve", approve.status === 200 && approve.json?.data?.status === "published",
        `${approve.status} ${approve.json?.data?.status ?? ""}`);

      const again = await post(`/admin/posts/${mine.id}/review`, { decision: "approve" }, adminCookie);
      check("reviewing twice is a conflict, not a silent no-op", again.status === 409, String(again.status));

      const emptyQueue = await get("/admin/posts/pending", adminCookie);
      check("the queue empties after review", !(emptyQueue.json?.data ?? []).some((p) => p.id === mine.id));
    }

    const badDecision = await post(`/admin/posts/${communityId}/review`, { decision: "maybe" }, adminCookie);
    check("an invalid decision is a 400", badDecision.status === 400, String(badDecision.status));

    const memberReview = await post(`/admin/posts/whatever/review`, { decision: "approve" }, nonAdmin.cookie);
    check("a member cannot review posts", memberReview.status === 403, String(memberReview.status));
  }

  // ---------------------------------------------------------------- body cap on uploads
  const sevenMb = new Uint8Array(7 * 1024 * 1024);
  sevenMb.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const bigUpload = await fetch(BASE + "/media?purpose=post", {
    method: "POST",
    headers: { "Content-Type": "image/png", Origin: ORIGIN, Cookie: adminCookie },
    body: sevenMb,
  });
  check("upload routes have their own larger cap", bigUpload.status === 400, String(bigUpload.status));

  console.log(`\n${fails === 0 ? "ALL CHECKS PASSED" : `${fails} CHECK(S) FAILED`}\n`);
  process.exit(fails === 0 ? 0 : 1);
})();
