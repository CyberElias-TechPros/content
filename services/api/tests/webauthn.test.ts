/**
 * WebAuthn verification tests using a SYNTHETIC authenticator.
 *
 * A physical passkey cannot be driven from CI, so this file plays the part of the
 * authenticator: it generates a real P-256 keypair with WebCrypto, builds spec-shaped
 * authenticatorData / clientDataJSON, signs with the private key, and runs the result
 * through the exact verification path the Worker uses.
 *
 * That proves the parts most likely to be wrong: base64url handling, the COSE public key
 * round-trip through storage, origin/rpID pinning, DER signature encoding, and the
 * counter rules. It does not prove a particular browser renders the prompt correctly —
 * that still needs a real device (see docs/IMPLEMENTATION_PLAN.md §2).
 */
import { describe, expect, it, beforeAll } from "vitest";
import { verifyRegistrationResponse, verifyAuthenticationResponse } from "@simplewebauthn/server";
import { fromBase64Url, toBase64Url } from "../src/modules/auth/webauthn";

const RP_ID = "localhost";
const ORIGIN = "http://localhost:5173";

// ---------------------------------------------------------------- minimal CBOR encoder

function cborHead(major: number, length: number): number[] {
  if (length < 24) return [(major << 5) | length];
  if (length < 256) return [(major << 5) | 24, length];
  if (length < 65536) return [(major << 5) | 25, (length >> 8) & 0xff, length & 0xff];
  return [(major << 5) | 26, (length >>> 24) & 0xff, (length >> 16) & 0xff, (length >> 8) & 0xff, length & 0xff];
}

function cborText(value: string): number[] {
  const bytes = new TextEncoder().encode(value);
  return [...cborHead(3, bytes.length), ...bytes];
}

function cborBytes(bytes: Uint8Array): number[] {
  return [...cborHead(2, bytes.length), ...bytes];
}

function cborMap(entries: [string, number[]][]): number[] {
  const out = cborHead(5, entries.length);
  for (const [key, value] of entries) out.push(...cborText(key), ...value);
  return out;
}

