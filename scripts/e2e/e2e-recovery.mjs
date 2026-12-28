// End-to-end recovery-code flow against the live API.
// Proves the full lockout path: lose every passkey -> redeem a code -> scoped session ->
// install a new passkey -> full access again.

import { fileURLToPath } from "node:url";
import path from "node:path";

// Paths are resolved from this file, not hardcoded: the suites run on a laptop and in CI, and an absolute
// /home/... path is how the two diverge without anyone noticing.
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const dbGlob = () => path.join(REPO, "services/api/.wrangler/state/v3/d1/miniflare-D1DatabaseObject/*.sqlite");

const BASE = "http://127.0.0.1:8787/api/v1";
const ORIGIN = "http://localhost:5173";
const RP_ID = "localhost";

const enc = new TextEncoder();
const b64u = (b) => Buffer.from(b).toString("base64url");
const fromB64u = (s) => new Uint8Array(Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64"));
const concat = (...a) => { const t = a.reduce((n, x) => n + x.length, 0); const o = new Uint8Array(t); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
const u32 = (v) => new Uint8Array([(v >>> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255]);
const sha256 = async (b) => new Uint8Array(await crypto.subtle.digest("SHA-256", b));
const head = (m, l) => (l < 24 ? [(m << 5) | l] : l < 256 ? [(m << 5) | 24, l] : [(m << 5) | 25, (l >> 8) & 255, l & 255]);
const tstr = (s) => { const b = enc.encode(s); return [...head(3, b.length), ...b]; };
const bstr = (b) => [...head(2, b.length), ...b];
const map = (e) => { const o = head(5, e.length); for (const [k, v] of e) o.push(...tstr(k), ...v); return o; };
function der(raw) {
  const big = (b) => { let v = 0n; for (const x of b) v = (v << 8n) | BigInt(x); return v; };
  const toB = (v) => { let h = v.toString(16); if (h.length % 2) h = "0" + h; return new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16))); };
  const strip = (b) => { let i = 0; while (i < b.length - 1 && b[i] === 0) i++; const s = b.slice(i); return s[0] & 0x80 ? concat(new Uint8Array([0]), s) : s; };
  const r = strip(toB(big(raw.slice(0, 32)))), s = strip(toB(big(raw.slice(32))));
  const seq = concat(new Uint8Array([2, r.length]), r, new Uint8Array([2, s.length]), s);
  return concat(new Uint8Array([0x30, seq.length]), seq);
}
async function newAuthenticator() {
  const keyPair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
  const x = fromB64u(jwk.x), y = fromB64u(jwk.y);
  const cose = new Uint8Array([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 32, ...x, 0x22, 0x58, 32, ...y]);
  return { keyPair, cose, credentialId: crypto.getRandomValues(new Uint8Array(16)) };
}
const authData = async (flags, counter, attested) => {
  const parts = [await sha256(enc.encode(RP_ID)), new Uint8Array([flags]), u32(counter)];
  if (attested) parts.push(attested);
  return concat(...parts);
};
const clientData = (type, challenge) => enc.encode(JSON.stringify({ type, challenge, origin: ORIGIN, crossOrigin: false }));

async function post(path, body, cookie) {
  const res = await fetch(BASE + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body ?? {}),
  });
  const sc = res.headers.get("set-cookie");
  return { status: res.status, json: await res.json(), cookie: sc?.split(";")[0] };
}
async function get(path, cookie) {
  const res = await fetch(BASE + path, { headers: { Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}) } });
  return { status: res.status, json: await res.json() };
}
async function del(path, cookie) {
  const res = await fetch(BASE + path, { method: "DELETE", headers: { Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}) } });
  return { status: res.status, json: await res.json() };
}

async function registerPasskey(userId, challengeId, challenge, auth) {
  const attested = concat(new Uint8Array(16), new Uint8Array([0, auth.credentialId.length]), auth.credentialId, auth.cose);
  const attObj = new Uint8Array(map([["fmt", tstr("none")], ["attStmt", map([])], ["authData", bstr(await authData(0x45, 0, attested))]]));
  return post("/auth/webauthn/signup/verify", {
    userId, challengeId,
    response: {
      id: b64u(auth.credentialId), rawId: b64u(auth.credentialId), type: "public-key", clientExtensionResults: {},
      response: {
        clientDataJSON: b64u(clientData("webauthn.create", challenge)),
        attestationObject: b64u(attObj),
        transports: ["internal"],
      },
    },
  });
}

const stamp = Date.now().toString(36);
const email = `recover-${stamp}@example.com`;
const username = `rc${stamp}`;

