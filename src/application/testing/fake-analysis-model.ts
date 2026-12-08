import {
  type DataFlow,
  type HarnessRead,
  type IntentDraft,
  MAX_SEARCH_ASKS,
  type ModelError,
  type ModelPass,
  type ModelUsage,
  type Searched,
  type StepDraft,
} from "../../domain/review/index.ts";
import { err, ok, type Result } from "../../domain/shared/index.ts";
import type {
  AnalysisInput,
  AnalysisModel,
  FindingDraft,
  PassError,
  PassOptions,
  PassOutput,
  TourDraft,
} from "../ports/index.ts";
import { fakeTranscript } from "./fake-transcript.ts";

export interface PassValues {
  intent: IntentDraft;
  findings: FindingDraft[];
  steps: StepDraft[];
}

/** A scripted answer to one pass call: a value (valid or not) or an error. */
export type ScriptedPass<P extends ModelPass> = Result<PassValues[P], PassError>;

export interface ModelCall {
  readonly pass: ModelPass | "checkSize";
  readonly input: AnalysisInput;
  readonly options: PassOptions | undefined;
}

/** Roughly what a tokenizer would count, enough to exercise size budgets. */
const estimateTokens = (input: AnalysisInput): number =>
  Math.ceil(JSON.stringify(input).length / 4);

const filesToReview = (input: AnalysisInput) => input.files.filter((file) => file.hunks.length > 0);

/** How many characters more of an answer each partial gives. */
const PARTIAL_STEP = 48;

/**
 * Returns scripted answers per pass, in order, and derives plausible ones from the input
 * when none are left: a finding on the first added line of each file.
 */
export class FakeAnalysisModel implements AnalysisModel {
  readonly version: string;
  readonly readsHarness: boolean;
  readonly calls: ModelCall[] = [];
  private readonly maxInputTokens: number;
  private readonly transcripts: boolean;
  private readonly scripts: { [P in ModelPass]: ScriptedPass<P>[] } = {
    intent: [],
    findings: [],
    steps: [],
  };

  private readonly scriptedReads: { [P in ModelPass]: (readonly HarnessRead[])[] } = {
    intent: [],
    findings: [],
    steps: [],
  };

  private readonly scriptedFlows: (DataFlow | null)[] = [];

  private readonly scriptedAsks: { [P in ModelPass]: (readonly (readonly string[])[])[] } = {
    intent: [],
    findings: [],
    steps: [],
  };

  constructor(
    options: {
      version?: string;
      maxInputTokens?: number;
      readsHarness?: boolean;
      /** Hand over a transcript of each call, answered or failed. */
      transcripts?: boolean;
    } = {},
  ) {
    this.version = options.version ?? "fake-model/1";
    this.transcripts = options.transcripts ?? false;
    this.readsHarness = options.readsHarness ?? false;
    this.maxInputTokens = options.maxInputTokens ?? Number.POSITIVE_INFINITY;
  }

  script<P extends ModelPass>(pass: P, ...answers: ScriptedPass<P>[]): void {
    this.scripts[pass].push(...answers);
  }

  /** The data flow of the steps pass's next answers; without one, an answer has none. */
  scriptFlow(...flows: (DataFlow | null)[]): void {
    this.scriptedFlows.push(...flows);
  }

  /** What the pass's next answer says it read. Queued beside the scripted answers. */
  scriptReads(pass: ModelPass, ...reads: (readonly HarnessRead[])[]): void {
    this.scriptedReads[pass].push(...reads);
  }

  /**
   * The searches the pass's next calls ask for before they answer, each call's asks in order: a
   * call asks through its `search` option, and one that can't ask fails as a search error.
   */
  scriptAsks(pass: ModelPass, ...calls: (readonly (readonly string[])[])[]): void {
    this.scriptedAsks[pass].push(...calls);
  }

  callsTo(pass: ModelCall["pass"]): ModelCall[] {
    return this.calls.filter((call) => call.pass === pass);
  }

  async checkSize(
    input: AnalysisInput,
    options?: { readonly codeSearch?: boolean },
  ): Promise<Result<{ inputTokens: number }, ModelError>> {
    this.calls.push({ pass: "checkSize", input, options });
    const inputTokens = estimateTokens(input);
    return inputTokens > this.maxInputTokens
      ? err({
          kind: "too-large",
          message: `${inputTokens} input tokens is over the limit of ${this.maxInputTokens}`,
        })
      : ok({ inputTokens });
  }

