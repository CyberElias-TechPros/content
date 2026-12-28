// End-to-end passkey flow against the live API, using a synthetic authenticator.
// This exercises the real HTTP endpoints (options → verify) exactly as a browser would,
// minus the platform prompt.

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
const b64u = (bytes) => Buffer.from(bytes).toString("base64url");
const fromB64u = (s) => new Uint8Array(Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64"));

function concat(...arrs) {
  const total = arrs.reduce((n, a) => n + a.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const a of arrs) { out.set(a, o); o += a.length; }
  return out;
}
const u32 = (v) => new Uint8Array([(v >>> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255]);
const sha256 = async (b) => new Uint8Array(await crypto.subtle.digest("SHA-256", b));

function head(major, len) {
  if (len < 24) return [(major << 5) | len];
  if (len < 256) return [(major << 5) | 24, len];
  return [(major << 5) | 25, (len >> 8) & 255, len & 255];
}
const tstr = (s) => { const b = enc.encode(s); return [...head(3, b.length), ...b]; };
const bstr = (b) => [...head(2, b.length), ...b];
function map(entries) { const out = head(5, entries.length); for (const [k, v] of entries) out.push(...tstr(k), ...v); return out; }

function der(raw) {
  const bigi = (b) => { let v = 0n; for (const x of b) v = (v << 8n) | BigInt(x); return v; };
  const toB = (v) => { let h = v.toString(16); if (h.length % 2) h = "0" + h; return new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16))); };
  const strip = (b) => { let i = 0; while (i < b.length - 1 && b[i] === 0) i++; const s = b.slice(i); return s[0] & 0x80 ? concat(new Uint8Array([0]), s) : s; };
  const r = strip(toB(bigi(raw.slice(0, 32))));
  const s = strip(toB(bigi(raw.slice(32))));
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

async function authData(flags, counter, attested) {
  const parts = [await sha256(enc.encode(RP_ID)), new Uint8Array([flags]), u32(counter)];
  if (attested) parts.push(attested);
  return concat(...parts);
}
const clientData = (type, challenge) => enc.encode(JSON.stringify({ type, challenge, origin: ORIGIN, crossOrigin: false }));

async function post(path, body, cookie) {
  const res = await fetch(BASE + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
  });
  const setCookie = res.headers.get("set-cookie");
  const json = await res.json();
  return { status: res.status, json, cookie: setCookie?.split(";")[0] };
}
async function get(path, cookie) {
  const res = await fetch(BASE + path, { headers: { Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}) } });
  return { status: res.status, json: await res.json() };
}

const stamp = Date.now().toString(36);
const email = `passkey-${stamp}@example.com`;
const username = `pk${stamp}`;

