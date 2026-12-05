import type { FeatureFlagName } from "../../domain/review/index.ts";
import type { FeatureFlagStore } from "../ports/index.ts";

export class InMemoryFeatureFlagStore implements FeatureFlagStore {
  private readonly flags = new Map<FeatureFlagName, boolean>();

  constructor(switched: Iterable<readonly [FeatureFlagName, boolean]> = []) {
    for (const [name, enabled] of switched) this.flags.set(name, enabled);
  }

  async switched(): Promise<ReadonlyMap<FeatureFlagName, boolean>> {
    return new Map(this.flags);
  }

  async set(flag: FeatureFlagName, enabled: boolean): Promise<void> {
    this.flags.set(flag, enabled);
  }
}
