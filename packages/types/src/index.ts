/**
 * @createsphere/types — shared domain types (mirrors D1 schema + API contracts).
 * Keep in sync with services/api/migrations/*.sql and docs/MASTER_ARCHITECTURE.md.
 */

export type ID = string;
export type ISODateTime = string;

export type AccountStatus = "active" | "suspended" | "deleted" | "pending_verification";
export type CommunityVisibility = "public" | "private" | "unlisted";
export type CommunityStatus = "pending_review" | "approved" | "rejected" | "suspended";
export type MembershipStatus = "active" | "pending" | "banned" | "left";
export type PostType = "text" | "image" | "link" | "question" | "resource" | "showcase" | "announcement";
export type ContentStatus = "published" | "draft" | "pending_review" | "removed";

export interface User {
  id: ID;
  email: string;
  username: string;
  emailVerifiedAt: ISODateTime | null;
  accountStatus: AccountStatus;
  locale: string;
  timezone: string;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

export interface Profile {
  userId: ID;
  displayName: string;
  bio: string | null;
  avatarKey: string | null;
  coverKey: string | null;
  visibility: "public" | "private";
  countryCode: string | null;
}

export interface Community {
  id: ID;
  ownerId: ID;
  name: string;
  slug: string;
  description: string | null;
  categoryId: ID | null;
  visibility: CommunityVisibility;
  joinPolicy: "open" | "approval" | "invite_only";
  status: CommunityStatus;
  coverKey: string | null;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

export interface Post {
  id: ID;
  authorId: ID;
  communityId: ID;
  postType: PostType;
  title: string | null;
  body: string;
  visibility: "public" | "members_only";
  status: ContentStatus;
  pinnedAt: ISODateTime | null;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

export interface Comment {
  id: ID;
  postId: ID;
  authorId: ID;
  parentCommentId: ID | null;
  body: string;
  status: ContentStatus;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

export interface Course {
  id: ID;
  authorId: ID;
  title: string;
  slug: string;
  description: string | null;
  categoryId: ID | null;
  status: ContentStatus;
  difficulty: "beginner" | "intermediate" | "advanced";
  estimatedMinutes: number;
}

export interface Lesson {
  id: ID;
  courseId: ID;
  title: string;
  contentType: "text" | "video" | "mixed";
  position: number;
  estimatedMinutes: number;
  status: ContentStatus;
}

export interface WorkflowDefinition {
  id: ID;
  title: string;
  slug: string;
  description: string;
  category: string;
  version: number;
  accessLevel: "free" | "premium";
  status: ContentStatus;
}

export interface StudioProject {
  id: ID;
  userId: ID;
  workflowDefinitionId: ID;
  title: string;
  status: "draft" | "in_progress" | "completed" | "shared";
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

export interface GameResult {
  id: ID;
  sessionId: ID;
  userId: ID;
  score: number;
  verifiedAt: ISODateTime | null;
  createdAt: ISODateTime;
}

export interface ResourceItem {
  id: ID;
  authorId: ID;
  title: string;
  slug: string;
  description: string | null;
  resourceType: string;
  licence: string | null;
  accessLevel: "free" | "premium";
  status: ContentStatus;
}

export interface UserProgress {
  userId: ID;
  totalXp: number;
  currentLevel: number;
  currentStreak: number;
  longestStreak: number;
  lastQualifyingActivityAt: ISODateTime | null;
}

export interface XpEvent {
  id: ID;
  userId: ID;
  eventType: string;
  sourceType: string;
  sourceId: string;
  xpAmount: number;
  idempotencyKey: string;
  createdAt: ISODateTime;
}

export interface Achievement {
  id: ID;
  key: string;
  name: string;
  description: string;
  xpReward: number;
}

export interface Mission {
  id: ID;
  title: string;
  description: string;
  missionType: "daily" | "weekly" | "monthly" | "seasonal";
  rewardXp: number;
  startsAt: ISODateTime;
  endsAt: ISODateTime;
  status: string;
}

export interface NotificationItem {
  id: ID;
  userId: ID;
  type: string;
  title: string;
  body: string | null;
  actionUrl: string | null;
  readAt: ISODateTime | null;
  createdAt: ISODateTime;
}

/**
 * A resolved attachment, as the API returns it on a post.
 *
 * `url` is a path (`/api/v1/media/:id`), not an absolute origin, so the same payload works behind the dev proxy
 * and on the deployed domain without rewriting anything client-side.
 */
export interface MediaItem {
  id: ID;
  url: string;
  contentType: string;
  byteSize: number;
  width: number | null;
  height: number | null;
}

/** API envelope (PRD §11) */
export interface ApiResponse<T> {
  data: T;
  meta: { requestId: string; nextCursor?: string; hasMore?: boolean };
}

export interface ApiError {
  error: { code: string; message: string; requestId: string };
}
