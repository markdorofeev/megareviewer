import type { Exchange } from "../../domain/review/index.ts";
import { err, ok, type Result } from "../../domain/shared/index.ts";
import type {
  AnalysisInput,
  ClarificationOutput,
  ClarifiedPoint,
  Clarifier,
  ClarifyOptions,
  PassError,
  RunShape,
} from "../ports/index.ts";
import { fakeTranscript } from "./fake-transcript.ts";

/** What the fake was asked, as it was asked. */
export interface ClarifierCall {
  readonly input: AnalysisInput;
  readonly run: RunShape;
  readonly point: ClarifiedPoint;
  readonly earlier: readonly Exchange[];
  readonly question: string;
}

/**
 * Answers scripted results in order, then "Answer to: <question>" on every call, calling
 * `onPartial` with the answer in three pieces first. `calls` keeps what it was asked; a call made
 * while `hold` is on waits, after its first piece, until it's released.
 */
export class FakeClarifier implements Clarifier {
  readonly calls: ClarifierCall[] = [];
  private readonly scripts: Result<string, PassError>[] = [];
  private held: Promise<void> | null = null;
  private readonly transcripts: boolean;

  constructor(options: { readonly transcripts?: boolean } = {}) {
    this.transcripts = options.transcripts ?? false;
  }

  script(...answers: Result<string, PassError>[]): void {
    this.scripts.push(...answers);
  }

  /** Holds every call until the returned function is called. */
  hold(): () => void {
    const { promise, resolve } = Promise.withResolvers<void>();
    this.held = promise;
    return () => {
      this.held = null;
      resolve();
    };
  }

  async clarify(
    input: AnalysisInput,
    run: RunShape,
    point: ClarifiedPoint,
    earlier: readonly Exchange[],
    question: string,
    options?: ClarifyOptions,
  ): Promise<Result<ClarificationOutput, PassError>> {
    this.calls.push({ input, run, point, earlier, question });
    const answer = this.scripts.shift() ?? ok(`Answer to: ${question}`);
    const third = answer.ok ? Math.ceil(answer.value.length / 3) : 0;
    if (answer.ok) options?.onPartial?.(answer.value.slice(0, third));
    if (this.held !== null) await this.held;
    if (this.transcripts) fakeTranscript(options, question, answer);
    if (!answer.ok) return err(answer.error);
    options?.onPartial?.(answer.value.slice(0, 2 * third));
    options?.onPartial?.(answer.value);
    return ok({
      answer: answer.value,
      usage: {
        inputTokens: Math.ceil(question.length / 4),
        cacheReadTokens: 5_815,
        cacheWriteTokens: 0,
        outputTokens: Math.ceil(answer.value.length / 4),
        costUsd: 0,
        billing: "api",
      },
    });
  }
}
