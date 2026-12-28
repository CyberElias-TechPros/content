/**
 * @createsphere/shared-config
 * Single source of truth for product constants.
 * Reward values are starting hypotheses — tune after beta data (see docs/IMPLEMENTATION_PLAN.md §5).
 */

export const APP = {
  name: "CreateSphere",
  tagline: "Learn. Create. Connect. Play. Grow.",
  apiBase: "/api/v1",
} as const;

/** Level thresholds (cumulative XP to reach level). Level names per PRD §5.3 */
export const LEVELS = [
  { level: 1, name: "Explorer", xpRequired: 0 },
  { level: 2, name: "Learner", xpRequired: 100 },
  { level: 3, name: "Contributor", xpRequired: 300 },
  { level: 4, name: "Creator", xpRequired: 600 },
  { level: 5, name: "Collaborator", xpRequired: 1000 },
  { level: 6, name: "Specialist", xpRequired: 1500 },
  { level: 7, name: "Mentor", xpRequired: 2200 },
  { level: 8, name: "Community Builder", xpRequired: 3200 },
  { level: 9, name: "Expert", xpRequired: 4500 },
  { level: 10, name: "Legend", xpRequired: 6000 },
] as const;

export type LevelDefinition = { level: number; name: string; xpRequired: number };

export function levelForXp(xp: number): { level: number; name: string; nextLevelXp: number | null } {
  let current: LevelDefinition = LEVELS[0];
  for (const l of LEVELS) {
    if (xp >= l.xpRequired) current = l;
  }
  const next = LEVELS.find((l) => l.level === current.level + 1);
  return { level: current.level, name: current.name, nextLevelXp: next ? next.xpRequired : null };
}

/** XP reward table — server is authoritative. Clients must NEVER submit XP amounts. */
export const XP_REWARDS = {
  onboardingCompleted: 10,
  lessonCompleted: 25,
  practicalExerciseCompleted: 20,
  helpfulAnswer: 10,
  acceptedAnswer: 15,
  resourcePublished: 20,
  dailyPuzzleCompleted: 15,
  weeklyChallengeParticipated: 30,
  helpedMember: 15,
  postPublished: 5,
  commentPublished: 2,
  workflowStepCompleted: 5,
  workflowCompleted: 20,
} as const;

/** Daily caps to prevent XP farming (PRD §5.1 safeguards) */
export const XP_DAILY_CAPS: Record<string, number> = {
  postPublished: 25,
  commentPublished: 20,
  helpfulAnswer: 50,
  dailyPuzzleCompleted: 15,
};

export const ACHIEVEMENTS = [
  { key: "first_contribution", name: "First Contribution", description: "Publish your first post, comment, or resource." },
  { key: "seven_day_streak", name: "Seven-Day Streak", description: "Qualifying activity on 7 consecutive days." },
  { key: "helpful_member", name: "Helpful Member", description: "Give 10 helpful answers." },
  { key: "creative_explorer", name: "Creative Explorer", description: "Complete 3 Creator Studio workflows." },
  { key: "puzzle_champion", name: "Puzzle Champion", description: "Complete 10 word-search games." },
  { key: "knowledge_sharer", name: "Knowledge Sharer", description: "Publish 5 approved resources." },
  { key: "community_builder", name: "Community Builder", description: "Create a community with 50 members." },
  { key: "master_creator", name: "Master Creator", description: "Reach Level 8." },
  { key: "challenge_winner", name: "Challenge Winner", description: "Win a weekly challenge." },
  { key: "resource_publisher", name: "Resource Publisher", description: "Publish your first resource." },
] as const;

export const NAV = [
  { key: "home", label: "Home", path: "/" },
  { key: "community", label: "Community", path: "/community" },
  { key: "studio", label: "Studio", path: "/studio" },
  { key: "play", label: "Play", path: "/play" },
  { key: "profile", label: "Profile", path: "/profile" },
] as const;

export const SEED_COMMUNITIES = [
  { name: "AI Creators", slug: "ai-creators", category: "Technology", description: "AI tools, image and video creation." },
  { name: "Video Creators", slug: "video-creators", category: "Media", description: "YouTube, TikTok, editing." },
  { name: "Designers", slug: "designers", category: "Creativity", description: "Graphics, branding, visual design." },
  { name: "Digital Entrepreneurs", slug: "digital-entrepreneurs", category: "Business", description: "Business, marketing, monetization." },
  { name: "Personal Growth", slug: "personal-growth", category: "Lifestyle", description: "Self-improvement, habits and goals." },
  { name: "Gaming", slug: "gaming", category: "Entertainment", description: "Puzzles, competitions and casual games." },
  { name: "Knowledge Exchange", slug: "knowledge-exchange", category: "Learning", description: "Tutorials, questions and resources." },
] as const;

/**
 * Scales an image down to fit inside a maximum edge, preserving aspect ratio.
 *
 * Lives here (rather than in the web client) so it can be unit-tested without a browser: it is the arithmetic
 * behind both EXIF stripping and byte reduction on upload, and getting it wrong either distorts every photo or
 * fails to shrink anything.
 */
export function fitWithin(width: number, height: number, maxEdge: number): { width: number; height: number } {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { width: 0, height: 0 };
  }
  const longest = Math.max(width, height);
  if (longest <= maxEdge) return { width: Math.round(width), height: Math.round(height) };
  const scale = maxEdge / longest;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
