import type { ModelPass } from "../../../domain/review/index.ts";

export const EFFORTS = ["low", "medium", "high"] as const;
export type Effort = (typeof EFFORTS)[number];

/** A call with the passes' prefix: one of the passes, or a question about a point. */
export type ModelTask = ModelPass | "clarification";

/** ARCHITECTURE.md's pass table, and a question's. */
export const PASS_EFFORT: Readonly<Record<ModelTask, Effort>> = {
  intent: "medium",
  findings: "high",
  steps: "medium",
  clarification: "medium",
};

/**
 * A retry given its previous answer changes it where it's wrong, which takes less thought than
 * writing it: low, else the pass's own.
 */
export const retryEffort = (
  options: { readonly previous?: unknown } | undefined,
): Effort | undefined => (options?.previous === undefined ? undefined : "low");
