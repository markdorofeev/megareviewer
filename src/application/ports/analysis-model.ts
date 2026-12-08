import type {
  CallGraphHint,
  FileStatus,
  Hunk,
  HunkId,
  MechanicalProof,
  UnchangedUse,
} from "../../domain/diff/index.ts";
import type { InputLineHistory } from "../../domain/history/index.ts";
import type {
  Commit,
  DataFlow,
  Effort,
  FindingDraft,
  GuidanceRef,
  HarnessHeading,
  HarnessRead,
  IntentDraft,
  ModelError,
  ModelSession,
  ModelUsage,
  PreferenceKind,
  Searched,
  StepDraft,
  Ticket,
  Transcript,
} from "../../domain/review/index.ts";
import type { Result } from "../../domain/shared/index.ts";

export interface AnalysisInputFile {
  readonly path: string;
  readonly oldPath: string | null;
  readonly status: FileStatus;
  readonly language: string | null;
  /** Every hunk in the file has a mechanical proof. */
  readonly mechanical: boolean;
  /** Hunks without a proof, with full lines. */
  readonly hunks: readonly Hunk[];
  /** Hunks with a proof, sent as stats only. */
  readonly mechanicalHunks: readonly {
    readonly hunkId: HunkId;
    readonly proof: MechanicalProof;
    readonly additions: number;
    readonly deletions: number;
  }[];
  /** Full new-side content, when it fits the budget. */
  readonly headContent: string | null;
}

export interface AnalysisInput {
  readonly pullRequest: {
    readonly title: string;
    readonly description: string;
    readonly sourceBranch: string;
    readonly targetBranch: string;
    readonly commits: readonly Commit[];
    readonly url: string;
  };
  readonly tickets: readonly Ticket[];
  readonly files: readonly AnalysisInputFile[];
  readonly callGraph: readonly CallGraphHint[];
  /** Code outside the PR that uses what it changes; empty when no checkout was read. */
  readonly unchangedCallers: readonly InputUnchangedCallers[];
  readonly guidance: InputGuidance;
  /** Null when the model doesn't read the harness, or there's nothing in it to read. */
  readonly harness: InputHarness | null;
  /**
   * Why the lines the PR removes or rewrites were written, or why the run wasn't given it; null
   * when the run started with the line-history flag off.
   */
  readonly lineHistory: InputLineHistory | null;
}

/** The uses outside the PR of one definition the PR changes. */
export interface InputUnchangedCallers {
  readonly symbol: string;
  /** The hunk that changes the definition. */
  readonly hunkId: HunkId;
  readonly uses: readonly UnchangedUse[];
  /** How many more uses there are than `uses` holds. */
  readonly more: number;
}

/** The harness files a pass can read and isn't given, as the copies it reads. */
export interface InputHarness {
  /** Nearest a root first. Paths are in the pass's directory, and lines are the copy's. */
  readonly files: readonly {
    readonly ref: GuidanceRef;
    readonly path: string;
    readonly bytes: number;
    readonly lines: number;
    readonly linkedFrom: string | null;
    readonly headings: readonly HarnessHeading[];
  }[];
  readonly contents: ReadonlyMap<string, string>;
}

/** How many rounds of reading a pass has before it must answer. */
export const MAX_READ_ROUNDS = 8;

/**
 * What the reviewer wants the passes to look for and leave out, and the repository's guideline
 * files, each by the ref a finding marks it with. Both empty when there's none.
 */
export interface InputGuidance {
  readonly preferences: readonly {
    readonly ref: GuidanceRef;
    readonly kind: PreferenceKind;
    readonly text: string;
    /** Everywhere, or the pull request's repository. */
    readonly scope: "global" | "repo";
  }[];
  readonly guidelines: readonly {
    readonly ref: GuidanceRef;
    readonly path: string;
    /** The file that imports it; null for a root. */
    readonly linkedFrom: string | null;
    readonly content: string;
  }[];
}

export const NO_GUIDANCE: InputGuidance = { preferences: [], guidelines: [] };

export interface PassOutput<T> {
  readonly value: T;
  readonly usage: ModelUsage;
  /** What the pass read of the harness, in order; none when absent. */
  readonly reads?: readonly HarnessRead[];
  /** The code searches it asked for, with what each gave, in order; none when absent. */
  readonly searches?: readonly Searched[];
  /** What its session did besides answering, on a transport that says. */
  readonly session?: ModelSession;
}

/** Why a pass failed, with what it had read by then and what its session did. */
export type PassError = ModelError & {
  readonly reads?: readonly HarnessRead[];
  readonly searches?: readonly Searched[];
  readonly session?: ModelSession;
};

