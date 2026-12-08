import { z } from "zod";
import type {
  AnalysisInput,
  AnalysisModel,
  PassError,
  PassOptions,
  PassOutput,
} from "../../../application/ports/index.ts";
import type {
  HarnessRead,
  ModelError,
  ModelPass,
  ModelSession,
  ModelUsage,
  Searched,
} from "../../../domain/review/index.ts";
import { err, ok, type Result } from "../../../domain/shared/index.ts";
import { invalidOutput } from "./errors.ts";
import { citedCommits } from "./history-refs.ts";
import { AnyPassAnswer } from "./output-schema.ts";

export type Answer = AnyPassAnswer["answer"];

export interface AnsweredPass {
  readonly answer: unknown;
  readonly usage: ModelUsage;
  /** What it read of the harness; none when absent. */
  readonly reads?: readonly HarnessRead[];
  /** The code searches it asked for; none when absent. */
  readonly searches?: readonly Searched[];
  /** What its session did besides answering, on a transport that says. */
  readonly session?: ModelSession;
}

/** One pass on one transport: the model's answer as it came, unparsed, and what it used. */
export type RunPass = (
  pass: ModelPass,
  input: AnalysisInput,
  options: PassOptions | undefined,
) => Promise<Result<AnsweredPass, PassError>>;

export const parseAnswer = (json: unknown): Result<Answer, ModelError> => {
  const answer = AnyPassAnswer.safeParse(json);
  return answer.success
    ? ok(answer.data.answer)
    : err(invalidOutput(z.prettifyError(answer.error)));
};

/** The text of a clarification's answer, or null for an answer that isn't one. */
export const clarificationText = (json: unknown): string | null => {
  const answer = parseAnswer(json);
  return answer.ok && answer.value.pass === "clarification" ? answer.value.answer : null;
};

/** The passes over a transport's `runPass`, which every pass shares. */
export const createPassModel = (transport: {
  readonly version: string;
  readonly readsHarness: boolean;
  readonly checkSize: AnalysisModel["checkSize"];
  readonly runPass: RunPass;
}): AnalysisModel => {
  const run = async <T>(
    pass: ModelPass,
    input: AnalysisInput,
    options: PassOptions | undefined,
    pick: (answer: Answer) => T | null,
  ): Promise<Result<PassOutput<T>, PassError>> => {
    const answered = await transport.runPass(pass, input, options);
    if (!answered.ok) return answered;
    const { usage, reads, searches, session } = answered.value;
    const read = {
      ...(reads === undefined ? {} : { reads }),
      ...(searches === undefined || searches.length === 0 ? {} : { searches }),
      ...(session === undefined ? {} : { session }),
    };
    const answer = parseAnswer(answered.value.answer);
    if (!answer.ok) return err({ ...answer.error, ...read });
    const value = pick(answer.value);
    if (value === null) {
      return err({
        ...invalidOutput(`answered the ${answer.value.pass} task instead of ${pass}`),
        ...read,
      });
    }
    return ok({ value, usage, ...read });
  };

  return {
    version: transport.version,
    readsHarness: transport.readsHarness,
    checkSize: transport.checkSize,

    intent: (input, options) =>
      run("intent", input, options, (answer) => (answer.pass === "intent" ? answer.intent : null)),

    findings: (input, options) =>
      run("findings", input, options, (answer) =>
        answer.pass === "findings" ? citedCommits(answer.findings, input.lineHistory) : null,
      ),

    steps: (input, options) =>
      run("steps", input, options, (answer) =>
        answer.pass === "steps" ? { steps: answer.steps, flow: answer.flow } : null,
      ),
  };
};
