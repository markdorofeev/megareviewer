import { describe, expect, it } from "vitest";
import { InMemoryFeatureFlagStore } from "../testing/index.ts";
import { createFeatureFlagUseCases, flagOn } from "./feature-flags.ts";

describe("feature flags", () => {
  it("lists every flag, off by default", async () => {
    const useCases = createFeatureFlagUseCases({ featureFlags: new InMemoryFeatureFlagStore() });
    expect(await useCases.getFeatureFlags()).toEqual({
      flags: [
        expect.objectContaining({ name: "line-history", enabled: false }),
        expect.objectContaining({ name: "code-search", enabled: false }),
        expect.objectContaining({ name: "fix-check", enabled: false }),
      ],
    });
  });

  it("switches a flag and answers it as it is then", async () => {
    const featureFlags = new InMemoryFeatureFlagStore();
    const useCases = createFeatureFlagUseCases({ featureFlags });
    expect(await useCases.setFeatureFlag("line-history", true)).toEqual({
      ok: true,
      value: expect.objectContaining({
        name: "line-history",
        title: "Line history",
        enabled: true,
      }),
    });
    expect(await flagOn({ featureFlags }, "line-history")).toBe(true);
  });

  it("answers not-found for a flag the code doesn't have", async () => {
    const useCases = createFeatureFlagUseCases({ featureFlags: new InMemoryFeatureFlagStore() });
    expect(await useCases.setFeatureFlag("time-travel", true)).toEqual({
      ok: false,
      error: { code: "not-found", message: "No feature flag time-travel" },
    });
  });
});