function concat(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((n, a) => n + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

function uint32(value: number): Uint8Array {
  return new Uint8Array([(value >>> 24) & 0xff, (value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff]);
}

function bigIntToBytes(value: bigint): Uint8Array {
  let hex = value.toString(16);
  if (hex.length % 2) hex = "0" + hex;
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

/** WebCrypto emits raw r||s; WebAuthn requires DER. Getting this wrong is the classic bug. */
function rawSignatureToDer(raw: Uint8Array): Uint8Array {
  const r = bigIntFromBytes(raw.slice(0, 32));
  const s = bigIntFromBytes(raw.slice(32));
  const rBytes = stripLeadingZero(bigIntToBytes(r));
  const sBytes = stripLeadingZero(bigIntToBytes(s));
  const sequence = concat(
    new Uint8Array([0x02, rBytes.length]), rBytes,
    new Uint8Array([0x02, sBytes.length]), sBytes,
  );
  return concat(new Uint8Array([0x30, sequence.length]), sequence);
}

function bigIntFromBytes(bytes: Uint8Array): bigint {
  let value = 0n;
  for (const b of bytes) value = (value << 8n) | BigInt(b);
  return value;
}

function stripLeadingZero(bytes: Uint8Array): Uint8Array {
  let i = 0;
  while (i < bytes.length - 1 && bytes[i] === 0) i++;
  // DER integers are signed: a high bit requires a 0x00 prefix.
  return bytes[i] & 0x80 ? concat(new Uint8Array([0]), bytes.slice(i)) : bytes.slice(i);
}

// ---------------------------------------------------------------- synthetic authenticator

interface SyntheticAuthenticator {
  credentialId: Uint8Array;
  keyPair: CryptoKeyPair;
  cosePublicKey: Uint8Array; // COSE_Key bytes, as the authenticator would send them
  counter: number;
}

async function createAuthenticator(): Promise<SyntheticAuthenticator> {
  const keyPair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  ) as CryptoKeyPair;

  const jwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
  const x = fromBase64Url(jwk.x!.replace(/\+/g, "-").replace(/\//g, "_"));
  const y = fromBase64Url(jwk.y!.replace(/\+/g, "-").replace(/\//g, "_"));

  // COSE_Key for EC2 / P-256 / ES256 (map(5): kty, alg, crv, x, y).
  // Hand-encoded because COSE is not JSON and the layout is fixed for this algorithm.
  const cose = new Uint8Array([
    0xa5,                   // map(5)
    0x01, 0x02,             // 1 (kty) : 2 (EC2)
    0x03, 0x26,             // 3 (alg) : -7 (ES256)
    0x20, 0x01,             // -1 (crv) : 1 (P-256)
    0x21, 0x58, 32, ...x,   // -2 (x) : 32-byte coordinate
    0x22, 0x58, 32, ...y,   // -3 (y)
  ]);

  const credentialId = crypto.getRandomValues(new Uint8Array(16));
  return { credentialId, keyPair, cosePublicKey: cose, counter: 0 };
}

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as unknown as BufferSource));
}

async function buildAuthData(flags: number, counter: number, attested?: Uint8Array): Promise<Uint8Array> {
  const rpIdHash = await sha256(new TextEncoder().encode(RP_ID));
  const parts = [rpIdHash, new Uint8Array([flags]), uint32(counter)];
  if (attested) parts.push(attested);
  return concat(...parts);
}

function clientDataJSON(type: "webauthn.create" | "webauthn.get", challenge: string): Uint8Array {
  return new TextEncoder().encode(JSON.stringify({ type, challenge, origin: ORIGIN, crossOrigin: false }));
}

// ---------------------------------------------------------------- tests

describe("base64url encoding", () => {
  it("round-trips arbitrary bytes", () => {
    const original = crypto.getRandomValues(new Uint8Array(96));
    const decoded = fromBase64Url(toBase64Url(original));
    expect(Array.from(decoded)).toEqual(Array.from(original));
  });

  it("uses the url-safe alphabet and no padding", () => {
    const bytes = new Uint8Array([251, 255, 190, 0, 1, 2]);
    const encoded = toBase64Url(bytes);
    expect(encoded).not.toContain("+");
    expect(encoded).not.toContain("/");
    expect(encoded).not.toContain("=");
  });
});

describe("registration ceremony", () => {
  let authenticator: SyntheticAuthenticator;

  beforeAll(async () => {
    authenticator = await createAuthenticator();
  });

  it("verifies a correctly formed 'none' attestation and yields the public key", async () => {
    const challenge = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    const aaguid = new Uint8Array(16);
    const credIdLength = new Uint8Array([(authenticator.credentialId.length >> 8) & 0xff, authenticator.credentialId.length & 0xff]);

    const attestedCredentialData = concat(
      aaguid,
      credIdLength,
      authenticator.credentialId,
      authenticator.cosePublicKey,
    );

    // UP (0x01) | UV (0x04) | AT (0x40)
    const authData = await buildAuthData(0x45, 0, attestedCredentialData);

    const attestationObject = new Uint8Array(cborMap([
      ["fmt", cborText("none")],
      ["attStmt", cborMap([])],
      ["authData", cborBytes(authData)],
    ]));

    const result = await verifyRegistrationResponse({
      response: {
        id: toBase64Url(authenticator.credentialId),
        rawId: toBase64Url(authenticator.credentialId),
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: toBase64Url(clientDataJSON("webauthn.create", challenge)),
          attestationObject: toBase64Url(attestationObject),
          transports: ["internal"],
        },
      },
      expectedChallenge: challenge,
      expectedOrigin: [ORIGIN],
      expectedRPID: RP_ID,
      requireUserVerification: true,
    });

    expect(result.verified).toBe(true);
    expect(result.registrationInfo).toBeDefined();
    expect(result.registrationInfo!.credential.id).toBe(toBase64Url(authenticator.credentialId));
    expect(result.registrationInfo!.credential.publicKey.length).toBeGreaterThan(0);

    // The stored key must survive the base64url round-trip unchanged.
    const stored = toBase64Url(result.registrationInfo!.credential.publicKey);
    expect(Array.from(fromBase64Url(stored))).toEqual(
      Array.from(result.registrationInfo!.credential.publicKey),
    );
  });

  it("rejects a challenge the server did not issue", async () => {
    const aaguid = new Uint8Array(16);
    const attestedCredentialData = concat(
      aaguid,
      new Uint8Array([0, authenticator.credentialId.length]),
      authenticator.credentialId,
      authenticator.cosePublicKey,
    );
    const authData = await buildAuthData(0x45, 0, attestedCredentialData);
    const attestationObject = new Uint8Array(cborMap([
      ["fmt", cborText("none")],
      ["attStmt", cborMap([])],
      ["authData", cborBytes(authData)],
    ]));

    await expect(verifyRegistrationResponse({
      response: {
        id: toBase64Url(authenticator.credentialId),
        rawId: toBase64Url(authenticator.credentialId),
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: toBase64Url(clientDataJSON("webauthn.create", "expected-challenge")),
          attestationObject: toBase64Url(attestationObject),
        },
      },
      expectedChallenge: "a-different-challenge",
      expectedOrigin: [ORIGIN],
      expectedRPID: RP_ID,
      requireUserVerification: true,
    })).rejects.toThrow();
  });
});

describe("authentication ceremony", () => {
  let authenticator: SyntheticAuthenticator;
  let storedPublicKey: string;

  beforeAll(async () => {
    authenticator = await createAuthenticator();
    const challenge = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    const attestedCredentialData = concat(
      new Uint8Array(16),
      new Uint8Array([(authenticator.credentialId.length >> 8) & 0xff, authenticator.credentialId.length & 0xff]),
      authenticator.credentialId,
      authenticator.cosePublicKey,
    );
    const authData = await buildAuthData(0x45, 0, attestedCredentialData);
    const attestationObject = new Uint8Array(cborMap([
      ["fmt", cborText("none")],
      ["attStmt", cborMap([])],
      ["authData", cborBytes(authData)],
    ]));

    const registration = await verifyRegistrationResponse({
      response: {
        id: toBase64Url(authenticator.credentialId),
        rawId: toBase64Url(authenticator.credentialId),
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: toBase64Url(clientDataJSON("webauthn.create", challenge)),
          attestationObject: toBase64Url(attestationObject),
        },
      },
      expectedChallenge: challenge,
      expectedOrigin: [ORIGIN],
      expectedRPID: RP_ID,
      requireUserVerification: true,
    });

    // Exactly what we persist and later read back out of D1.
    storedPublicKey = toBase64Url(registration.registrationInfo!.credential.publicKey);
  });

  async function signAssertion(challenge: string, counter: number, tamper = false) {
    const authData = await buildAuthData(0x05, counter); // UP | UV
    const clientData = clientDataJSON("webauthn.get", challenge);
    const clientDataHash = await sha256(clientData);
    const signatureBase = concat(authData, clientDataHash);

    const rawSignature = new Uint8Array(await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      authenticator.keyPair.privateKey,
      signatureBase as unknown as BufferSource,
    ));
    const signature = rawSignatureToDer(rawSignature);

    if (tamper) authData[32] ^= 0xff; // corrupt the flags byte after signing

    return {
      id: toBase64Url(authenticator.credentialId),
      rawId: toBase64Url(authenticator.credentialId),
      type: "public-key",
      clientExtensionResults: {},
      response: {
        clientDataJSON: toBase64Url(clientData),
        authenticatorData: toBase64Url(authData),
        signature: toBase64Url(signature),
      },
    };
  }

  it("accepts a valid assertion and reports the new counter", async () => {
    const challenge = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    const response = await signAssertion(challenge, 7);

    const result = await verifyAuthenticationResponse({
      response: response as never,
      expectedChallenge: challenge,
      expectedOrigin: [ORIGIN],
      expectedRPID: RP_ID,
      credential: {
        id: toBase64Url(authenticator.credentialId),
        publicKey: fromBase64Url(storedPublicKey),
        counter: 0,
        transports: ["internal"],
      },
      requireUserVerification: true,
    });

    expect(result.verified).toBe(true);
    expect(result.authenticationInfo.newCounter).toBe(7);
  });

  it("rejects a signature made for a different challenge (replay)", async () => {
    const realChallenge = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    const response = await signAssertion(realChallenge, 8);

    await expect(verifyAuthenticationResponse({
      response: response as never,
      expectedChallenge: toBase64Url(crypto.getRandomValues(new Uint8Array(32))),
      expectedOrigin: [ORIGIN],
      expectedRPID: RP_ID,
      credential: {
        id: toBase64Url(authenticator.credentialId),
        publicKey: fromBase64Url(storedPublicKey),
        counter: 7,
        transports: ["internal"],
      },
      requireUserVerification: true,
    })).rejects.toThrow();
  });

  it("rejects a tampered authenticatorData", async () => {
    const challenge = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    const response = await signAssertion(challenge, 9, true);

    await expect(verifyAuthenticationResponse({
      response: response as never,
      expectedChallenge: challenge,
      expectedOrigin: [ORIGIN],
      expectedRPID: RP_ID,
      credential: {
        id: toBase64Url(authenticator.credentialId),
        publicKey: fromBase64Url(storedPublicKey),
        counter: 8,
        transports: ["internal"],
      },
      requireUserVerification: true,
    })).rejects.toThrow();
  });

  it("rejects an assertion whose origin does not match the pinned origin", async () => {
    const challenge = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    const authData = await buildAuthData(0x05, 10);
    const clientData = new TextEncoder().encode(JSON.stringify({
      type: "webauthn.get",
      challenge,
      origin: "https://createsphere.evil.example",
      crossOrigin: false,
    }));
    const clientDataHash = await sha256(clientData);
    const rawSignature = new Uint8Array(await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      authenticator.keyPair.privateKey,
      concat(authData, clientDataHash) as unknown as BufferSource,
    ));

    await expect(verifyAuthenticationResponse({
      response: {
        id: toBase64Url(authenticator.credentialId),
        rawId: toBase64Url(authenticator.credentialId),
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: toBase64Url(clientData),
          authenticatorData: toBase64Url(authData),
          signature: toBase64Url(rawSignatureToDer(rawSignature)),
        },
      } as never,
      expectedChallenge: challenge,
      expectedOrigin: [ORIGIN],
      expectedRPID: RP_ID,
      credential: {
        id: toBase64Url(authenticator.credentialId),
        publicKey: fromBase64Url(storedPublicKey),
        counter: 9,
        transports: ["internal"],
      },
      requireUserVerification: true,
    })).rejects.toThrow();
  });

  it("refuses an assertion produced by a different private key", async () => {
    const impostor = await createAuthenticator();
    const challenge = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    const authData = await buildAuthData(0x05, 11);
    const clientData = clientDataJSON("webauthn.get", challenge);
    const clientDataHash = await sha256(clientData);
    const rawSignature = new Uint8Array(await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      impostor.keyPair.privateKey,
      concat(authData, clientDataHash) as unknown as BufferSource,
    ));

    // Signature mismatch is reported as verified: false rather than thrown, so the
    // server checks the flag — completeAuthentication() throws on `!verified` for this reason.
    const result = await verifyAuthenticationResponse({
      response: {
        id: toBase64Url(authenticator.credentialId),
        rawId: toBase64Url(authenticator.credentialId),
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: toBase64Url(clientData),
          authenticatorData: toBase64Url(authData),
          signature: toBase64Url(rawSignatureToDer(rawSignature)),
        },
      } as never,
      expectedChallenge: challenge,
      expectedOrigin: [ORIGIN],
      expectedRPID: RP_ID,
      credential: {
        id: toBase64Url(authenticator.credentialId),
        publicKey: fromBase64Url(storedPublicKey),
        counter: 10,
        transports: ["internal"],
      },
      requireUserVerification: true,
    });

    expect(result.verified).toBe(false);
  });
});
