import { DEFAULT_FINDINGS_EFFORT, Effort, type ModelPass } from "../../../domain/review/index.ts";

export const EFFORTS = Effort.options;
export type { Effort };

/** A call with the passes' prefix: one of the passes, or a question about a point. */
export type ModelTask = ModelPass | "clarification";

/** ARCHITECTURE.md's pass table, and a question's. */
export const PASS_EFFORT: Readonly<Record<ModelTask, Effort>> = {
  intent: "medium",
  findings: DEFAULT_FINDINGS_EFFORT,
  steps: "medium",
  clarification: "medium",
};

/**
 * The effort a call runs at in place of its pass's own, or none. A retry given its previous answer
 * changes it where it's wrong, which takes less thought than writing it: low. Else what the run
 * asks of the pass.
 */
export const callEffort = (
  options: { readonly previous?: unknown; readonly effort?: Effort } | undefined,
): Effort | undefined => (options?.previous === undefined ? options?.effort : "low");