  async intent(
    input: AnalysisInput,
    options?: PassOptions,
  ): Promise<Result<PassOutput<IntentDraft>, PassError>> {
    return this.answer("intent", input, options, () => {
      const { description } = input.pullRequest;
      const sources = [
        ...(description.trim() === "" ? [] : [{ kind: "description" as const, ref: null }]),
        ...input.tickets.map((ticket) => ({ kind: "ticket" as const, ref: ticket.key })),
      ];
      const files = filesToReview(input);
      return {
        stated: sources.length === 0 ? null : { summary: input.pullRequest.title, sources },
        inferred: {
          summary: `Changes ${files.length} file(s).`,
          behaviorChanges: files.map((file) => `Changes ${file.path}`),
        },
        mismatches: [],
      };
    });
  }

  async findings(
    input: AnalysisInput,
    options?: PassOptions,
  ): Promise<Result<PassOutput<FindingDraft[]>, PassError>> {
    return this.answer("findings", input, options, () =>
      filesToReview(input).flatMap((file) => {
        const added = file.hunks.flatMap((hunk) => {
          const line = hunk.lines.find((one) => one.kind === "add")?.newLine;
          return line == null
            ? []
            : [{ hunkId: hunk.id, side: "new" as const, startLine: line, line }];
        });
        return added.slice(0, 1).map((lines) => ({
          title: `Check ${file.path}`,
          explanation: "Derived by the fake model.",
          lines,
          type: "logic" as const,
          severity: "major" as const,
          suggestion: null,
          guidance: null,
        }));
      }),
    );
  }

  /** Derives no tour and no flow: a fake can't follow calls. Tests script what they need. */
  async steps(
    input: AnalysisInput,
    options?: PassOptions,
  ): Promise<Result<PassOutput<TourDraft>, PassError>> {
    const answered = await this.answer("steps", input, options, () => []);
    if (!answered.ok) return answered;
    const flow = this.scriptedFlows.shift() ?? null;
    return ok({ ...answered.value, value: { steps: answered.value.value, flow } });
  }

  private readonly held: Record<ModelPass, Promise<void> | null> = {
    intent: null,
    findings: null,
    steps: null,
  };

  /** Holds every call of `pass`, once its answer is written, until the returned function is called. */
  hold(pass: ModelPass): () => void {
    const { promise, resolve } = Promise.withResolvers<void>();
    this.held[pass] = promise;
    return () => {
      this.held[pass] = null;
      resolve();
    };
  }

  private async answer<P extends ModelPass>(
    pass: P,
    input: AnalysisInput,
    options: PassOptions | undefined,
    derive: () => PassValues[P],
  ): Promise<Result<PassOutput<PassValues[P]>, PassError>> {
    this.calls.push({ pass, input, options });
    options?.onAnswering?.();
    const searches: Searched[] = [];
    for (const [asked, queries] of (this.scriptedAsks[pass].shift() ?? []).entries()) {
      const search = options?.search ?? null;
      if (search === null || (options?.searched?.length ?? 0) > 0 || asked >= MAX_SEARCH_ASKS) {
        return err({
          kind: "search",
          message: "It asked to search when it couldn't.",
          ...(searches.length > 0 ? { searches } : {}),
        });
      }
      searches.push(...(await search(queries)));
    }
    const answer = this.scripts[pass].shift() ?? ok(derive());
    if (this.transcripts) fakeTranscript(options, pass, answer);
    if (!answer.ok) {
      return searches.length === 0 ? answer : err({ ...answer.error, searches });
    }
    if (options?.onPartial !== undefined) {
      // As a transport that streams delivers it: the answer's text, a few characters more each time.
      const text = JSON.stringify({ pass, [pass]: answer.value });
      options.onPartial("");
      for (let end = PARTIAL_STEP; end < text.length; end += PARTIAL_STEP) {
        options.onPartial(text.slice(0, end));
      }
      options.onPartial(text);
    }
    if (this.held[pass] !== null) await this.held[pass];
    const usage: ModelUsage = {
      pass,
      inputTokens: estimateTokens(input),
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: Math.ceil(JSON.stringify(answer.value).length / 4),
      costUsd: 0,
      billing: "api",
    };
    const reads = this.scriptedReads[pass].shift();
    return ok({
      value: answer.value,
      usage,
      ...(reads === undefined ? {} : { reads }),
      ...(searches.length === 0 ? {} : { searches }),
    });
  }
}
