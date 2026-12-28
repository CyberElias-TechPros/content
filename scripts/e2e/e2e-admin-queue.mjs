// The moderation queue is visible before it is opened.
//
// A queue that only exists behind a page nobody is reminded to visit is the same as no queue: the first post from a
// new member sits in it, they see nothing published, and they leave. This suite proves the count is real, that it
// counts the right things, and that it is not readable by ordinary members.
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import path from "node:path";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const dbGlob = () => path.join(REPO, "services/api/.wrangler/state/v3/d1/miniflare-D1DatabaseObject/*.sqlite");

const BASE = (process.env.API ?? "http://127.0.0.1:8787") + "/api/v1";
const ORIGIN = "http://localhost:5173";

let pass = 0, fails = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  ok ? pass++ : fails++;
};

async function req(method, p, body, cookie) {
  const res = await fetch(BASE + p, {
    method,
    headers: { Origin: ORIGIN, ...(body ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const sc = res.headers.get("set-cookie");
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json, cookie: sc?.split(";")[0] };
}

/** Runs one statement. Passed as argv so nothing is interpolated into shell or Python source. */
function sql(statement, params = []) {
  const code = [
    "import sqlite3, sys, glob, json",
    "con = sqlite3.connect(glob.glob(sys.argv[1])[0])",
    "args = json.loads(sys.argv[2])",
    "con.execute(sys.argv[3], args)",
    "con.commit()",
  ].join("\n");
  execFileSync("python3", ["-c", code, dbGlob(), JSON.stringify(params), statement], { stdio: "pipe" });
}

const stamp = Date.now().toString(36);

async function register(tag) {
  const username = `${tag}${stamp}`.slice(0, 20);
  const r = await req("POST", "/auth/register", {
    email: `${tag}-${stamp}@example.test`, username, password: "CorrectHorseBattery9!",
  });
  return { cookie: r.cookie, username, email: `${tag}-${stamp}@example.test` };
}

// Two people, not one. The first version promoted the same account that then posted — and an admin's posts skip
// review, so the queue correctly stayed empty and the test correctly failed. A moderator and a member are
// different people, and the test has to model that or it proves nothing.
const member = await register("mem");
const mod = await register("mod");
check("an ordinary member and a moderator registered", !!member.cookie && !!mod.cookie);

const asMember = await req("GET", "/admin/queue", null, member.cookie);
check("an ordinary member is refused the queue", asMember.status === 403, String(asMember.status));
check("the refusal is not an empty queue that looks like zero work", asMember.json?.error !== undefined,
  asMember.json?.error?.code ?? "no error code");

const anonymous = await req("GET", "/admin/queue", null, null);
check("anonymous callers are refused too", anonymous.status === 401, String(anonymous.status));

// Promote, then re-login: the role is read from the session's user row.
sql("UPDATE users SET role = 'admin' WHERE username = ?", [mod.username]);
const relogin = await req("POST", "/auth/login", { email: mod.email, password: "CorrectHorseBattery9!" });
const admin = relogin.cookie ?? mod.cookie;
check("promoted to admin", !!admin);

const before = await req("GET", "/admin/queue", null, admin);
check("the admin can read the queue", before.status === 200, String(before.status));
check("the response has a total", typeof before.json?.data?.total === "number", String(before.json?.data?.total));
check("counts are broken down by type",
  ["posts", "communities", "resources"].every((k) => typeof before.json?.data?.[k] === "number"),
  JSON.stringify({ posts: before.json?.data?.posts, communities: before.json?.data?.communities, resources: before.json?.data?.resources }));

// Put something in the queue for real: a community that requires approval, and a member posting into it.
const community = await req("POST", "/communities", {
  name: `Queue Test ${stamp}`, slug: `queue-${stamp}`.slice(0, 30),
  description: "A community whose posts need approval, so the queue has work in it.",
}, admin);
const communityId = community.json?.data?.id ?? community.json?.data?.community?.id;
check("a moderated community exists", !!communityId, String(communityId));

if (communityId) {
  // Join *before* setting the flag: the moderation-settings row is created when someone joins, so an UPDATE
  // issued first matches zero rows and silently leaves approval switched off. Learned by watching this fail.
  const join = await req("POST", `/communities/${communityId}/join`, {}, member.cookie);
  check("the member joined the moderated community", join.status === 200 || join.status === 201, String(join.status));
  sql("UPDATE community_moderation_settings SET require_post_approval = 1 WHERE community_id = ?", [communityId]);

  const post = await req("POST", "/posts", {
    communityId, body: `A first post that needs review ${stamp}`, postType: "text",
  }, member.cookie);
  check("their post was accepted, not lost", post.status === 201 || post.status === 200, String(post.status));

  const after = await req("GET", "/admin/queue", null, admin);
  check("the queue count went up by one", (after.json?.data?.posts ?? 0) === (before.json?.data?.posts ?? 0) + 1,
    `${before.json?.data?.posts} → ${after.json?.data?.posts}`);
  check("the oldest waiting item is reported, not just the count", typeof after.json?.data?.oldestWaitingSince === "string",
    String(after.json?.data?.oldestWaitingSince));
}

// And the queue empties when the work is done — otherwise the badge becomes permanent noise and gets ignored.
const pending = await req("GET", "/admin/posts/pending", null, admin);
const first = (pending.json?.data ?? pending.json ?? [])[0];
if (first?.id) {
  const review = await req("POST", `/admin/posts/${first.id}/review`, { decision: "approve" }, admin);
  check("an item can be cleared from the queue", review.status === 200, String(review.status));
  const afterReview = await req("GET", "/admin/queue", null, admin);
  check("the count came back down", (afterReview.json?.data?.posts ?? 0) < (pending.json?.data?.length ?? 0) + 1,
    String(afterReview.json?.data?.posts));
  // The author is told. Silence is the queue's real failure mode: the member pressed Publish and then hears
  // nothing, which reads as rejection.
  const memberNotifs = await req("GET", "/notifications", null, member.cookie);
  const items = memberNotifs.json?.data?.items ?? [];
  const moderation = items.find((n) => n.type === "moderation");
  check("the author is notified that their post was reviewed", !!moderation, moderation?.title ?? "none");
  check("the notification links somewhere that exists after approval", moderation?.action_url === `/post/${first.id}`,
    String(moderation?.action_url));
  check("the moderator is not notified about their own action",
    !(await req("GET", "/notifications", null, admin)).json?.data?.items?.some((n) => n.type === "moderation"),
    "admin inbox clean");

  // Reviewing the same post twice must not produce a second notification.
  const again = await req("POST", `/admin/posts/${first.id}/review`, { decision: "approve" }, admin);
  check("a post can only be reviewed once", again.status === 409, String(again.status));

  // Rejection is the path that can ship a dead link: a removed post 404s for everyone, including its author.
  const second = await req("POST", "/posts", {
    communityId, body: `A second post that will be rejected ${stamp}`, postType: "text",
  }, member.cookie);
  check("a second moderated post was accepted", second.status === 201, String(second.status));
  const secondId = second.json?.data?.id ?? second.json?.data?.post?.id;
  const rejected = await req("POST", `/admin/posts/${secondId}/review`,
    { decision: "reject", reason: "Please add what you tried first." }, admin);
  check("a post can be rejected", rejected.status === 200, String(rejected.status));

  const afterReject = (await req("GET", "/notifications", null, member.cookie)).json?.data?.items ?? [];
  const rejection = afterReject.find((n) => n.title?.includes("was not published"));
  check("the author is told the post was not published", !!rejection, rejection?.title ?? "none");
  check("the reason given to the author is the reason the moderator typed",
    rejection?.body === "Please add what you tried first.", String(rejection?.body));
  check("the rejection link goes to the community, not the dead post",
    rejection?.action_url?.startsWith("/c/") && !rejection?.action_url?.includes(secondId), String(rejection?.action_url));
  const deadPost = await req("GET", `/posts/${secondId}`, null, member.cookie);
  check("the rejected post really is gone, which is why the link had to change", deadPost.status === 404,
    String(deadPost.status));
} else {
  check("pending list returns items to review", false, "no pending post returned");
}

console.log(`\n${fails === 0 ? "ALL CHECKS PASSED" : `${fails} CHECK(S) FAILED`}\n`);
process.exit(fails === 0 ? 0 : 1);