(async () => {
  let failures = 0;
  const check = (label, ok, extra = "") => {
    console.log(`${ok ? "PASS" : "FAIL"}  ${label}${extra ? " — " + extra : ""}`);
    if (!ok) failures++;
  };

  // Create a passkey account
  const opts = await post("/auth/webauthn/signup/options", { email, username, displayName: "Recovery Tester" });
  if (opts.status !== 201) { console.log("could not create test account", opts.status, opts.json); process.exit(1); }
  const auth = await newAuthenticator();
  const reg = await registerPasskey(opts.json.data.userId, opts.json.data.challengeId, opts.json.data.options.challenge, auth);
  check("test account created", reg.status === 201 && !!reg.cookie);
  const session = reg.cookie;

  // Generate recovery codes
  const gen = await post("/auth/recovery/generate", {}, session);
  check("recovery codes generated", gen.status === 201 && gen.json.data.codes.length === 10, `status ${gen.status}`);
  const codes = gen.json.data?.codes ?? [];
  check("codes use the documented format", codes.every((c) => /^CS-[2-9A-HJKMNP-TV-Z]{5}-[2-9A-HJKMNP-TV-Z]{5}-[2-9A-HJKMNP-TV-Z]{5}$/.test(c)));
  check("codes are all distinct", new Set(codes).size === 10);

  const status1 = await get("/auth/recovery/status", session);
  check("status reports 10 unused", status1.json.data?.unused === 10 && status1.json.data?.total === 10);

  // Simulate catastrophe: remove the only passkey is blocked, so set a password first,
  // then remove every passkey — exactly what a member who "lost their phone" faces.
  const creds = await get("/auth/webauthn/credentials", session);
  check("credentials expose real metadata", creds.json.data?.credentials?.[0]?.createdAt !== null, JSON.stringify(creds.json.data?.credentials?.[0]?.deviceType));
  await post("/auth/password", { password: "TempPassword123" }, session);
  for (const c of creds.json.data.credentials) await del(`/auth/webauthn/credentials/${c.id}`, session);
  const afterWipe = await get("/auth/webauthn/credentials", session);
  check("all passkeys removed (lockout simulated)", afterWipe.json.data?.count === 0);

  // A wrong code must fail
  const wrong = await post("/auth/recovery/redeem", { email, code: "CS-22222-33333-44444" });
  check("wrong code rejected", wrong.status === 401);

  // Redeem a real code
  const redeem = await post("/auth/recovery/redeem", { email, code: codes[0].toLowerCase() });
  check("valid code redeems (case-insensitive)", redeem.status === 200 && !!redeem.cookie, `status ${redeem.status}`);
  const recoverySession = redeem.cookie;

  const me = await get("/auth/me", recoverySession);
  check("recovery session authenticates", me.status === 200 && me.json.data?.username === username);

  // Scoped session must be crippled
  const feed = await get("/feed?limit=5", recoverySession);
  check("recovery session cannot browse the feed", feed.status === 403, `status ${feed.status}`);
  const rewards = await get("/rewards/me", recoverySession);
  check("recovery session cannot read rewards", rewards.status === 403, `status ${rewards.status}`);
  const genWhileRecovering = await post("/auth/recovery/generate", {}, recoverySession);
  check("recovery session cannot mint more codes", genWhileRecovering.status === 403, `status ${genWhileRecovering.status}`);

  // Replaying the same code must fail (single use)
  const reuse = await post("/auth/recovery/redeem", { email, code: codes[0] });
  check("used code cannot be reused", reuse.status === 401, `status ${reuse.status}`);

  const status2 = await get("/auth/recovery/status", recoverySession);
  check("status decrements to 9 unused", status2.json.data?.unused === 9, `unused=${status2.json.data?.unused}`);

  // Install a new passkey to finish recovery
  const newAuth = await newAuthenticator();
  const regOpts = await post("/auth/webauthn/register/options", {}, recoverySession);
  check("recovery session can request a new passkey", regOpts.status === 200);
  const newReg = await post("/auth/webauthn/register/verify", {
    challengeId: regOpts.json.data.challengeId,
    response: {
      id: b64u(newAuth.credentialId), rawId: b64u(newAuth.credentialId), type: "public-key", clientExtensionResults: {},
      response: {
        clientDataJSON: b64u(clientData("webauthn.create", regOpts.json.data.options.challenge)),
        attestationObject: b64u(new Uint8Array(map([["fmt", tstr("none")], ["attStmt", map([])],
          ["authData", bstr(await authData(0x45, 0, concat(new Uint8Array(16), new Uint8Array([0, newAuth.credentialId.length]), newAuth.credentialId, newAuth.cose)))]]))),
        transports: ["internal"],
      },
    },
  }, recoverySession);
  check("new passkey registered during recovery", newReg.status === 201, `status ${newReg.status}`);
  check("recovery marked complete", newReg.json.data?.recoveryCompleted === true);

  // Session is now full again
  const feed2 = await get("/feed?limit=5", recoverySession);
  check("session restored to full scope", feed2.status === 200, `status ${feed2.status}`);

  // Sign in with the new passkey
  const loginOpts = await post("/auth/webauthn/login/options", { username });
  const ad = await authData(0x05, 1);
  const cd = clientData("webauthn.get", loginOpts.json.data.options.challenge);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, newAuth.keyPair.privateKey, concat(ad, await sha256(cd))));
  const login = await post("/auth/webauthn/login/verify", {
    username, challengeId: loginOpts.json.data.challengeId,
    response: { id: b64u(newAuth.credentialId), rawId: b64u(newAuth.credentialId), type: "public-key", clientExtensionResults: {},
      response: { clientDataJSON: b64u(cd), authenticatorData: b64u(ad), signature: b64u(der(sig)) } },
  });
  check("can sign in with the replacement passkey", login.status === 200 && !!login.cookie, `status ${login.status}`);

  // Unknown email must be indistinguishable from a wrong code
  const unknown = await post("/auth/recovery/redeem", { email: `nobody-${stamp}@example.com`, code: codes[1] });
  check("unknown email fails with the same generic error", unknown.status === 401 && /do not match/.test(unknown.json.error?.message ?? ""));

  console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error("script error", e); process.exit(1); });
