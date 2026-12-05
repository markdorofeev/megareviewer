import { z } from "zod";

/** How much thought a model call is asked for. */
export const Effort = z.enum(["low", "medium", "high"]);
export type Effort = z.infer<typeof Effort>;

/**
 * The findings pass's, unless a run asks for another. At medium it wrote about half as many
 * findings on real PRs: docs/architecture/model-passes.md has the numbers.
 */
export const DEFAULT_FINDINGS_EFFORT: Effort = "high";
