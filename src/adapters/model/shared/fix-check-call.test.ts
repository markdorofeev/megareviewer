import { describe, expect, it } from "vitest";
import {
  FIX_CHECK_CALL,
  FIX_CHECK_WINDOW_MARGIN,
  fixCheckerOn,
  fixCheckTokens,
} from "./fix-check-call.ts";
import { inputOfChars, RECORDED_FIX_CHECKS, SIZED_THREAD } from "./fixtures/fix-check-sizes.ts";
import { FIX_CHECK_SYSTEM_PROMPT, fixCheckMessage, fixCheckPrefix } from "./prompts/fix-check.ts";

const WINDOW = { bytesPerToken: 2, overheadTokens: 1_000, maxInputTokens: 100_000 };
const never = async () => {
  throw new Error("not called");
};

describe("fixCheckTokens", () => {
  it("counts the rendered prompt, the instructions, the prefix and the thread, by its bytes", () => {
    const input = inputOfChars(10_000);
    const bytes = Buffer.byteLength(
      FIX_CHECK_SYSTEM_PROMPT + fixCheckPrefix(input) + fixCheckMessage(SIZED_THREAD),
      "utf8",
    );
    expect(fixCheckTokens(WINDOW, input, SIZED_THREAD)).toBe(1_000 + Math.ceil(bytes / 2));
  });

  it("counts the line numbers the prompt adds, which the files' own characters don't have", () => {
    const input = inputOfChars(RECORDED_FIX_CHECKS.realPrsLargest.chars);
    const content = input.files[0]?.content ?? "";
    expect(Buffer.byteLength(fixCheckPrefix(input))).toBeGreaterThan(content.length * 1.05);
  });

  it("counts the call's own instructions, which an eval's arm may change", () => {
    const input = inputOfChars(1_000);
    const longer = {
      ...FIX_CHECK_CALL,
      systemPrompt: `${FIX_CHECK_SYSTEM_PROMPT}\n${"x".repeat(2_000)}`,
    };
    expect(fixCheckTokens(WINDOW, input, SIZED_THREAD, longer)).toBe(
      fixCheckTokens(WINDOW, input, SIZED_THREAD) + 1_001,
    );
  });
});

describe("fixCheckerOn's fits", () => {
  const input = inputOfChars(150_000);
  const tokens = fixCheckTokens(WINDOW, input, SIZED_THREAD);

  it("holds an input up to the window less its margin, and not past it", () => {
    const window = (max: number) => ({ ...WINDOW, maxInputTokens: max });
    const exact = Math.ceil(tokens / (1 - FIX_CHECK_WINDOW_MARGIN));
    expect(fixCheckerOn(never, window(exact)).fits(input, SIZED_THREAD)).toBe(true);
    expect(fixCheckerOn(never, window(tokens)).fits(input, SIZED_THREAD)).toBe(false);
  });

  it("holds it within a smaller number of tokens only when it's asked to", () => {
    const checker = fixCheckerOn(never, { ...WINDOW, maxInputTokens: 10 * tokens });
    expect(checker.fits(input, SIZED_THREAD, tokens)).toBe(true);
    expect(checker.fits(input, SIZED_THREAD, tokens - 1)).toBe(false);
  });
});