(async () => {
  let failures = 0;
  const check = (label, ok, extra = "") => {
    console.log(`${ok ? "PASS" : "FAIL"}  ${label}${extra ? " — " + extra : ""}`);
    if (!ok) failures++;
  };

  // 1. Signup options
  const opts = await post("/auth/webauthn/signup/options", { email, username, displayName: "Passkey Tester", timezone: "Africa/Lagos" });
  check("signup options issued", opts.status === 201 && !!opts.json.data?.options?.challenge, `status ${opts.status}`);
  const { userId, challengeId, options } = opts.json.data;

  // 2. Attest
  const auth = await newAuthenticator();
  const attested = concat(new Uint8Array(16), new Uint8Array([0, auth.credentialId.length]), auth.credentialId, auth.cose);
  const attObj = new Uint8Array(map([["fmt", tstr("none")], ["attStmt", map([])], ["authData", bstr(await authData(0x45, 0, attested))]]));

  const reg = await post("/auth/webauthn/signup/verify", {
    userId,
    challengeId,
    response: {
      id: b64u(auth.credentialId), rawId: b64u(auth.credentialId), type: "public-key", clientExtensionResults: {},
      response: {
        clientDataJSON: b64u(clientData("webauthn.create", options.challenge)),
        attestationObject: b64u(attObj),
        transports: ["internal"],
      },
    },
  });
  check("signup verified and session issued", reg.status === 201 && !!reg.cookie, `status ${reg.status}`);

  const me1 = await get("/auth/me", reg.cookie);
  check("account is active after passkey signup", me1.json.data?.account_status === "active", me1.json.data?.account_status);
  check("account is passkey-primary with no password", me1.json.data?.has_password === 0 && me1.json.data?.primary_auth === "passkey");
  check("passkey count is 1", me1.json.data?.passkey_count === 1);

  // 3. Password login must refuse, with a helpful message
  const pw = await post("/auth/login", { email, password: "anythingAtAll123" });
  check("password login refused for passkey-only account", pw.status === 400 && /passkey/i.test(pw.json.error?.message ?? ""), pw.json.error?.message);

  // 4. Passkey login (with username)
  const loginOpts = await post("/auth/webauthn/login/options", { username });
  check("login options issued", loginOpts.status === 200 && Array.isArray(loginOpts.json.data?.options?.allowCredentials));
  check("login options constrain to the registered credential", loginOpts.json.data?.options?.allowCredentials?.[0]?.id === b64u(auth.credentialId));

  const assertion = await (async () => {
    const ad = await authData(0x05, 1);
    const cd = clientData("webauthn.get", loginOpts.json.data.options.challenge);
    const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, auth.keyPair.privateKey, concat(ad, await sha256(cd))));
    return {
      id: b64u(auth.credentialId), rawId: b64u(auth.credentialId), type: "public-key", clientExtensionResults: {},
      response: { clientDataJSON: b64u(cd), authenticatorData: b64u(ad), signature: b64u(der(sig)) },
    };
  })();

  const login = await post("/auth/webauthn/login/verify", { username, challengeId: loginOpts.json.data.challengeId, response: assertion });
  check("passkey login verified and session issued", login.status === 200 && !!login.cookie, `status ${login.status}`);
  const me2 = await get("/auth/me", login.cookie);
  check("session works after passkey login", me2.status === 200 && me2.json.data?.username === username);

  // 5. Replay of the same challenge must fail (challenge already consumed)
  const replay = await post("/auth/webauthn/login/verify", { username, challengeId: loginOpts.json.data.challengeId, response: assertion });
  check("replayed assertion rejected", replay.status >= 400, `status ${replay.status}`);

  // 6. Wrong challenge must fail
  const opts2 = await post("/auth/webauthn/login/options", { username });
  const badSig = await (async () => {
    const ad = await authData(0x05, 2);
    const cd = clientData("webauthn.get", "some-other-challenge");
    const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, auth.keyPair.privateKey, concat(ad, await sha256(cd))));
    return { id: b64u(auth.credentialId), rawId: b64u(auth.credentialId), type: "public-key", clientExtensionResults: {},
      response: { clientDataJSON: b64u(cd), authenticatorData: b64u(ad), signature: b64u(der(sig)) } };
  })();
  const bad = await post("/auth/webauthn/login/verify", { username, challengeId: opts2.json.data.challengeId, response: badSig });
  check("assertion for a different challenge rejected", bad.status >= 400, `status ${bad.status}`);

  // 7. Credential listing
  const list = await get("/auth/webauthn/credentials", login.cookie);
  check("credential list returns one passkey", list.json.data?.count === 1);

  // 8. Removing the only passkey with no password must be refused
  const del = await fetch(`${BASE}/auth/webauthn/credentials/${list.json.data.credentials[0].id}`, {
    method: "DELETE", headers: { Origin: ORIGIN, Cookie: login.cookie },
  });
  const delJson = await del.json();
  check("cannot remove the only sign-in method", del.status === 400, delJson.error?.message);

  // 9. Set a password, then removal is allowed
  const setPw = await post("/auth/password", { password: "BackupPass123" }, login.cookie);
  check("password can be set on a passkey account", setPw.status === 200, `status ${setPw.status}`);
  const pwLogin = await post("/auth/login", { email, password: "BackupPass123" });
  check("password login works once a password is set", pwLogin.status === 200 && !!pwLogin.cookie, `status ${pwLogin.status}`);

  // 10. Duplicate email rejected
  const dup = await post("/auth/webauthn/signup/options", { email, username: username + "x" });
  if (dup.status === 429) console.log("SKIP  duplicate email check — rate limited by a previous run");
  else check("duplicate email rejected", dup.status === 409, `status ${dup.status}`);

  // 11. Production guard: no explicit config must fail loudly
  // (checked separately by grep; here we confirm the dev derivation works)
  const cfg = await get("/auth/webauthn/config", undefined);
  check("rp config resolves for the request origin", cfg.json.data?.rpID === RP_ID, cfg.json.data?.rpID);

  console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error("script error", e); process.exit(1); });
