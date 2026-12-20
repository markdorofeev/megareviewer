// What the server's checker on Claude Code holds, without a call: the same estimate of the rendered
// prompt against the same model's limit, so an eval fits its rounds as `checkFixes` does.

import {
  claudeCodeFixCheckWindow,
  FIX_CHECK_CALL,
  fixCheckTokens,
} from "../../src/adapters/model/index.ts";
import type { FixChecker } from "../../src/application/ports/index.ts";

export const claudeCodeSized = (
  model = "claude-sonnet-5-5",
  call = FIX_CHECK_CALL,
): Pick<FixChecker, "fits"> => {
  const window = claudeCodeFixCheckWindow(model);
  return {
    fits: (input, thread) => fixCheckTokens(window, input, thread, call) <= window.maxInputTokens,
  };
};
