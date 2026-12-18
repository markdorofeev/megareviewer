import { z } from "zod";

/** The features still being measured, each off unless the reviewer turns it on. */
export const FeatureFlagName = z.enum(["line-history", "code-search", "fix-check"]);
export type FeatureFlagName = z.infer<typeof FeatureFlagName>;

/** A flag as the code lists it: what it's called and does, and its state when nobody switched it. */
export interface FeatureFlagDefinition {
  readonly name: FeatureFlagName;
  readonly title: string;
  /** One line on what it does. */
  readonly description: string;
  readonly enabledByDefault: boolean;
}

export const FEATURE_FLAGS: readonly FeatureFlagDefinition[] = [
  {
    name: "line-history",
    title: "Line history",
    description:
      "Gives an AI review why the lines a pull request removes were written, from the repository's history and Jira.",
    enabledByDefault: false,
  },
  {
    name: "code-search",
    title: "Code search",
    description:
      "Lets an AI review search your other repositories that delphi-code indexes. The code it finds is sent to the model provider with the review.",
    enabledByDefault: false,
  },
  {
    name: "fix-check",
    title: "Fix check",
    description:
      "Asks the model whether the commits since your last review addressed each of your threads, when you first open Since your review.",
    enabledByDefault: false,
  },
];

/** A flag with its state on this machine. */
export const FeatureFlag = z
  .object({
    name: FeatureFlagName,
    title: z.string(),
    description: z.string(),
    enabled: z.boolean(),
  })
  .readonly();
export type FeatureFlag = z.infer<typeof FeatureFlag>;

/** Every flag, switched as the reviewer left it, else as its default. */
export const featureFlags = (
  switched: ReadonlyMap<FeatureFlagName, boolean>,
): readonly FeatureFlag[] =>
  FEATURE_FLAGS.map(({ name, title, description, enabledByDefault }) => ({
    name,
    title,
    description,
    enabled: switched.get(name) ?? enabledByDefault,
  }));

export const isFlagOn = (
  name: FeatureFlagName,
  switched: ReadonlyMap<FeatureFlagName, boolean>,
): boolean =>
  switched.get(name) ?? FEATURE_FLAGS.find((flag) => flag.name === name)?.enabledByDefault ?? false;