/**
 * Runs the queries of one ask of a findings pass, at most `QUERIES_PER_ASK`, and gives each with the
 * hits the pass is given or why it has none. The transport calls it and never sees the port.
 */
export type SearchCode = (queries: readonly string[]) => Promise<readonly Searched[]>;

/** Options every model call takes. */
export interface CallOptions {
  /**
   * Called once with the call's whole conversation when it ends, answered or failed, once anything
   * was sent to the model. A call that crashes may not call it.
   */
  readonly onTranscript?: (transcript: Transcript) => void;
}

/** A pass's answer as the server read it, in the shape the pass answers in. */
export type PreviousAnswer =
  | { readonly pass: "intent"; readonly intent: IntentDraft }
  | { readonly pass: "findings"; readonly findings: readonly FindingDraft[] }
  | {
      readonly pass: "steps";
      readonly steps: readonly StepDraft[];
      readonly flow: DataFlow | null;
    };

export interface PassOptions extends CallOptions {
  /** Validation problems with the previous attempt's output, for the model to fix. */
  readonly feedback?: readonly string[];
  /**
   * The previous attempt's answer, when it parsed, for the model to change only where `feedback`
   * says. A retry given one runs at low effort, whatever `effort` asks.
   */
  readonly previous?: PreviousAnswer;
  /**
   * Called once the model has read the input and begun its answer, which is when the input is in
   * the prompt cache. A transport that can't tell doesn't call it.
   */
  readonly onAnswering?: () => void;
  /**
   * Called with the answer's text so far as the model writes it, each time more of it comes; a new
   * answer in the same call, after one refused, starts again from nothing. A transport that gets
   * the answer only whole doesn't call it.
   */
  readonly onPartial?: (text: string) => void;
  /**
   * The run asked for the tour. Every pass of such a run answers through the schema that has the
   * steps pass's variant too, so that they share one cache; a run without the tour sends the two.
   */
  readonly tour?: boolean;
  /** The pass runs on the prompt alone: its read tool failed, or it ran out of rounds. */
  readonly withoutReader?: boolean;
  /**
   * The run can search the reviewer's other repositories. On a transport whose passes share one
   * schema, every pass of it sends the union with the variant that asks, so they share one cache.
   */
  readonly codeSearch?: boolean;
  /**
   * What the findings pass of such a run asks with; null or absent on every other pass, and on a
   * call that can't ask.
   */
  readonly search?: SearchCode | null;
  /**
   * The searches an earlier answer of the pass was given, which a retry is given again: it mends an
   * answer whose findings may rest on them, and can't ask.
   */
  readonly searched?: readonly Searched[];
  /** The pass runs without the variant that asks: it asked when it couldn't. */
  readonly withoutSearch?: boolean;
  /**
   * The effort the run asks of this pass, in place of the pass's own. A model that doesn't take it
   * gets the nearest it does. A retry given its `previous` answer runs at low all the same.
   */
  readonly effort?: Effort;
}

// The passes' drafts are the domain's: model output is untrusted input, which the adapter parses
// with them, for only what the sent schema says, before returning it.
export { FindingDraft } from "../../domain/review/index.ts";

/** What the steps pass answers: the tour's steps, and the data flow or none. */
export interface TourDraft {
  readonly steps: StepDraft[];
  readonly flow: DataFlow | null;
}

export interface AnalysisModel {
  /** Changes whenever prompts, schemas or the model change. Part of the cache key. */
  readonly version: string;
  /** Whether its passes can read the harness's files on request. */
  readonly readsHarness: boolean;
  /**
   * Fails with "too-large" if the input can't fit the configured budget, with room for the most a
   * findings pass can be given of code search on a run that can search.
   */
  checkSize(
    input: AnalysisInput,
    options?: { readonly codeSearch?: boolean },
  ): Promise<Result<{ inputTokens: number }, ModelError>>;
  intent(
    input: AnalysisInput,
    options?: PassOptions,
  ): Promise<Result<PassOutput<IntentDraft>, PassError>>;
  /** Reads no other pass's answer, so it starts once the PR is in the cache. */
  findings(
    input: AnalysisInput,
    options?: PassOptions,
  ): Promise<Result<PassOutput<FindingDraft[]>, PassError>>;
  /**
   * The page's tour, what matters most first, and how data moves through the change; only a run
   * that asks for the tour calls it.
   */
  steps(
    input: AnalysisInput,
    options?: PassOptions,
  ): Promise<Result<PassOutput<TourDraft>, PassError>>;
}
