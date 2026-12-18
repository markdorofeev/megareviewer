import { describe, expect, it } from "vitest";
import { FEATURE_FLAGS, featureFlags, isFlagOn } from "./feature-flags.ts";

describe("feature flags", () => {
  it("are all off until the reviewer switches them", () => {
    expect(FEATURE_FLAGS.every((flag) => !flag.enabledByDefault)).toBe(true);
    expect(featureFlags(new Map()).map((flag) => flag.enabled)).toEqual([false, false, false]);
    expect(isFlagOn("line-history", new Map())).toBe(false);
    expect(isFlagOn("code-search", new Map())).toBe(false);
  });

  it("take the state the reviewer switched", () => {
    const switched = new Map([["line-history", true] as const]);
    expect(featureFlags(switched)).toEqual([
      expect.objectContaining({ name: "line-history", title: "Line history", enabled: true }),
      expect.objectContaining({ name: "code-search", title: "Code search", enabled: false }),
      expect.objectContaining({ name: "fix-check", title: "Fix check", enabled: false }),
    ]);
    expect(isFlagOn("line-history", switched)).toBe(true);
  });

  it("say what turning code search on sends", () => {
    expect(FEATURE_FLAGS.find((flag) => flag.name === "code-search")?.description).toBe(
      "Lets an AI review search your other repositories that delphi-code indexes. The code it finds is sent to the model provider with the review.",
    );
  });
});
