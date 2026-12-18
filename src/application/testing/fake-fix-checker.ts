import type { FixAnswer } from "../../domain/review/index.ts";
import { err, ok, type Result } from "../../domain/shared/index.ts";
import type {
  CheckedThread,
  FixChecker,
  FixCheckInput,
  FixCheckOptions,
  FixCheckOutput,
  PassError,
} from "../ports/index.ts";
import { fakeTranscript } from "./fake-transcript.ts";

/** What the fake was asked, as it was asked. */
export interface FixCheckerCall {
  readonly input: FixCheckInput;
  readonly thread: CheckedThread;
}

/** The fake's answer when nothing is scripted: unclear, resting on nothing. */
export const UNSCRIPTED_FIX_ANSWER: FixAnswer = {
  verdict: "unclear",
  reason: "Nothing was scripted for this thread.",
  lines: [],
};

/**
 * Answers the answer scripted for a thread's path, else the next one scripted for any, else
 * unclear. `calls` keeps what it was asked; while `hold` is on, every call waits until it's
 * released, and `release(path)` lets one thread's through alone.
 */
export class FakeFixChecker implements FixChecker {
  readonly calls: FixCheckerCall[] = [];
  private readonly byPath = new Map<string, Result<FixAnswer, PassError>[]>();
  private readonly scripts: Result<FixAnswer, PassError>[] = [];
  private held: { promise: Promise<void>; resolve: () => void } | null = null;
  private readonly waiting = new Map<string, (() => void)[]>();
  private readonly transcripts: boolean;

  constructor(options: { readonly transcripts?: boolean } = {}) {
    this.transcripts = options.transcripts ?? false;
  }

  script(...answers: Result<FixAnswer, PassError>[]): void {
    this.scripts.push(...answers);
  }

  /** Scripts the answer to the checks of threads on `path`, in order. */
  scriptFor(path: string, ...answers: Result<FixAnswer, PassError>[]): void {
    this.byPath.set(path, [...(this.byPath.get(path) ?? []), ...answers]);
  }

  /** Holds every call until the returned function is called. */
  hold(): () => void {
    const { promise, resolve } = Promise.withResolvers<void>();
    this.held = { promise, resolve };
    return () => {
      this.held = null;
      resolve();
      for (const waiting of this.waiting.values()) for (const one of waiting) one();
      this.waiting.clear();
    };
  }

  /** Lets the held calls on threads of `path` through, and only those. */
  release(path: string): void {
    for (const one of this.waiting.get(path) ?? []) one();
    this.waiting.delete(path);
  }

  async check(
    input: FixCheckInput,
    thread: CheckedThread,
    options?: FixCheckOptions,
  ): Promise<Result<FixCheckOutput, PassError>> {
    this.calls.push({ input, thread });
    options?.onAnswering?.();
    const answer =
      this.byPath.get(thread.path)?.shift() ?? this.scripts.shift() ?? ok(UNSCRIPTED_FIX_ANSWER);
    if (this.held !== null) {
      const { promise, resolve } = Promise.withResolvers<void>();
      this.waiting.set(thread.path, [...(this.waiting.get(thread.path) ?? []), resolve]);
      await Promise.race([promise, this.held.promise]);
    }
    if (this.transcripts) fakeTranscript(options, thread.path, answer);
    if (!answer.ok) return err(answer.error);
    return ok({
      answer: answer.value,
      usage: {
        inputTokens: 40,
        cacheReadTokens: 3_200,
        cacheWriteTokens: 0,
        outputTokens: Math.ceil(answer.value.reason.length / 4),
        costUsd: 0,
        billing: "api",
      },
    });
  }
}
