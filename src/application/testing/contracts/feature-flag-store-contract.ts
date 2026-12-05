import { beforeEach, describe, expect, it } from "vitest";
import type { FeatureFlagStore } from "../../ports/index.ts";

export const describeFeatureFlagStoreContract = (
  name: string,
  setup: () => FeatureFlagStore,
): void => {
  describe(`FeatureFlagStore contract: ${name}`, () => {
    let store: FeatureFlagStore;
    beforeEach(() => {
      store = setup();
    });

    it("has no flag switched at first", async () => {
      expect(await store.switched()).toEqual(new Map());
    });

    it("keeps the last state a flag was switched to", async () => {
      await store.set("line-history", true);
      expect(await store.switched()).toEqual(new Map([["line-history", true]]));
      await store.set("line-history", false);
      expect(await store.switched()).toEqual(new Map([["line-history", false]]));
    });
  });
};
