import type {
  Exchange,
  FindingType,
  HarnessRead,
  IntentMismatchKind,
  ModelSession,
  ModelUsage,
  Severity,
} from "../../domain/review/index.ts";
import type { Result } from "../../domain/shared/index.ts";
import type { AnalysisInput, CallOptions, PassError } from "./analysis-model.ts";

/**
 * The point a question is about, as the message carries it: a finding with where it rests, or a
 * mismatch no finding names. Its words were written by a model reading the PR, so they're data.
 */
export type ClarifiedPoint =
  | {
      readonly kind: "finding";
      readonly title: string;
      readonly explanation: string;
      readonly type: FindingType;
      readonly severity: Severity;
      readonly path: string;
      readonly side: "new" | "old";
      readonly startLine: number;
      readonly line: number;
      /** The lines it suggests in place of those; null when it suggests none. */
      readonly suggestion: readonly string[] | null;
      /** The intent mismatch it shows. */
      readonly mismatch: { readonly kind: IntentMismatchKind; readonly description: string } | null;
    }
  | {
      readonly kind: "mismatch";
      readonly mismatchKind: IntentMismatchKind;
      readonly description: string;
      /** The files of the hunks it rests on. */
      readonly paths: readonly string[];
    };

/** What a run sent that its prefix depends on: the union with the steps pass's, and the reader. */
export interface RunShape {
  /** The run asked for the tour, so every pass sent the union with the steps pass's variant. */
  readonly tour: boolean;
  /** Its passes had the reader over the harness's files. */
  readonly reads: boolean;
  /** It could search the reviewer's other repositories, so every pass sent the union with that variant. */
  readonly search: boolean;
}

/** The input a run's passes were given, kept so a question later sends the same prefix. */
export interface KeptInput extends RunShape {
  readonly input: AnalysisInput;
}

export interface ClarifyOptions extends CallOptions {
  /** Called with the answer's text so far, each time more comes, on a transport that streams it. */
  readonly onPartial?: (text: string) => void;
}

export interface ClarificationOutput {
  readonly answer: string;
  /** As a pass's usage, without its name: the use case names it. */
  readonly usage: Omit<ModelUsage, "pass">;
  readonly reads?: readonly HarnessRead[];
  readonly session?: ModelSession;
}

/**
 * Answers a question the reviewer asks about a point. Each question is a call of its own with the
 * run's prefix, built as the passes' requests are, so it reads the PR from the cache they wrote.
 */
export interface Clarifier {
  clarify(
    input: AnalysisInput,
    run: RunShape,
    point: ClarifiedPoint,
    /** The point's earlier exchanges, in order; never another point's. */
    earlier: readonly Exchange[],
    question: string,
    options?: ClarifyOptions,
  ): Promise<Result<ClarificationOutput, PassError>>;
}
