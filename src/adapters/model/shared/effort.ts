import type { ModelPass } from "../../../domain/review/index.ts";

export const EFFORTS = ["low", "medium", "high"] as const;
export type Effort = (typeof EFFORTS)[number];

/** ARCHITECTURE.md's pass table. */
export const PASS_EFFORT: Readonly<Record<ModelPass, Effort>> = {
  intent: "medium",
  findings: "high",
  steps: "medium",
};

/**
 * A retry given its previous answer changes it where it's wrong, which takes less thought than
 * writing it: low, else the pass's own.
 */
export const retryEffort = (
  options: { readonly previous?: unknown } | undefined,
): Effort | undefined => (options?.previous === undefined ? undefined : "low");
