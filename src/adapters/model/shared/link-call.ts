import { z } from "zod";
import { LinkDraft, type MismatchLinker } from "../../../application/ports/index.ts";
import type { ModelError } from "../../../domain/review/index.ts";
import { err, ok, type Result } from "../../../domain/shared/index.ts";
import type { Effort } from "./effort.ts";
import { invalidOutput, modelError } from "./errors.ts";
import { callOn, type OneCall, type RunOneCall } from "./one-call.ts";
import { toStrictJsonSchema } from "./output-schema.ts";
import { LINKS_SYSTEM_PROMPT, linkMessage } from "./prompts/links.ts";

/** The link call's own answer, as the guardrail call has its own. */
export const LINK_ANSWER_FORMAT = {
  type: "json_schema",
  schema: toStrictJsonSchema(LinkDraft),
} as const;

/** Matching words to words: no code to read, and the review waits for it. */
export const LINK_EFFORT: Effort = "low";

export const parseLinkAnswer = (json: unknown): Result<LinkDraft, ModelError> => {
  const answer = LinkDraft.safeParse(json);
  return answer.success ? ok(answer.data) : err(invalidOutput(z.prettifyError(answer.error)));
};

/** A transport's error in the call's words, where its own speak of a pull request's pass. */
export const linkCallError = (error: ModelError): ModelError => {
  switch (error.kind) {
    case "too-large":
      return modelError(
        "too-large",
        "The review's findings and mismatches are too long for the model's context window.",
      );
    case "refusal":
      return modelError("refusal", "The model declined to say which finding shows which mismatch.");
    default:
      return modelError(error.kind, error.message.replace(/\b([Tt])he pass\b/g, "$1he link call"));
  }
};

export const LINK_CALL: OneCall<LinkDraft> = {
  name: "links",
  systemPrompt: LINKS_SYSTEM_PROMPT,
  format: LINK_ANSWER_FORMAT,
  effort: LINK_EFFORT,
  parse: parseLinkAnswer,
  error: linkCallError,
  failed: "The link call failed",
  answered: "The link call answered",
};

/** The link call on a transport. */
export const linkerOn = (run: RunOneCall): MismatchLinker => ({
  link: (input, options) => callOn(run, LINK_CALL, linkMessage(input), options),
});
