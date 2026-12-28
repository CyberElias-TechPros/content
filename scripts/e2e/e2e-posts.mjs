// Posts e2e: attachments, edit, delete — the three things that make a post a real object.
import { fileURLToPath } from "node:url";
import path from "node:path";

// Paths are resolved from this file, not hardcoded: the suites run on a laptop and in CI, and an absolute
// /home/... path is how the two diverge without anyone noticing.
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const dbGlob = () => path.join(REPO, "services/api/.wrangler/state/v3/d1/miniflare-D1DatabaseObject/*.sqlite");

const BASE = "http://127.0.0.1:8787/api/v1";
const ORIGIN = "http://localhost:5173";
const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64");

async function req(method, path, body, cookie, headers = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { Origin: ORIGIN, ...(body && !(body instanceof Uint8Array) ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
    body: body instanceof Uint8Array ? body : body ? JSON.stringify(body) : undefined,
  });
  const sc = res.headers.get("set-cookie");
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json, cookie: sc?.split(";")[0] };
}
const get = (p, c) => req("GET", p, null, c);
const post = (p, b, c, h) => req("POST", p, b, c, h);
const patch = (p, b, c) => req("PATCH", p, b, c);
const del = (p, c) => req("DELETE", p, null, c);

const stamp = Date.now().toString(36);
let fails = 0;
const check = (label, ok, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${extra ? " — " + extra : ""}`);
  if (!ok) fails++;
};

async function user(tag) {
  const username = `${tag}${stamp}`.slice(0, 20);
  const r = await post("/auth/register", {
    email: `${tag}-${stamp}@example.test`, username, password: "CorrectHorseBattery9!",
  });
  return { cookie: r.cookie, username, id: r.json?.data?.user?.id ?? r.json?.data?.id };
}

(async () => {
  const alice = await user("alice");
  const bob = await user("bob");

  // A new community is created as pending_review, and only approved communities accept joins — so promote alice
  // to admin (whose communities are auto-approved) rather than weakening the rule for a test.
  const { execSync } = await import("node:child_process");
  execSync(
    `python3 - <<'PY2'
import sqlite3, glob
db = glob.glob('${dbGlob()}')[0]
con = sqlite3.connect(db)
con.execute("UPDATE users SET role='admin' WHERE username=?", ("${alice.username}",))
con.commit()
PY2`,
    { stdio: "pipe" },
  );
  const relogin = await post("/auth/login", { email: `alice-${stamp}@example.test`, password: "CorrectHorseBattery9!" });
  alice.cookie = relogin.cookie ?? alice.cookie;
  check("two members registered", !!alice.cookie && !!bob.cookie);

  const community = await post("/communities", {
    name: `Media ${stamp}`, slug: `media-${stamp}`.slice(0, 30),
    description: "For testing attachments.", visibility: "public",
  }, alice.cookie);
  const communityId = community.json?.data?.id;
  check("community created", !!communityId, String(community.status));
  const join = await post(`/communities/${communityId}/join`, {}, bob.cookie);
  check("bob can join the approved community", join.json?.data?.status === "active",
    `${join.status} ${join.json?.data?.status ?? join.json?.error?.message ?? ""}`);

  // ---------------------------------------------------------------- upload + attach
  const up = await post("/media?purpose=post", PNG_1PX, alice.cookie, { "Content-Type": "image/png" });
  const mediaId = up.json?.data?.id;
  check("alice uploads an image", up.status === 201 && !!mediaId, String(up.status));

  const created = await post("/posts", {
    communityId, postType: "image", title: "With a picture",
    body: "Here is a photo I made.", mediaIds: [mediaId],
  }, alice.cookie);
  const postId = created.json?.data?.id;
  check("post created with an attachment", (created.status === 201 || created.status === 200) && !!postId,
    `${created.status} ${created.json?.error?.code ?? ""}`);

  const detail = await get(`/posts/${postId}`, alice.cookie);
  const media = detail.json?.data?.media ?? [];
  check("the attachment comes back resolved", media.length === 1 && media[0]?.id === mediaId, `${media.length} item(s)`);
  check("the media URL is renderable and relative", media[0]?.url === `/api/v1/media/${mediaId}`, media[0]?.url ?? "none");
  check("the content type is derived from the bytes", media[0]?.contentType === "image/png", media[0]?.contentType ?? "");

  const losMedia = await post("/posts", {
    communityId, postType: "text", body: "Trying to use someone else's upload.", mediaIds: [mediaId],
  }, bob.cookie);
  check("a member cannot attach another member's upload", losMedia.status === 400,
    `${losMedia.status} ${losMedia.json?.error?.message ?? ""}`);

  const bogus = await post("/posts", {
    communityId, postType: "text", body: "Nonexistent media.", mediaIds: ["00000000-0000-4000-8000-000000000000"],
  }, alice.cookie);
  check("a nonexistent media id is refused", bogus.status === 400, String(bogus.status));

  // ---------------------------------------------------------------- edit
  const strangerEdit = await patch(`/posts/${postId}`, { body: "hijacked" }, bob.cookie);
  check("a stranger cannot edit the post", strangerEdit.status === 403, String(strangerEdit.status));

  const authored = await patch(`/posts/${postId}`, { body: "Here is a photo I made, now with a typo fixed." }, alice.cookie);
  check("the author can edit", authored.status === 200, `${authored.status} ${authored.json?.error?.message ?? ""}`);
  check("editing sets the edited marker", !!authored.json?.data?.edited_at, authored.json?.data?.edited_at ?? "missing");

  const after = await get(`/posts/${postId}`, alice.cookie);
  check("the edit is persisted", (after.json?.data?.body ?? "").includes("typo fixed"));

  const noop = await patch(`/posts/${postId}`, {}, alice.cookie);
  check("an empty edit is a 400, not a silent write", noop.status === 400, String(noop.status));

  // ---------------------------------------------------------------- attachment removal by deleting the media
  const dropMedia = await del(`/media/${mediaId}`, alice.cookie);
  check("the author can delete their upload", dropMedia.status === 204 || dropMedia.status === 200, String(dropMedia.status));
  const afterMediaDrop = await get(`/posts/${postId}`, alice.cookie);
  check("a deleted upload does not resurrect through the post",
    (afterMediaDrop.json?.data?.media ?? []).length === 0, "deleted_at is filtered at read time");

  // ---------------------------------------------------------------- delete
  const strangerDelete = await del(`/posts/${postId}`, bob.cookie);
  check("a stranger cannot delete the post", strangerDelete.status === 403, String(strangerDelete.status));

  const removed = await del(`/posts/${postId}`, alice.cookie);
  check("the author can delete", removed.status === 200 && removed.json?.data?.status === "removed",
    `${removed.status} ${removed.json?.data?.status ?? ""}`);

  const gone = await get(`/posts/${postId}`, alice.cookie);
  check("a deleted post is no longer readable", gone.status === 404, String(gone.status));

  const twice = await del(`/posts/${postId}`, alice.cookie);
  check("deleting twice is not an error worth showing", twice.status === 200, String(twice.status));

  const editRemoved = await patch(`/posts/${postId}`, { body: "resurrect?" }, alice.cookie);
  check("a removed post cannot be edited", editRemoved.status === 409, String(editRemoved.status));

  const feed = await get("/feed?scope=latest&limit=20", alice.cookie);
  const feedHasIt = (feed.json?.data ?? []).some((p) => p.id === postId);
  check("the removed post is out of the feed", !feedHasIt);

  // ---------------------------------------------------------------- cross-member isolation for media
  const bobUpload = await post("/media?purpose=post", PNG_1PX, bob.cookie, { "Content-Type": "image/png" });
  check("bob can upload his own image", bobUpload.status === 201, String(bobUpload.status));
  const bobPost = await post("/posts", {
    communityId, postType: "image", body: "Bob's photo.", mediaIds: [bobUpload.json?.data?.id],
  }, bob.cookie);
  check("bob can attach his own upload", bobPost.status === 201 || bobPost.status === 200, String(bobPost.status));

  console.log(`\n${fails === 0 ? "ALL CHECKS PASSED" : `${fails} CHECK(S) FAILED`}\n`);
  process.exit(fails === 0 ? 0 : 1);
})();
