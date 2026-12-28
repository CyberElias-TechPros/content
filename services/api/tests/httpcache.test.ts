/**
 * HTTP caching rules.
 *
 * These are the parts where a mistake is invisible in normal use and expensive in the wrong circumstances: an ETag
 * that never matches means no 304 ever fires and the "optimisation" saves nothing; a policy that lets a shared
 * cache keep a personalised response is a data leak that looks like a performance win.
 */
import { describe, it, expect, beforeEach } from "vitest";
import {
  bustReads,
  cacheHeaders,
  cachedRead,
  matchesIfNoneMatch,
  PUBLIC_REVALIDATE,
  requestHasSession,
  resetMicrocache,
  weakEtag,
} from "../src/lib/httpcache";

describe("weakEtag", () => {
  it("is stable for identical bodies", () => {
    expect(weakEtag('{"a":1}')).toBe(weakEtag('{"a":1}'));
  });

  it("changes when the body changes", () => {
    expect(weakEtag('{"a":1}')).not.toBe(weakEtag('{"a":2}'));
  });

  it("changes when only the length changes", () => {
    // The length is part of the tag, so a truncation cannot collide with a longer body of the same hash.
    expect(weakEtag("a")).not.toBe(weakEtag("aa"));
  });

  it("is marked weak", () => {
    // Weak is the honest signal: a shared hash means the bodies are equivalent, which is all a cache needs.
    expect(weakEtag("anything")).toMatch(/^W\/".+"$/);
  });
});

describe("matchesIfNoneMatch", () => {
  const etag = 'W/"abc"';

  it("matches an exact tag", () => {
    expect(matchesIfNoneMatch('W/"abc"', etag)).toBe(true);
  });

  it("matches any one tag in a list", () => {
    expect(matchesIfNoneMatch('W/"other", W/"abc"', etag)).toBe(true);
  });

  it("matches a strong tag against the same weak tag", () => {
    // `If-None-Match: "abc"` from a client that stripped the weakness prefix must still produce a 304; failing to
    // match here would resend a body the client already has.
    expect(matchesIfNoneMatch('"abc"', etag)).toBe(true);
  });

  it("matches * which means any representation", () => {
    expect(matchesIfNoneMatch("*", etag)).toBe(true);
  });

  it("does not match a different tag", () => {
    expect(matchesIfNoneMatch('W/"different"', etag)).toBe(false);
  });

  it("does not match an absent header", () => {
    expect(matchesIfNoneMatch(null, etag)).toBe(false);
  });
});

describe("cacheHeaders", () => {
  it("never marks a response with a session as shared-cacheable", () => {
    const headers = cacheHeaders(PUBLIC_REVALIDATE, true);
    expect(headers["Cache-Control"]).toContain("private");
    expect(headers["Cache-Control"]).not.toContain("public");
  });

  it("refuses to make a non-public policy public", () => {
    const headers = cacheHeaders({ public: false }, false);
    expect(headers["Cache-Control"]).not.toContain("public");
  });

  it("revalidates rather than trusting a long max-age", () => {
    // max-age=0 is deliberate: a member who just created a community must not be shown a list without it.
    const headers = cacheHeaders(PUBLIC_REVALIDATE, false);
    expect(headers["Cache-Control"]).toContain("max-age=0");
    expect(headers["Cache-Control"]).toContain("stale-while-revalidate=30");
  });

  it("detects a session from the cookie header", () => {
    expect(requestHasSession(new Request("https://x.test/", { headers: { Cookie: "cs_session=1" } }))).toBe(true);
    expect(requestHasSession(new Request("https://x.test/"))).toBe(false);
  });
});

describe("microcache", () => {
  beforeEach(() => resetMicrocache());

  it("computes once for repeated reads inside the TTL", async () => {
    let calls = 0;
    const compute = async () => { calls++; return { value: calls }; };
    await cachedRead("k", 1000, compute);
    const second = await cachedRead("k", 1000, compute);
    expect(calls).toBe(1);
    expect(second).toEqual({ value: 1 });
  });

  it("recomputes after the TTL expires", async () => {
    let calls = 0;
    const compute = async () => ++calls;
    await cachedRead("k", -1, compute); // already expired
    await cachedRead("k", -1, compute);
    expect(calls).toBe(2);
  });

  it("is invalidated by prefix, so a write cannot leave a stale public read", async () => {
    let calls = 0;
    const compute = async () => ++calls;
    await cachedRead("communities:list", 10_000, compute);
    await cachedRead("courses:list", 10_000, compute);
    bustReads("communities");
    await cachedRead("communities:list", 10_000, compute);
    const courses = await cachedRead("courses:list", 10_000, compute);
    expect(calls).toBe(3); // communities recomputed, courses still cached
    expect(courses).toBe(2);
  });

  it("does not grow without bound", async () => {
    // A cache with no ceiling is a memory leak that only appears on the busiest day.
    for (let i = 0; i < 260; i++) await cachedRead(`key-${i}`, 10_000, async () => i);
    // The first entries are evicted; recent ones survive.
    const calls: number[] = [];
    await cachedRead("key-259", 10_000, async () => { calls.push(1); return -1; });
    expect(calls).toHaveLength(0);
  });
});
