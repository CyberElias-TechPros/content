/**
 * Recovery-code HTTP surface.
 *
 * A code is the only zero-cost way back into an account that has lost every passkey and
 * has no password. It is deliberately narrow: redeeming one grants a *scoped* session that
 * can install a new credential and nothing else.
 */
import { Router } from "../../lib/router";
import { ok } from "../../lib/response";
import { ApiError } from "../../lib/errors";
import { requireUser } from "../../middleware/permissions";
import { enforceRateLimit } from "../../middleware/rate-limit";
import { sessionCookie } from "../../middleware/auth";
import { sha256Hex } from "../../lib/crypto";
import { issueSession } from "./webauthn";
import { issueRecoveryCodes, recoveryStatus, redeemRecoveryCode } from "./recovery";

export const recoveryRoutes = new Router();

/** Generates a fresh batch. Requires a full session — a recovery session cannot mint more codes. */
recoveryRoutes.post("/auth/recovery/generate", async (ctx) => {
  const user = requireUser(ctx);
  if (ctx.session?.scope === "recovery") {
    throw ApiError.forbidden("Install a new passkey or password before generating recovery codes");
  }
  await enforceRateLimit(ctx, "login", `recovery-generate:${user.id}`);

  const { codes, batchId } = await issueRecoveryCodes(ctx, user.id);
  return ok(ctx, {
    codes,
    batchId,
    // Said in the payload, not just the docs, because the client must be able to warn.
    notice: "Store these somewhere safe. They are shown once and cannot be recovered.",
  }, { status: 201 });
});

recoveryRoutes.get("/auth/recovery/status", async (ctx) => {
  const user = requireUser(ctx);
  return ok(ctx, await recoveryStatus(ctx, user.id));
});

/** Public: redeems a code for a scoped session. */
recoveryRoutes.post("/auth/recovery/redeem", async (ctx) => {
  const ip = ctx.req.headers.get("CF-Connecting-IP") ?? "unknown";
  await enforceRateLimit(ctx, "login", await sha256Hex(`recovery:${ip}`));

  const body = (await ctx.req.json().catch(() => ({}))) as { email?: string; code?: string };
  if (!body.email || !body.code) throw ApiError.validation("Enter your email and a recovery code");

  const { userId } = await redeemRecoveryCode(ctx, { email: body.email, code: body.code });
  const token = await issueSession(ctx, userId, "recovery");

  return ok(ctx, {
    id: userId,
    scope: "recovery",
    next: "Add a new passkey or set a password to finish recovering this account.",
  }, { headers: { "Set-Cookie": sessionCookie(token) } });
}, false);
