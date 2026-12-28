/**
 * SERVER-SIDE permission enforcement. The frontend never decides access.
 * Every rule here is asserted again in the owning module before a write.
 */
import { ApiError } from "../lib/errors";
import { queryOne } from "../lib/db";
import type { Ctx } from "../lib/response";

export type CommunityRole = "owner" | "admin" | "moderator" | "member";

export function requireUser(ctx: Ctx) {
  if (!ctx.user) throw ApiError.unauthenticated();
  return ctx.user;
}

export function requireAdmin(ctx: Ctx) {
  const user = requireUser(ctx);
  if (user.role !== "admin") throw ApiError.forbidden("Admin access required");
  return user;
}

export function requireModerator(ctx: Ctx) {
  const user = requireUser(ctx);
  if (user.role !== "admin" && user.role !== "moderator") throw ApiError.forbidden("Moderator access required");
  return user;
}

export async function getMembership(ctx: Ctx, communityId: string, userId: string) {
  return queryOne<{ role: CommunityRole; status: string }>(
    ctx.env,
    `SELECT role, status FROM community_members WHERE community_id = ? AND user_id = ?`,
    [communityId, userId],
  );
}

/** Throws unless the user can read a community's members-only content. */
export async function requireCommunityAccess(ctx: Ctx, communityId: string) {
  const user = requireUser(ctx);
  const community = await queryOne<{ id: string; visibility: string; status: string; owner_id: string }>(
    ctx.env,
    `SELECT id, visibility, status, owner_id FROM communities WHERE id = ? AND deleted_at IS NULL`,
    [communityId],
  );
  if (!community) throw ApiError.notFound("Community not found");
  if (user.role === "admin" || community.owner_id === user.id) return { user, community, role: "owner" as CommunityRole };

  const membership = await getMembership(ctx, communityId, user.id);
  if (membership?.status === "banned") throw ApiError.forbidden("You are banned from this community");

  if (community.visibility === "public") return { user, community, role: membership?.role ?? null };
  if (membership?.status === "active") return { user, community, role: membership!.role };
  throw ApiError.forbidden("This is a private community");
}

/** Throws unless the user can moderate the community. */
export async function requireCommunityModerator(ctx: Ctx, communityId: string) {
  const user = requireUser(ctx);
  if (user.role === "admin") return user;
  const membership = await getMembership(ctx, communityId, user.id);
  if (membership?.status !== "active" || !["owner", "admin", "moderator"].includes(membership.role)) {
    throw ApiError.forbidden("Community moderator access required");
  }
  return user;
}

/** Two-person rule helper: prevents a report being actioned by its own reporter. */
export function assertNotSelfAction(actorId: string, targetOwnerId: string | null, action: string) {
  if (targetOwnerId && actorId === targetOwnerId) {
    throw ApiError.forbidden(`You cannot ${action} your own content`);
  }
}
