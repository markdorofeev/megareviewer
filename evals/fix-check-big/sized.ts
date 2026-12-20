// What the server's checker on Claude Code holds, without a call: the same estimate of the rendered
// prompt against the same model's limit, so an eval plans its rounds' inputs as `checkFixes` does.

import {
  claudeCodeFixCheckWindow,
  FIX_CHECK_CALL,
  fixCheckFits,
  fixCheckTokens,
} from "../../src/adapters/model/index.ts";
import type {
  CheckedThread,
  FixChecker,
  FixCheckInput,
} from "../../src/application/ports/index.ts";
import { type FixCheckPlan, planFixChecks } from "../../src/application/use-cases/fix-checks.ts";

export const claudeCodeSized = (
  model = "claude-sonnet-5-5",
  call = FIX_CHECK_CALL,
): Pick<FixChecker, "fits"> => {
  const window = claudeCodeFixCheckWindow(model);
  return {
    fits: (input, thread, atMost) =>
      fixCheckFits(window, fixCheckTokens(window, input, thread, call), atMost),
  };
};

/** Each thread's input as `checkFixes` plans it, on Claude Code's count. */
export const plannedOnClaudeCode = (
  whole: FixCheckInput,
  threads: readonly CheckedThread[],
  model?: string,
): readonly FixCheckPlan[] => planFixChecks(whole, threads, claudeCodeSized(model));

/** The input a plan calls with, or null when the thread fails without a call. */
export const inputOfPlan = (plan: FixCheckPlan | undefined): FixCheckInput | null =>
  plan === undefined || plan.kind === "failed" ? null : plan.input;
