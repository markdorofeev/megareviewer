import { describe, expect, it } from "vitest";
import { type LastReview, lastReviewOf } from "./index.ts";

const review = (at: string, source: LastReview["source"], sha = "a"): LastReview => ({
  headSha: sha.repeat(40),
  at,
  source,
});

describe("lastReviewOf", () => {
  it("has none without a review here or on the host", () => {
    expect(lastReviewOf([], null)).toBeNull();
  });

  it("takes the newest, from this machine or the host", () => {
    const here = review("2026-12-01T10:00:00Z", "megareviewer");
    const there = review("2026-12-02T09:00:00Z", "host", "b");
    expect(lastReviewOf([here], there)).toBe(there);
    expect(lastReviewOf([there, here], null)).toBe(there);
    expect(lastReviewOf([here], review("2026-11-30T10:00:00Z", "host"))).toBe(here);
  });

  it("compares times, not their spelling", () => {
    const precise = review("2026-12-01T10:00:00.500Z", "megareviewer");
    const later = review("2026-12-01T10:00:01Z", "host", "b");
    expect(lastReviewOf([precise], later)).toBe(later);
  });

  it("takes this machine's on a tie", () => {
    const here = review("2026-12-01T10:00:00Z", "megareviewer");
    expect(lastReviewOf([here], review("2026-12-01T10:00:00.000Z", "host", "b"))).toBe(here);
  });
});
