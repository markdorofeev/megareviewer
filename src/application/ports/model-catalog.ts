import type { ModelOptionId, ModelOptions } from "../../domain/review/index.ts";
import type { AnalysisModel } from "./analysis-model.ts";
import type { Clarifier } from "./clarifier.ts";
import type { FixChecker } from "./fix-checker.ts";
import type { GuardrailAdvisor } from "./guardrail-advisor.ts";
import type { MismatchLinker } from "./mismatch-linker.ts";
import type { PreferenceSuggester } from "./preference-suggester.ts";

/** Every model option the reviewer's machine can or could run, and the passes on one of them. */
export interface ModelCatalog {
  /**
   * Each provider's options, asked of every provider at once. One that can run is kept; one that
   * can't is asked again next time, so signing in needs no restart.
   */
  options(): Promise<ModelOptions>;
  /**
   * The passes on one option, once `options()` has found its provider able to run it; null for an
   * unknown option or one that can't run.
   */
  model(optionId: ModelOptionId): AnalysisModel | null;
  /** The call that proposes preferences on one option, as `model`; null too when it can't make it. */
  suggester(optionId: ModelOptionId): PreferenceSuggester | null;
  /** The call that asks whether a check could catch a comment, as `suggester`. */
  advisor(optionId: ModelOptionId): GuardrailAdvisor | null;
  /** The call that says which finding shows which mismatch, as `advisor`. */
  linker(optionId: ModelOptionId): MismatchLinker | null;
  /** The call that answers a question about a point, as `advisor`. */
  clarifier(optionId: ModelOptionId): Clarifier | null;
  /** The call that checks whether a push addressed a review thread, as `advisor`. */
  fixChecker(optionId: ModelOptionId): FixChecker | null;
}
