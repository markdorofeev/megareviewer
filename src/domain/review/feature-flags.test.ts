import { describe, expect, it } from "vitest";
import { FEATURE_FLAGS, featureFlags, isFlagOn } from "./feature-flags.ts";

describe("feature flags", () => {
  it("are all off until the reviewer switches them", () => {
    expect(FEATURE_FLAGS.every((flag) => !flag.enabledByDefault)).toBe(true);
    expect(featureFlags(new Map()).map((flag) => flag.enabled)).toEqual([false]);
    expect(isFlagOn("line-history", new Map())).toBe(false);
  });

  it("take the state the reviewer switched", () => {
    const switched = new Map([["line-history", true] as const]);
    expect(featureFlags(switched)).toEqual([
      expect.objectContaining({ name: "line-history", title: "Line history", enabled: true }),
    ]);
    expect(isFlagOn("line-history", switched)).toBe(true);
  });
});
