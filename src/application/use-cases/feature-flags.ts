import {
  type FeatureFlag,
  FeatureFlagName,
  featureFlags,
  isFlagOn,
} from "../../domain/review/index.ts";
import { err, ok, type Result } from "../../domain/shared/index.ts";
import type { AppDeps } from "./deps.ts";
import { appError, type UseCaseError } from "./errors.ts";

/** Whether a flag is on now; read where its feature starts. */
export const flagOn = async (
  { featureFlags: store }: Pick<AppDeps, "featureFlags">,
  name: FeatureFlagName,
): Promise<boolean> => isFlagOn(name, await store.switched());

export const createFeatureFlagUseCases = ({
  featureFlags: store,
}: Pick<AppDeps, "featureFlags">) => ({
  async getFeatureFlags(): Promise<{ readonly flags: readonly FeatureFlag[] }> {
    return { flags: featureFlags(await store.switched()) };
  },

  /** Switches a flag, and answers it as it is then; not-found for a name the code doesn't have. */
  async setFeatureFlag(name: string, enabled: boolean): Promise<Result<FeatureFlag, UseCaseError>> {
    const flag = FeatureFlagName.safeParse(name);
    if (!flag.success) return err(appError("not-found", `No feature flag ${name}`));
    await store.set(flag.data, enabled);
    const switched = featureFlags(await store.switched()).find((one) => one.name === flag.data);
    return switched === undefined
      ? err(appError("not-found", `No feature flag ${name}`))
      : ok(switched);
  },
});
