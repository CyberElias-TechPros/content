/**
 * Client-side passkey helpers.
 *
 * @simplewebauthn/browser handles the platform prompt (Touch ID, Windows Hello,
 * Android screen lock, security keys). Everything here degrades gracefully: if the
 * browser has no WebAuthn support, callers show the password path instead.
 */
import {
  browserSupportsWebAuthn,
  platformAuthenticatorIsAvailable,
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";
import { api } from "./api";

export function passkeysSupported(): boolean {
  try {
    return browserSupportsWebAuthn();
  } catch {
    return false;
  }
}

/** True when this device has a built-in authenticator (Face ID / Touch ID / Hello). */
export async function hasPlatformAuthenticator(): Promise<boolean> {
  try {
    return await platformAuthenticatorIsAvailable();
  } catch {
    return false;
  }
}

function passkeyUnavailable(err: unknown): string | null {
  const name = (err as { name?: string })?.name;
  if (name === "NotAllowedError") return "Passkey prompt was dismissed or timed out.";
  if (name === "NotSupportedError") return "This browser cannot create a passkey. Try adding a password instead.";
  if (name === "SecurityError") return "This site's address does not match the passkey configuration.";
  if (name === "InvalidStateError") return "That passkey is already registered on this device.";
  return null;
}

export interface PasskeySignupInput {
  email: string;
  username: string;
  displayName?: string;
  timezone?: string;
  locale?: string;
}

/** Creates a passkey-only account. No password is ever set or transmitted. */
export async function signUpWithPasskey(input: PasskeySignupInput) {
  const start = (await api.signupPasskeyOptions(input)) as { userId: string; challengeId: string; options: unknown };
  let registration;
  try {
    registration = await startRegistration({ optionsJSON: start.options as never });
  } catch (err) {
    throw new Error(passkeyUnavailable(err) ?? "Could not create a passkey.");
  }
  return (await api.signupPasskeyVerify({
    userId: start.userId,
    challengeId: start.challengeId,
    response: registration,
  })) as {
    id: string;
    username: string;
    onboardingRequired?: boolean;
  };
}

/** Signs in with a passkey. Pass a username to narrow the choice, or omit for discoverable sign-in. */
export async function signInWithPasskey(username?: string) {
  const start = (await api.passkeyLoginOptions(username ? { username } : {})) as {
    challengeId: string;
    options: unknown;
  };
  let assertion;
  try {
    assertion = await startAuthentication({ optionsJSON: start.options as never });
  } catch (err) {
    throw new Error(passkeyUnavailable(err) ?? "Passkey sign-in failed.");
  }
  return (await api.passkeyLoginVerify({
    username,
    challengeId: start.challengeId,
    response: assertion,
  })) as { id: string; method: string };
}

/** Adds an additional passkey to the signed-in account. */
export async function addPasskey(nickname?: string) {
  const start = (await api.registerPasskeyOptions()) as { challengeId: string; options: unknown };
  let registration;
  try {
    registration = await startRegistration({ optionsJSON: start.options as never });
  } catch (err) {
    throw new Error(passkeyUnavailable(err) ?? "Could not add this passkey.");
  }
  return (await api.registerPasskeyVerify({
    challengeId: start.challengeId,
    response: registration,
    nickname,
  })) as {
    credentialId: string;
    deviceType?: string;
    backedUp?: boolean;
  };
}
