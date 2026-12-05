import type { FeatureFlagName } from "../../domain/review/index.ts";

/** The feature flags the reviewer switched on this machine. */
export interface FeatureFlagStore {
  /** Only the flags the reviewer switched; the others have their defaults. */
  switched(): Promise<ReadonlyMap<FeatureFlagName, boolean>>;
  set(flag: FeatureFlagName, enabled: boolean): Promise<void>;
}
