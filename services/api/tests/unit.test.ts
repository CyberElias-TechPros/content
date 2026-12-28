/**
 * Unit tests for logic that must never regress: progression maths, the local game
 * engine, cursor pagination and password hashing. No database required — these run
 * in CI on every commit.
 */
import { describe, expect, it } from "vitest";
import { LEVELS, XP_DAILY_CAPS, levelForXp } from "@createsphere/shared-config";
import { generateWordSearch, hashSeed, mulberry32, WORD_CATEGORIES } from "@createsphere/game-engine";
import { hashPassword, verifyPassword, dateOnlyInTimezone } from "../src/lib/crypto";
import { decodeCursor, encodeCursor } from "../src/lib/db";

describe("progression", () => {
  it("starts every member at level 1 Explorer", () => {
    const r = levelForXp(0);
    expect(r.level).toBe(1);
    expect(r.name).toBe("Explorer");
    expect(r.nextLevelXp).toBe(100);
  });

  it("advances exactly at thresholds, not before", () => {
    expect(levelForXp(99).level).toBe(1);
    expect(levelForXp(100).level).toBe(2);
    expect(levelForXp(299).level).toBe(2);
    expect(levelForXp(300).level).toBe(3);
  });

  it("caps out cleanly at the top level", () => {
    const top = LEVELS[LEVELS.length - 1];
    const r = levelForXp(top.xpRequired + 10_000);
    expect(r.level).toBe(top.level);
    expect(r.nextLevelXp).toBeNull();
  });

  it("has strictly increasing thresholds", () => {
    for (let i = 1; i < LEVELS.length; i++) {
      expect(LEVELS[i].xpRequired).toBeGreaterThan(LEVELS[i - 1].xpRequired);
    }
  });

  it("defines anti-farm caps only for repeatable actions", () => {
    expect(XP_DAILY_CAPS.postPublished).toBeGreaterThan(0);
    expect(XP_DAILY_CAPS.commentPublished).toBeGreaterThan(0);
    // One-off actions must never be capped, or honest members get short-changed.
    expect(XP_DAILY_CAPS.lessonCompleted).toBeUndefined();
    expect(XP_DAILY_CAPS.onboardingCompleted).toBeUndefined();
  });
});

describe("word search engine", () => {
  it("is deterministic for a given seed (everyone gets the same daily puzzle)", () => {
    const a = generateWordSearch("animals", 10, 8, "2026-01-01:game:user-1");
    const b = generateWordSearch("animals", 10, 8, "2026-01-01:game:user-1");
    expect(a.grid).toEqual(b.grid);
    expect(a.words).toEqual(b.words);
  });

  it("produces different puzzles for different seeds", () => {
    const a = generateWordSearch("animals", 10, 8, "seed-a");
    const b = generateWordSearch("animals", 10, 8, "seed-b");
    expect(a.grid).not.toEqual(b.grid);
  });

  it("places every word it reports, at the coordinates it reports", () => {
    const puzzle = generateWordSearch("nature", 12, 8, "verify");
    for (const { word, row, col, dir } of puzzle.words) {
      const dr = dir.includes("S") ? 1 : dir.includes("N") ? -1 : 0;
      const dc = dir.includes("E") ? 1 : dir.includes("W") ? -1 : 0;
      for (let i = 0; i < word.length; i++) {
        expect(puzzle.grid[row + dr * i][col + dc * i]).toBe(word[i]);
      }
    }
  });

  it("keeps the grid square and fully filled", () => {
    const puzzle = generateWordSearch(WORD_CATEGORIES.colors ? "colors" : "animals", 8, 6, "grid");
    expect(puzzle.grid).toHaveLength(8);
    for (const row of puzzle.grid) {
      expect(row).toHaveLength(8);
      for (const cell of row) expect(cell).toMatch(/^[A-Z]$/);
    }
  });

  it("never places a word outside the grid", () => {
    for (let i = 0; i < 20; i++) {
      const puzzle = generateWordSearch("food", 10, 10, `run-${i}`);
      for (const w of puzzle.words) {
        expect(w.row).toBeGreaterThanOrEqual(0);
        expect(w.col).toBeGreaterThanOrEqual(0);
        expect(w.row).toBeLessThan(10);
        expect(w.col).toBeLessThan(10);
      }
    }
  });

  it("has a stable hash for stable seeds", () => {
    expect(hashSeed("abc")).toBe(hashSeed("abc"));
    expect(hashSeed("abc")).not.toBe(hashSeed("abd"));
    const rand = mulberry32(42);
    const first = rand();
    expect(first).toBeGreaterThanOrEqual(0);
    expect(first).toBeLessThan(1);
  });
});

describe("password hashing", () => {
  it("verifies a correct password", async () => {
    const stored = await hashPassword("CorrectHorse123");
    expect(await verifyPassword("CorrectHorse123", stored)).toBe(true);
  });

  it("rejects a wrong password", async () => {
    const stored = await hashPassword("CorrectHorse123");
    expect(await verifyPassword("correcthorse123", stored)).toBe(false);
  });

  it("never stores the plaintext and salts per user", async () => {
    const a = await hashPassword("SamePassword1");
    const b = await hashPassword("SamePassword1");
    expect(a.hash).not.toBe("SamePassword1");
    expect(a.salt).not.toBe(b.salt);
    expect(a.hash).not.toBe(b.hash); // same password must not produce the same digest
  });
});

describe("cursor pagination", () => {
  it("round-trips a cursor", () => {
    const cursor = encodeCursor("2026-01-02T03:04:05.000Z", "abc-123");
    expect(decodeCursor(cursor)).toEqual({ createdAt: "2026-01-02T03:04:05.000Z", id: "abc-123" });
  });

  it("rejects malformed cursors instead of throwing", () => {
    expect(decodeCursor("!!!not-base64!!!")).toBeNull();
    expect(decodeCursor(undefined)).toBeNull();
    expect(decodeCursor("")).toBeNull();
  });
});

describe("timezone day boundaries", () => {
  it("derives the same calendar day in the member's timezone", () => {
    // 2026-01-01T23:30Z is already Jan 2 in Lagos (UTC+1).
    const instant = new Date("2026-01-01T23:30:00.000Z");
    expect(dateOnlyInTimezone("UTC", instant)).toBe("2026-01-01");
    expect(dateOnlyInTimezone("Africa/Lagos", instant)).toBe("2026-01-02");
  });

  it("falls back to UTC for an unknown timezone", () => {
    expect(dateOnlyInTimezone("Not/AZone", new Date("2026-05-05T10:00:00.000Z"))).toBe("2026-05-05");
  });
});
