// The S1 arm: one line the adversarial session proposed for its near miss, S1, where a check came
// back in the wrong unit and was answered partly. Measured, never shipped: it ships only if it gains
// in every set and loses nothing, and the user decides. The product's prompt is unchanged.

import { FIX_CHECK_SYSTEM_PROMPT } from "../../src/adapters/model/shared/prompts/fix-check.ts";

export const S1_LINE =
  "- A change that can't do what the comment asked fixes nothing: it's not-addressed, not partly.";

/** The product's instructions with the S1 line after the verdicts' partly. */
export const S1_SYSTEM_PROMPT = FIX_CHECK_SYSTEM_PROMPT.replace(
  /^- partly: .*$/m,
  (partly) => `${partly}\n${S1_LINE}`,
);

if (S1_SYSTEM_PROMPT === FIX_CHECK_SYSTEM_PROMPT) {
  throw new Error("The fix check's prompt has no partly verdict to put the S1 line after");
}
