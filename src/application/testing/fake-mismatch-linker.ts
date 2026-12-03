import type { ModelError } from "../../domain/review/index.ts";
import { ok, type Result } from "../../domain/shared/index.ts";
import type {
  CallOptions,
  LinkDraft,
  LinkInput,
  LinkOutput,
  MismatchLinker,
} from "../ports/index.ts";
import { fakeTranscript } from "./fake-transcript.ts";

/**
 * Answers scripted results in order, then `answer` on every call, no links by default. `calls`
 * keeps what it was asked; a call made while `hold` is on waits until it's released.
 */
export class FakeMismatchLinker implements MismatchLinker {
  readonly calls: LinkInput[] = [];
  private readonly answer: LinkDraft;
  private readonly scripts: Result<LinkDraft, ModelError>[] = [];
  private held: Promise<void> | null = null;
  private readonly transcripts: boolean;

  constructor(
    options: {
      readonly answer?: LinkDraft;
      /** Hand over a transcript of each call, answered or failed. */
      readonly transcripts?: boolean;
    } = {},
  ) {
    this.transcripts = options.transcripts ?? false;
    this.answer = options.answer ?? { links: [] };
  }

  script(...answers: Result<LinkDraft, ModelError>[]): void {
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

  async link(input: LinkInput, options?: CallOptions): Promise<Result<LinkOutput, ModelError>> {
    this.calls.push(input);
    if (this.held !== null) await this.held;
    const answer = this.scripts.shift() ?? ok(this.answer);
    if (this.transcripts) fakeTranscript(options, "links", answer);
    if (!answer.ok) return answer;
    return ok({
      value: answer.value,
      usage: {
        inputTokens: Math.ceil(JSON.stringify(input).length / 4),
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: Math.ceil(JSON.stringify(answer.value).length / 4),
        costUsd: 0,
        billing: "api",
      },
    });
  }
}
