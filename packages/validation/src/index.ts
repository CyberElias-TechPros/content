/**
 * @createsphere/validation — shared Zod schemas.
 * Used by BOTH the API (authoritative) and the web app (early feedback).
 * Server always re-validates; client validation is UX only.
 */
import { z } from "zod";

/**
 * Opaque entity id. Runtime ids are UUIDs; seed/imported ids are readable slugs.
 * The format is intentionally not UUID-only — ids are TEXT in the schema and must
 * never be assumed to be UUIDs by clients.
 */
export const idSchema = z.string().regex(/^[A-Za-z0-9_-]{3,64}$/, "Invalid id");

export const usernameSchema = z
  .string()
  .min(3, "Username must be at least 3 characters")
  .max(30)
  .regex(/^[a-z0-9_]+$/, "Lowercase letters, numbers and underscores only");

export const emailSchema = z.string().email("Invalid email address").max(254);

export const passwordSchema = z
  .string()
  .min(10, "Password must be at least 10 characters")
  .max(128)
  .regex(/[A-Z]/, "Include an uppercase letter")
  .regex(/[a-z]/, "Include a lowercase letter")
  .regex(/[0-9]/, "Include a number");

export const registerSchema = z.object({
  email: emailSchema,
  username: usernameSchema,
  password: passwordSchema,
  displayName: z.string().min(1).max(80).optional(),
  timezone: z.string().max(64).default("UTC"),
  locale: z.string().max(16).default("en"),
});

export const passkeySignupSchema = z.object({
  email: emailSchema,
  username: usernameSchema,
  displayName: z.string().min(1).max(80).optional(),
  timezone: z.string().max(64).default("UTC"),
  locale: z.string().max(16).default("en"),
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
});

export const updateProfileSchema = z.object({
  displayName: z.string().min(1).max(80).optional(),
  bio: z.string().max(500).nullable().optional(),
  visibility: z.enum(["public", "private"]).optional(),
  countryCode: z.string().length(2).nullable().optional(),
  timezone: z.string().max(64).optional(),
  locale: z.string().max(16).optional(),
});

export const onboardingSchema = z.object({
  interests: z.array(z.string().max(64)).max(20).default([]),
  joinCommunitySlugs: z.array(z.string().max(64)).max(10).default([]),
});

export const createCommunitySchema = z.object({
  name: z.string().min(3).max(80),
  slug: z
    .string()
    .min(3)
    .max(80)
    .regex(/^[a-z0-9-]+$/, "Slug: lowercase letters, numbers and hyphens"),
  description: z.string().max(1000).optional(),
  visibility: z.enum(["public", "private", "unlisted"]).default("public"),
  joinPolicy: z.enum(["open", "approval", "invite_only"]).default("open"),
  categoryId: idSchema.nullable().optional(),
  rules: z.array(z.string().max(300)).max(20).default([]),
});

export const createPostSchema = z.object({
  communityId: idSchema,
  postType: z.enum(["text", "image", "link", "question", "resource", "showcase", "announcement"]).default("text"),
  title: z.string().max(200).nullable().optional(),
  body: z.string().min(1).max(20000),
  visibility: z.enum(["public", "members_only"]).default("public"),
  /** Already-uploaded media, in display order. Ownership is verified server-side, never trusted from here. */
  mediaIds: z.array(idSchema).max(4).default([]),
});

/** Editing: the same fields someone might fix a typo in, minus the ones that would rewrite history. */
export const updatePostSchema = z.object({
  title: z.string().max(200).nullable().optional(),
  body: z.string().min(1).max(20000).optional(),
  visibility: z.enum(["public", "members_only"]).optional(),
  mediaIds: z.array(idSchema).max(4).optional(),
});

export const createCommentSchema = z.object({
  body: z.string().min(1).max(5000),
  parentCommentId: idSchema.nullable().optional(),
});

export const reportSchema = z.object({
  targetType: z.enum(["post", "comment", "resource", "profile", "community"]),
  targetId: idSchema,
  reason: z.string().min(3).max(200),
  details: z.string().max(2000).optional(),
});

export const paginationSchema = z.object({
  cursor: z.string().max(512).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const createProjectSchema = z.object({
  workflowSlug: z.string().max(120),
  title: z.string().min(1).max(200).optional(),
});

export const submitGameResultSchema = z.object({
  sessionId: idSchema,
  score: z.number().int().min(0).max(100000),
  result: z.record(z.unknown()).optional(),
  idempotencyKey: z.string().min(8).max(128),
});

export const updatePreferencesSchema = z.object({
  notificationSettings: z.record(z.unknown()).optional(),
  privacySettings: z.record(z.unknown()).optional(),
  accessibilitySettings: z.record(z.unknown()).optional(),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type CreateCommunityInput = z.infer<typeof createCommunitySchema>;
export type CreatePostInput = z.infer<typeof createPostSchema>;
export type CreateCommentInput = z.infer<typeof createCommentSchema>;
