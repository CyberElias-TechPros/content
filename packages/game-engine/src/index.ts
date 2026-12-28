/**
 * @createsphere/game-engine — word-search generator (offline-capable, deterministic seed).
 * P1 feature; foundation ships the pure logic now so the web game needs no server round-trip.
 */

export interface WordSearchPuzzle {
  grid: string[][];
  words: { word: string; row: number; col: number; dir: "E" | "S" | "SE" | "W" | "N" | "NE" | "SW" | "NW" }[];
  size: number;
}

export const WORD_CATEGORIES: Record<string, string[]> = {
  animals: ["CAT", "DOG", "BIRD", "FISH", "LION", "TIGER", "BEAR", "WOLF", "FOX", "DEER"],
  colors: ["RED", "BLUE", "GREEN", "YELLOW", "PURPLE", "ORANGE", "PINK", "BROWN", "BLACK", "WHITE"],
  nature: ["TREE", "RIVER", "MOUNTAIN", "OCEAN", "FOREST", "DESERT", "ISLAND", "VALLEY", "CLOUD", "RAIN"],
  food: ["APPLE", "BREAD", "CHEESE", "PIZZA", "PASTA", "SALAD", "SOUP", "CAKE", "RICE", "FRUIT"],
  space: ["STAR", "MOON", "PLANET", "COMET", "ORBIT", "GALAXY", "ROCKET", "EARTH", "MARS", "VENUS"],
};

const DIRS: [number, number][] = [
  [0, 1], [1, 0], [1, 1], [0, -1], [-1, 0], [-1, -1], [1, -1], [-1, 1],
];

/** Seeded PRNG (mulberry32) so daily puzzles are identical for everyone. */
export function mulberry32(seed: number) {
  return function () {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function generateWordSearch(category: string, size = 10, wordCount = 8, seedStr?: string): WordSearchPuzzle {
  const words = (WORD_CATEGORIES[category] ?? WORD_CATEGORIES.animals).slice(0, wordCount);
  const rand = mulberry32(seedStr ? hashSeed(seedStr) : Math.floor(Math.random() * 1e9));
  const grid: (string | null)[][] = Array.from({ length: size }, () => Array(size).fill(null));
  const placed: WordSearchPuzzle["words"] = [];

  for (const word of words) {
    let done = false;
    for (let attempt = 0; attempt < 200 && !done; attempt++) {
      const [dr, dc] = DIRS[Math.floor(rand() * DIRS.length)];
      const row = Math.floor(rand() * size);
      const col = Math.floor(rand() * size);
      const endR = row + dr * (word.length - 1);
      const endC = col + dc * (word.length - 1);
      if (endR < 0 || endR >= size || endC < 0 || endC >= size) continue;
      let ok = true;
      for (let i = 0; i < word.length; i++) {
        const cell = grid[row + dr * i][col + dc * i];
        if (cell !== null && cell !== word[i]) { ok = false; break; }
      }
      if (!ok) continue;
      for (let i = 0; i < word.length; i++) grid[row + dr * i][col + dc * i] = word[i];
      placed.push({ word, row, col, dir: dr === 0 ? (dc > 0 ? "E" : "W") : dc === 0 ? (dr > 0 ? "S" : "N") : dr > 0 ? (dc > 0 ? "SE" : "SW") : dc > 0 ? "NE" : "NW" });
      done = true;
    }
  }

  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const finalGrid = grid.map((row) => row.map((c) => c ?? letters[Math.floor(rand() * 26)]));
  return { grid: finalGrid, words: placed, size };
}
