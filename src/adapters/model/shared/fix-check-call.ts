import { z } from "zod";
import type { CheckedThread, FixChecker, FixCheckInput } from "../../../application/ports/index.ts";
import { FixAnswer, FixVerdict, type ModelError } from "../../../domain/review/index.ts";
import { err, ok, type Result } from "../../../domain/shared/index.ts";
import type { Effort } from "./effort.ts";
import { invalidOutput, modelError } from "./errors.ts";
import { callOn, type OneCall, type RunOneCall } from "./one-call.ts";
import { toStrictJsonSchema } from "./output-schema.ts";
import { FIX_CHECK_SYSTEM_PROMPT, fixCheckMessage, fixCheckPrefix } from "./prompts/fix-check.ts";

/** The answer as the model writes it: the lines' order is checked when it's parsed. */
const FixAnswerDraft = z.object({
  verdict: FixVerdict,
  reason: z.string(),
  lines: z.array(
    z.object({
      path: z.string(),
      side: z.enum(["new", "old"]),
      startLine: z.number().int(),
      line: z.number().int(),
    }),
  ),
});

export const FIX_CHECK_ANSWER_FORMAT = {
  type: "json_schema",
  schema: toStrictJsonSchema(FixAnswerDraft),
} as const;

/** The question is narrow and the reviewer is waiting; the evals say whether low holds. */
export const FIX_CHECK_EFFORT: Effort = "low";

export const parseFixAnswer = (json: unknown): Result<FixAnswer, ModelError> => {
  const answer = FixAnswer.safeParse(json);
  return answer.success ? ok(answer.data) : err(invalidOutput(z.prettifyError(answer.error)));
};

/** A transport's error in the check's words, where its own speak of a pull request's pass. */
export const fixCheckError = (error: ModelError): ModelError => {
  switch (error.kind) {
    case "too-large":
      return modelError(
        "too-large",
        "The changes since your review and the thread's file are too long for the model's context window.",
      );
    case "refusal":
      return modelError("refusal", "The model declined to check the thread.");
    default:
      return modelError(error.kind, error.message.replace(/\b([Tt])he pass\b/g, "$1he fix check"));
  }
};

export const FIX_CHECK_CALL: OneCall<FixAnswer> = {
  name: "fix-check",
  systemPrompt: FIX_CHECK_SYSTEM_PROMPT,
  format: FIX_CHECK_ANSWER_FORMAT,
  effort: FIX_CHECK_EFFORT,
  parse: parseFixAnswer,
  error: fixCheckError,
  failed: "The fix check failed",
  answered: "The fix check answered",
};

/**
 * How a transport counts a fix check's prompt, as its analysis counts a pass's: tokens from the
 * prompt's UTF-8 bytes, plus the transport's own, against the most input its model takes with room
 * left for the answer.
 */
export interface FixCheckWindow {
  readonly bytesPerToken: number;
  readonly overheadTokens: number;
  readonly maxInputTokens: number;
}

/**
 * The share of the window a fix check leaves free. The estimate shares its bytes a token with the
 * transport's passes, and on dense code it runs under the model's count: scale's hono rounds were
 * 1.84 characters a token, about 4% under Claude Code's 1.9 bytes a token.
 */
export const FIX_CHECK_WINDOW_MARGIN = 0.05;

/** Whether a call of `tokens` fits the window, less its margin, and `atMost` when given. */
export const fixCheckFits = (window: FixCheckWindow, tokens: number, atMost?: number): boolean =>
  tokens <= Math.floor(window.maxInputTokens * (1 - FIX_CHECK_WINDOW_MARGIN)) &&
  tokens <= (atMost ?? Number.POSITIVE_INFINITY);

/** The tokens a fix check's call would send, by the transport's estimate. */
export const fixCheckTokens = (
  window: FixCheckWindow,
  input: FixCheckInput,
  thread: CheckedThread,
  call: OneCall<FixAnswer> = FIX_CHECK_CALL,
): number => {
  const bytes =
    Buffer.byteLength(call.systemPrompt, "utf8") +
    Buffer.byteLength(fixCheckPrefix(input), "utf8") +
    Buffer.byteLength(fixCheckMessage(thread), "utf8");
  return window.overheadTokens + Math.ceil(bytes / window.bytesPerToken);
};

/**
 * The fix check on a transport: the shared input as the call's prefix, the same text for every
 * thread of a round, and the thread as its message.
 */
export const fixCheckerOn = (
  run: RunOneCall,
  window: FixCheckWindow,
  /** The evals' fallback asks another effort of it. */
  call: OneCall<FixAnswer> = FIX_CHECK_CALL,
): FixChecker => ({
  fits: (input, thread, atMost) =>
    fixCheckFits(window, fixCheckTokens(window, input, thread, call), atMost),
  async check(input, thread, options) {
    const called = await callOn(run, call, fixCheckMessage(thread), {
      ...options,
      prefix: fixCheckPrefix(input),
    });
    return called.ok ? ok({ answer: called.value.value, usage: called.value.usage }) : called;
  },
});
