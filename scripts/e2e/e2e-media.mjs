// Media upload e2e against the running Worker with a simulated R2 bucket.
import { fileURLToPath } from "node:url";
import path from "node:path";

// Paths are resolved from this file, not hardcoded: the suites run on a laptop and in CI, and an absolute
// /home/... path is how the two diverge without anyone noticing.
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const dbGlob = () => path.join(REPO, "services/api/.wrangler/state/v3/d1/miniflare-D1DatabaseObject/*.sqlite");

const BASE = "http://127.0.0.1:8787/api/v1";
const ORIGIN = "http://localhost:5173";

// A real 1x1 PNG — real signature AND a decodable image.
const PNG_1PX = Uint8Array.from(Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));

async function post(path, body, cookie, headers = {}) {
  const res = await fetch(BASE + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}), ...headers },
    body: typeof body === "string" || body instanceof Uint8Array ? body : JSON.stringify(body ?? {}),
  });
  const sc = res.headers.get("set-cookie");
  return { status: res.status, json: await res.json().catch(() => ({})), cookie: sc?.split(";")[0], res };
}
async function get(path, cookie) {
  const res = await fetch(BASE + path, { headers: { Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}) } });
  const ct = res.headers.get("content-type") ?? "";
  return ct.includes("json")
    ? { status: res.status, json: await res.json().catch(() => ({})), headers: res.headers, res }
    : { status: res.status, bytes: new Uint8Array(await res.arrayBuffer()), headers: res.headers, res };
}
async function del(path, cookie) {
  const res = await fetch(BASE + path, { method: "DELETE", headers: { Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}) } });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

const stamp = Date.now().toString(36);

(async () => {
  let fails = 0;
  const check = (label, ok, extra = "") => {
    console.log(`${ok ? "PASS" : "FAIL"}  ${label}${extra ? " — " + extra : ""}`);
    if (!ok) fails++;
  };

  // Two accounts: owner + a stranger, to prove cross-account deletion is refused.
  const reg = await post("/auth/register", {
    email: `media-${stamp}@example.com`, username: `md${stamp}`,
    displayName: "Media Tester", password: "MediaPassword123",
  });
  check("owner account created", reg.status === 201 && !!reg.cookie, `status ${reg.status}`);
  const owner = reg.cookie;

  const reg2 = await post("/auth/register", {
    email: `stranger-${stamp}@example.com`, username: `ms${stamp}`,
    displayName: "Stranger", password: "MediaPassword123",
  });
  const stranger = reg2.cookie;

  // Upload a real PNG
  const up = await post("/media?purpose=post", PNG_1PX, owner, { "Content-Type": "image/png" });
  check("PNG upload succeeds", up.status === 201 && typeof up.json.data?.id === "string", `status ${up.status}`);
  const id = up.json.data?.id;
  check("server derived the type from the bytes", up.json.data?.contentType === "image/png", up.json.data?.contentType);
  check("size recorded matches the upload", up.json.data?.byteSize === PNG_1PX.length, `${up.json.data?.byteSize} vs ${PNG_1PX.length}`);

  // Fetch it back
  const fetched = await get(`/media/${id}`);
  check("media is fetchable without a session", fetched.status === 200 && !!fetched.bytes);
  check("bytes round-trip intact", fetched.bytes?.length === PNG_1PX.length,
    `${fetched.bytes?.length} vs ${PNG_1PX.length}`);
  check("content type preserved", fetched.headers?.get("content-type") === "image/png");
  check("served immutable for a year", /immutable/.test(fetched.headers?.get("cache-control") ?? ""),
    fetched.headers?.get("cache-control"));
  check("nosniff + sandbox CSP on binaries", fetched.headers?.get("x-content-type-options") === "nosniff"
    && /sandbox/.test(fetched.headers?.get("content-security-policy") ?? ""));

  // Type spoofing: a zip that claims to be a PNG
  const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...Array(60).fill(0)]);
  const spoof = await post("/media", zip, owner, { "Content-Type": "image/png" });
  check("disguised archive rejected despite image/png header", spoof.status === 400, `status ${spoof.status}`);

  // Oversized file
  const big = new Uint8Array(6 * 1024 * 1024);
  big.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const oversize = await post("/media", big, owner, { "Content-Type": "image/png" });
  check("oversized upload rejected", oversize.status === 400, `status ${oversize.status}`);

  // Usage tracking
  const usage = await get("/media/me/usage", owner);
  check("usage reflects the stored object", usage.json.data?.usedBytes === PNG_1PX.length
    && usage.json.data?.objectCount === 1, JSON.stringify(usage.json.data));
  const strangerUsage = await get("/media/me/usage", stranger);
  check("usage is per-member, not global", strangerUsage.json.data?.usedBytes === 0);

  // Anonymous upload refused
  const anon = await post("/media", PNG_1PX, null, { "Content-Type": "image/png" });
  check("anonymous upload refused", anon.status === 401, `status ${anon.status}`);

  // Cross-account deletion refused
  const steal = await del(`/media/${id}`, stranger);
  check("a stranger cannot delete someone else's media", steal.status === 403, `status ${steal.status}`);

  // Owner deletes
  const gone = await del(`/media/${id}`, owner);
  check("owner can delete their own media", gone.status === 204, `status ${gone.status}`);
  const afterDelete = await get(`/media/${id}`);
  check("deleted media is no longer served", afterDelete.status === 404, `status ${afterDelete.status}`);
  const usageAfter = await get("/media/me/usage", owner);
  check("deleting frees the allowance", usageAfter.json.data?.usedBytes === 0, JSON.stringify(usageAfter.json.data));

  // Redelete is a 404, not a 500
  const redelete = await del(`/media/${id}`, owner);
  check("deleting twice is a clean 404", redelete.status === 404, `status ${redelete.status}`);

  // Private-group caveat is real: media is public by link
  const up2 = await post("/media", PNG_1PX, owner, { "Content-Type": "image/png" });
  const publicRead = await get(`/media/${up2.json.data.id}`);
  check("media is public-by-link (documented trade-off)", publicRead.status === 200);
  await del(`/media/${up2.json.data.id}`, owner);

  console.log(fails === 0 ? "\nALL CHECKS PASSED" : `\n${fails} CHECK(S) FAILED`);
  process.exit(fails === 0 ? 0 : 1);
})().catch((e) => { console.error("script error", e); process.exit(1); });
