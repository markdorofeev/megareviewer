import { z } from "zod";
import type { IntentMismatchKind, ModelError, ModelUsage } from "../../domain/review/index.ts";
import type { Result } from "../../domain/shared/index.ts";
import type { CallOptions } from "./analysis-model.ts";

/** An intent mismatch, as the link call reads it. */
export interface LinkMismatch {
  /** "m1" for the intent's first mismatch. */
  readonly ref: string;
  readonly kind: IntentMismatchKind;
  readonly description: string;
  /** The files of the hunks it rests on. */
  readonly paths: readonly string[];
}

/** A finding of the run, as the link call reads it: its words and where it rests, no code. */
export interface LinkFinding {
  /** "f1" for the first finding. */
  readonly ref: string;
  readonly title: string;
  readonly explanation: string;
  readonly path: string;
  readonly side: "new" | "old";
  readonly startLine: number;
  readonly line: number;
}

export interface LinkInput {
  readonly mismatches: readonly LinkMismatch[];
  readonly findings: readonly LinkFinding[];
}

/**
 * The model's answer, untrusted and loose on purpose: the use case keeps a pair only when both
 * refs are the run's, and a finding's first.
 */
export const LinkDraft = z
  .object({
    links: z.array(z.object({ finding: z.string(), mismatch: z.string() }).readonly()).readonly(),
  })
  .readonly();
export type LinkDraft = z.infer<typeof LinkDraft>;

export interface LinkOutput {
  readonly value: LinkDraft;
  readonly usage: Omit<ModelUsage, "pass">;
}

/**
 * The link call of a model run: which of its findings shows which of the intent's mismatches, so
 * the reviewer reads the two once. One call after the passes, on the run's option.
 */
export interface MismatchLinker {
  link(input: LinkInput, options?: CallOptions): Promise<Result<LinkOutput, ModelError>>;
}
