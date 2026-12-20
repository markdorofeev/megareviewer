import type { FileChange } from "../../domain/diff/index.ts";
import {
  type Analysis,
  type AnalysisId,
  type CodeFacts,
  checkAnswer,
  codeFacts,
  type FixCheck,
  type GoneSince,
  goneSince,
  linesThen,
  type ModelCall,
  type ModelOption,
  type ReviewThread,
  type Sha,
  type SinceLastReview,
  type ThreadId,
  threadLines,
  threadsToCheck,
} from "../../domain/review/index.ts";
import { err, ok, type Result } from "../../domain/shared/index.ts";
import type { CheckedThread, FixChecker, FixCheckInput } from "../ports/index.ts";
import type { AppDeps } from "./deps.ts";
import { appError, fromHostError, type UseCaseError } from "./errors.ts";
import type { SinceLastReviewView } from "./since-last-review.ts";
import { transcriptCatcher, transcriptKeeper } from "./transcripts.ts";

/** The largest file read at a thread's commit that's kept in the file cache, as the page's. */
const MAX_CACHED_BYTES = 1024 * 1024;

/** At most this many checks call the model at once, across analyses. */
export const MAX_CHECKS_AT_ONCE = 4;

export const INTERRUPTED_CHECK = "megareviewer stopped before the check ended: check again";

/** Why Claude isn't checking the threads: the page shows the code's facts alone. */
export const NO_MODEL = "No model has been chosen on this machine yet";

/** Why a thread wasn't checked: the changes on its own file don't fit the model. */
export const ownChangesTooLarge = (path: string) =>
  `The changes since your review on its file, ${path}, are too large to check`;

/**
 * The most tokens a thread's own input takes with other files' changes in it. Its own file and the
 * changes on it always go, up to the model's window; the cap limits only the changes on other files,
 * so the call stays near a shared input's size: filling it to a 400k-token window would write a
 * cache of its own for each thread, about $1.5 and 8 s a thread on Sonnet, where the adversarial
 * eval's own-file inputs, with no other files' changes at all, were right 8 of 8 times at $0.015.
 */
export const OWN_INPUT_TOKENS = 60_000;

/** What a call's record says when it got an input of its own. */
export const OWN_INPUT =
  "Checked with an input of its own: the round's shared input is too large for the model";

/**
 * The input a thread's call gets: the round's *shared* one, which every thread's call sends the
 * same so the later ones read it from the cache; one of its *own*, when the shared one doesn't fit
 * the model; or none, and why.
 */
export type FixCheckPlan =
  | { readonly kind: "shared" | "own"; readonly input: FixCheckInput }
  | { readonly kind: "failed"; readonly error: string };

/** The characters a file's hunks take in the input, to order the files smallest first. */
const changesSize = (hunks: FixCheckInput["hunks"]): number =>
  hunks.reduce(
    (sum, { hunk, interdiff }) =>
      sum + (interdiff ?? hunk.lines).reduce((lines, line) => lines + line.text.length + 1, 0),
    0,
  );

/**
 * A thread's own input when the shared one doesn't fit: its file whole and the changes on it, then
 * the changes on other files, smallest first, while the input stays within `OWN_INPUT_TOKENS`. A
 * file's changes are in whole or left out, never cut, and the input names those left out. When its
 * file doesn't fit the window with its changes, the file is left out and says so; null when even
 * its changes alone don't fit.
 */
const ownInput = (
  whole: FixCheckInput,
  thread: CheckedThread,
  checker: Pick<FixChecker, "fits">,
): FixCheckInput | null => {
  const byPath = new Map<string, FixCheckInput["hunks"][number][]>();
  for (const one of whole.hunks)
    byPath.set(one.hunk.path, [...(byPath.get(one.hunk.path) ?? []), one]);
  const others = [...byPath.entries()]
    .filter(([path]) => path !== thread.path)
    .sort(([, a], [, b]) => changesSize(a) - changesSize(b))
    .map(([path]) => path);
  const file = whole.files.find((one) => one.path === thread.path);
  /** The input with the changes on the thread's file and the first `count` others. */
  const withOthers = (count: number, files: FixCheckInput["files"]): FixCheckInput => {
    const kept = new Set([thread.path, ...others.slice(0, count)]);
    return {
      ...whole,
      hunks: whole.hunks.filter(({ hunk }) => kept.has(hunk.path)),
      files,
      leftOutChanges: others.slice(count),
    };
  };
  // Its file whole first; else left out, when it was read, so its changes may still fit.
  const candidates: FixCheckInput["files"][] =
    file === undefined
      ? [[]]
      : file.content === null
        ? [[file]]
        : [[file], [{ ...file, content: null, leftOut: "too-large" }]];
  const files = candidates.find((candidate) => checker.fits(withOthers(0, candidate), thread));
  if (files === undefined) return null;
  // Each file's changes only add to the prompt, so the most that fit is found by halving.
  let fit = 0;
  let over = others.length + 1;
  while (over - fit > 1) {
    const middle = Math.floor((fit + over) / 2);
    if (checker.fits(withOthers(middle, files), thread, OWN_INPUT_TOKENS)) fit = middle;
    else over = middle;
  }
  return withOthers(fit, files);
};

/**
 * Each thread's input: the shared one when the checker holds it with the thread, by its own count,
 * else one of its own, else none and why. Nothing is cut: what's left out is whole, and named.
 */
export const planFixChecks = (
  whole: FixCheckInput,
  threads: readonly CheckedThread[],
  checker: Pick<FixChecker, "fits">,
): readonly FixCheckPlan[] =>
  threads.map((thread): FixCheckPlan => {
    if (checker.fits(whole, thread)) return { kind: "shared", input: whole };
    const own = ownInput(whole, thread, checker);
    return own === null
      ? { kind: "failed", error: ownChangesTooLarge(thread.path) }
      : { kind: "own", input: own };
  });

/** A thread whose check is starting: the thread, as the call reads it, and its input. */
interface Started {
  readonly thread: ReviewThread;
  readonly checked: CheckedThread;
  readonly plan: FixCheckPlan;
}

/**
 * Whether the commits since the review deleted a file a thread is on: the PR deletes it now, or it
 * was a file the PR added and its hunk is gone, with nothing of it in the PR's diff now.
 */
const deletedSince = (
  path: string,
  files: readonly FileChange[],
  delta: SinceLastReview,
): boolean =>
  files.some((file) => file.status === "deleted" && (file.oldPath ?? file.path) === path) ||
  (!files.some((file) => file.path === path) &&
    delta.gone.some((hunk) => hunk.path === path && hunk.oldStart === 0 && hunk.oldLines === 0));

/**
 * What every thread's call reads, before it's planned: the PR's words, the delta's changed and new
 * hunks, its gone hunks read against the head, and the threads' files at the head; and the gone
 * hunks again, for the line check. `headContent` has each of those files, null when it can't be read.
 */
export const fixCheckInputOf = (
  pullRequest: FixCheckInput["pullRequest"],
  files: readonly FileChange[],
  delta: SinceLastReview,
  threadPaths: readonly string[],
  headContent: ReadonlyMap<string, string | null>,
): { readonly input: FixCheckInput; readonly gone: readonly GoneSince[] } => {
  const hunks = new Map(
    files.flatMap((file) => file.hunks.map((hunk) => [hunk.id, hunk] as const)),
  );
  const gone = delta.gone.map((hunk) =>
    goneSince(
      hunk,
      files.find((file) => file.path === hunk.path),
      headContent.get(hunk.path) ?? null,
    ),
  );
  return {
    input: {
      pullRequest,
      hunks: [
        ...delta.hunks.flatMap(({ hunkId, class: kind, interdiff }) => {
          const hunk = hunks.get(hunkId);
          return hunk === undefined || kind === "seen" ? [] : [{ hunk, class: kind, interdiff }];
        }),
        ...gone.map(({ hunk, lines }) => ({ hunk, class: "gone" as const, interdiff: lines })),
      ],
      files: [...new Set(threadPaths)].map((path) => {
        const content = headContent.get(path) ?? null;
        return {
          path,
          content,
          leftOut:
            content !== null ? null : deletedSince(path, files, delta) ? "deleted" : "unreadable",
        };
      }),
    },
    gone,
  };
};

/** A thread of the reviewer's in Since your review: what the code shows, and Claude's check. */
export interface ThreadFixCheck {
  readonly threadId: ThreadId;
  readonly facts: CodeFacts;
  /** Null when Claude hasn't checked it, and won't: see `unchecked`. */
  readonly check: FixCheck | null;
}

export interface FixChecksView {
  /** The last review the threads are checked against; null without a delta. */
  readonly lastReviewHead: Sha | null;
  readonly threads: readonly ThreadFixCheck[];
  /** Why Claude isn't checking threads that have no check; null when it is or did. */
  readonly unchecked: string | null;
}

const NONE: FixChecksView = { lastReviewHead: null, threads: [], unchecked: null };

/** What a round of checks needs that's the same for every thread. */
interface Round {
  readonly analysis: Analysis;
  readonly delta: SinceLastReview;
  readonly option: ModelOption;
  readonly checker: FixChecker;
  readonly reviewerId: string | null;
  /** The delta's gone hunks read against the head, whose head lines the line check accepts. */
  readonly gone: readonly GoneSince[];
}

/**
 * Where an outdated thread was written: its first comment's commit and the line on it, which
 * GitHub keeps on every thread; null on the base's side, or where the host keeps no commit, as
 * Bitbucket doesn't.
 */
export const writtenAt = (
  thread: ReviewThread,
): { readonly sha: Sha; readonly line: number } | null => {
  const sha = thread.comments[0]?.originalCommit ?? null;
  return thread.side !== "new" || sha === null || thread.originalLine === null
    ? null
    : { sha, line: thread.originalLine };
};

/** The line a thread was written on, from its file at that commit; null when it isn't there. */
export const writtenLines = (
  thread: ReviewThread,
  contentWhenWritten: string | null,
): readonly string[] | null => {
  const at = writtenAt(thread);
  const line = at === null ? undefined : contentWhenWritten?.split("\n")[at.line - 1];
  return line === undefined ? null : [line];
};

/**
 * The thread as the call reads it: its words are data, whoever wrote them. Its lines then are the
 * last review's when the diff tells them; else, for an outdated thread, the lines it was written
 * on, `written`, when they were read, and the call says when they're older than the last review.
 */
export const checkedThread = (
  thread: ReviewThread,
  delta: SinceLastReview,
  analysis: Pick<Analysis, "files">,
  reviewerId: string | null,
  written: readonly string[] | null = null,
): CheckedThread => {
  const fromDiff = linesThen(thread, delta, analysis.files);
  const before =
    fromDiff === null && written !== null && writtenAt(thread)?.sha !== delta.lastReview.headSha;
  return {
    path: thread.path,
    side: thread.side,
    lines: threadLines(thread),
    linesThen: fromDiff ?? written,
    ...(before ? { linesThenWritten: true } : {}),
    comments: thread.comments.map((comment) => ({
      author: comment.author.name,
      reviewer: comment.author.id === reviewerId,
      body: comment.body,
    })),
  };
};

/** What a call's record says of what its input left out, which the model didn't see. */
const leftOutOf = (plan: FixCheckPlan): string[] => {
  if (plan.kind === "failed") return [];
  const { input } = plan;
  const tooLarge = input.files.flatMap((file) => (file.leftOut === "too-large" ? [file.path] : []));
  const changes = input.leftOutChanges ?? [];
  return [
    ...(tooLarge.length === 0
      ? []
      : [`Left out of the input as too large for the model: ${tooLarge.join(", ")}`]),
    ...(changes.length === 0
      ? []
      : [
          `Left out of the input as too large for the model, the changes on: ${changes.join(", ")}`,
        ]),
  ];
};

/** The call's notes, when it has any: the record has none rather than an empty list. */
const notesOf = (...lists: readonly (readonly string[])[]): { notes?: readonly string[] } => {
  const notes = lists.flat();
  return notes.length === 0 ? {} : { notes };
};

/** Runs at most `limit` tasks at once, in the order they're queued. */
const limiter = (limit: number) => {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (running >= limit) await new Promise<void>((resolve) => waiting.push(resolve));
    running += 1;
    try {
      return await task();
    } finally {
      running -= 1;
      waiting.shift()?.();
    }
  };
};

/**
 * The fix check: for each thread the reviewer started before their last review, what the code
 * shows since, at once, and Claude's verdict, one call a thread, started the first time the
 * reviewer opens Since your review on an analysis, apart from the request. Nothing here resolves a
 * thread or posts on the host.
 */
export const createFixCheckUseCases = (
  deps: AppDeps,
  since: {
    readonly sinceLastReview: (
      id: AnalysisId,
    ) => Promise<Result<SinceLastReviewView, UseCaseError>>;
    readonly getFileContent: (
      id: AnalysisId,
      side: "base" | "head",
      path: string,
    ) => Promise<Result<{ readonly content: string | null }, UseCaseError>>;
  },
) => {
  const slots = limiter(MAX_CHECKS_AT_ONCE);
  /** Checks running, by analysis: `${lastReviewHead} ${threadId}`. */
  const running = new Map<AnalysisId, Set<string>>();
  /** Threads being written down as checking, between the read and the write. */
  const starting = new Set<string>();

  const runningOn = (id: AnalysisId): Set<string> => {
    const known = running.get(id);
    if (known !== undefined) return known;
    const made = new Set<string>();
    running.set(id, made);
    return made;
  };

  /** The reviewer's threads against the analysis's last review, with the delta. */
  const read = async (
    id: AnalysisId,
  ): Promise<
    Result<
      {
        analysis: Analysis;
        delta: SinceLastReview;
        threads: readonly ReviewThread[];
        reviewerId: string | null;
      } | null,
      UseCaseError
    >
  > => {
    const analysis = await deps.store.getAnalysis(id);
    if (analysis === null) return err(appError("not-found", `No analysis ${id}`));
    const view = await since.sinceLastReview(id);
    if (!view.ok) return view;
    const { delta } = view.value;
    if (delta === null) return ok(null);
    const { ref } = analysis.key;
    const threadSource = deps.threads[ref.repo.host];
    const host = deps.hosts[ref.repo.host];
    if (threadSource === undefined || host === undefined) {
      return err(appError("host-not-configured", `${ref.repo.host} isn't configured`));
    }
    const [list, user] = await Promise.all([
      threadSource.getThreads(ref),
      host.currentUser(ref.repo),
    ]);
    if (!list.ok) return err(fromHostError(list.error));
    const reviewerId = user.ok ? user.value.id : null;
    const threads = threadsToCheck(list.value.threads, reviewerId, delta.lastReview.at);
    return ok({ analysis, delta, threads, reviewerId });
  };

  /** The option the last model call used, its checker, or why there's none to check with. */
  const checkerFor = async (): Promise<
    Result<{ option: ModelOption; checker: FixChecker }, string>
  > => {
    const lastId = await deps.store.getLastModelOption();
    if (lastId === null) return err(NO_MODEL);
    const { options } = await deps.models.options();
    const option = options.find((one) => one.id === lastId);
    if (option === undefined) return err(NO_MODEL);
    const name = `${option.modelName} through ${option.providerName}`;
    if (!option.available) return err(`${name} can't run: ${option.reason ?? "it can't run"}`);
    const checker = deps.models.fixChecker(option.id);
    return checker === null ? err(`${name} can't check fixes`) : ok({ option, checker });
  };

  /** What every thread's call shares, and the gone hunks for the line check, from the head's files. */
  const inputOf = async (
    analysis: Analysis,
    delta: SinceLastReview,
    threads: readonly ReviewThread[],
  ): Promise<{ readonly input: FixCheckInput; readonly gone: readonly GoneSince[] }> => {
    const paths = [
      ...new Set([...threads.map((thread) => thread.path), ...delta.gone.map((hunk) => hunk.path)]),
    ];
    const contents = await Promise.all(
      paths.map(async (path) => {
        const read = await since.getFileContent(analysis.id, "head", path);
        return [path, read.ok ? read.value.content : null] as const;
      }),
    );
    return fixCheckInputOf(
      {
        title: analysis.pullRequest?.title ?? "",
        description: analysis.pullRequest?.description ?? "",
      },
      analysis.files,
      delta,
      threads.map((thread) => thread.path),
      new Map(contents),
    );
  };

  /**
   * The lines an outdated thread was written on, read from the host at its first comment's commit,
   * through the file cache; null when the diff tells its lines then, or they can't be read.
   */
  const writtenOf = async (
    analysis: Analysis,
    delta: SinceLastReview,
    thread: ReviewThread,
  ): Promise<readonly string[] | null> => {
    const at = writtenAt(thread);
    if (at === null || linesThen(thread, delta, analysis.files) !== null) return null;
    const { repo } = analysis.key.ref;
    const file = { sha: at.sha, path: thread.path };
    const cached = await deps.fileCache.get(repo, file);
    if (cached !== null) return writtenLines(thread, cached.content);
    const host = deps.hosts[repo.host];
    const read = host === undefined ? null : await host.getFiles(repo, [file]);
    if (read === null || !read.ok) return null;
    const content = read.value[0] ?? null;
    // As the page's own reads, a file over 1 MB isn't kept.
    if (content === null || new TextEncoder().encode(content).byteLength <= MAX_CACHED_BYTES) {
      await deps.fileCache.put(repo, file, content);
    }
    return writtenLines(thread, content);
  };

  /** Checks one thread and writes what came of it. */
  const checkOne = async (
    round: Round,
    { thread, checked: asked, plan }: Started,
    started: FixCheck,
    place: number,
    onAnswering: () => void,
  ): Promise<FixCheck> => {
    const { analysis, delta, option, checker } = round;
    if (plan.kind === "failed") throw new Error("A thread with no input was called");
    const startedAt = deps.clock.now();
    const transcript = transcriptCatcher();
    const called = await checker.check(plan.input, asked, {
      onTranscript: transcript.onTranscript,
      onAnswering,
    });
    const endedAt = deps.clock.now();
    const checked = called.ok
      ? checkAnswer(called.value.answer, thread, delta, analysis.files, round.gone)
      : null;
    const error = called.ok ? null : called.error;
    const session = called.ok ? called.value.session : error?.session;
    const call: ModelCall = {
      pass: "fix-check",
      attempt: 1,
      startedAt,
      durationMs: Math.max(0, Date.parse(endedAt) - Date.parse(startedAt)),
      outcome:
        checked === null
          ? "failed"
          : checked.problems.length > 0 || leftOutOf(plan).length > 0
            ? "problems"
            : "ok",
      problems: [...leftOutOf(plan), ...(checked?.problems ?? [])],
      ...notesOf(plan.kind === "own" ? [OWN_INPUT] : [], checked?.notes ?? []),
      error: error === null ? null : { kind: error.kind, message: error.message },
      reads: [],
      ...(session === undefined ? {} : { session }),
    };
    const kept = await transcriptKeeper(deps, analysis.id, option)(
      call,
      transcript.caught(),
      place,
    );
    return {
      ...started,
      state: checked === null ? "failed" : "done",
      verdict: checked?.verdict ?? null,
      reason: checked?.reason ?? null,
      lines: checked?.lines ?? [],
      error: error?.message ?? null,
      endedAt,
      call: kept,
      usage: called.ok
        ? { pass: "fix-check", ...called.value.usage, startedAt, durationMs: kept.durationMs }
        : null,
    };
  };

  /**
   * Starts the threads' checks apart from the request. The first call on the shared input writes it
   * to the cache; the others on it start once it's answering, so they read it. A thread with an
   * input of its own shares no cache and starts at once; one with none fails without a call.
   */
  const start = (round: Round, threads: readonly { started: Started; check: FixCheck }[]) => {
    const { id } = round.analysis;
    const head = round.delta.lastReview.headSha;
    const inFlight = runningOn(id);
    const { promise: cached, resolve: answering } = Promise.withResolvers<void>();
    const finish = (check: FixCheck) => {
      inFlight.delete(`${head} ${check.threadId}`);
      deps.fixCheckEvents.emit(id, { type: "check", check });
      if (inFlight.size === 0) {
        running.delete(id);
        deps.fixCheckEvents.emit(id, { type: "idle" });
      }
    };
    const firstShared = threads.findIndex(({ started }) => started.plan.kind === "shared");
    if (firstShared === -1) answering();
    for (const [place, { started, check }] of threads.entries()) {
      inFlight.add(`${head} ${started.thread.id}`);
      void (async () => {
        if (started.plan.kind === "failed") {
          const failed: FixCheck = {
            ...check,
            state: "failed",
            error: started.plan.error,
            endedAt: deps.clock.now(),
          };
          await deps.store.saveFixCheck(id, failed).catch(() => {});
          finish(failed);
          return;
        }
        const shared = started.plan.kind === "shared";
        if (shared && place !== firstShared) await cached;
        const ended = await slots(() =>
          checkOne(round, started, check, place, shared ? answering : () => {}),
        ).catch((error: unknown): FixCheck => {
          deps.logger.error("A fix check crashed", { analysisId: id, error });
          return {
            ...check,
            state: "failed",
            error: "megareviewer hit an internal error while checking",
            endedAt: deps.clock.now(),
          };
        });
        // The first one's end lets the others start, whether or not it said it was answering.
        if (place === firstShared) answering();
        await deps.store.saveFixCheck(id, ended).catch((error: unknown) => {
          deps.logger.error("A fix check couldn't be written", { analysisId: id, error });
        });
        if (ended.state === "failed") {
          deps.logger.warn("Couldn't check a thread", { analysisId: id, error: ended.error });
        } else {
          deps.logger.info("Checked a thread", { analysisId: id, verdict: ended.verdict });
        }
        finish(ended);
      })();
    }
  };

  /** Writes the threads down as checking and starts them; none already stored or running. */
  const begin = async (
    given: Omit<Round, "gone">,
    threads: readonly ReviewThread[],
    /** Every thread of the reviewer's, whose files the input has, so each round's is the same. */
    all: readonly ReviewThread[],
  ): Promise<readonly FixCheck[]> => {
    const { id } = given.analysis;
    const head = given.delta.lastReview.headSha;
    const startedAt = deps.clock.now();
    const pairs = threads.map((thread) => ({
      thread,
      check: {
        threadId: thread.id,
        lastReviewHead: head,
        state: "checking",
        verdict: null,
        reason: null,
        lines: [],
        error: null,
        startedAt,
        endedAt: null,
        call: null,
        usage: null,
      } satisfies FixCheck,
    }));
    for (const { check } of pairs) await deps.store.saveFixCheck(id, check);
    for (const { check } of pairs) runningOn(id).add(`${head} ${check.threadId}`);
    const { input: whole, gone } = await inputOf(given.analysis, given.delta, all);
    const round: Round = { ...given, gone };
    const asked = await Promise.all(
      threads.map(async (thread) =>
        checkedThread(
          thread,
          round.delta,
          round.analysis,
          round.reviewerId,
          await writtenOf(round.analysis, round.delta, thread),
        ),
      ),
    );
    const plans = planFixChecks(whole, asked, round.checker);
    start(
      round,
      pairs.map(({ thread, check }, at) => ({
        started: {
          thread,
          checked:
            asked[at] ?? checkedThread(thread, round.delta, round.analysis, round.reviewerId),
          plan: plans[at] ?? { kind: "failed", error: ownChangesTooLarge(thread.path) },
        },
        check,
      })),
    );
    return pairs.map(({ check }) => check);
  };

  const viewOf = (
    analysis: Analysis,
    delta: SinceLastReview,
    threads: readonly ReviewThread[],
    checks: readonly FixCheck[],
    unchecked: string | null,
  ): FixChecksView => {
    const byThread = new Map(checks.map((check) => [check.threadId, check] as const));
    return {
      lastReviewHead: delta.lastReview.headSha,
      threads: threads.map((thread) => ({
        threadId: thread.id,
        facts: codeFacts(thread, delta, analysis),
        check: byThread.get(thread.id) ?? null,
      })),
      unchecked: threads.every((thread) => byThread.has(thread.id)) ? null : unchecked,
    };
  };

  return {
    /**
     * The reviewer's threads with what the code shows and Claude's checks, starting the checks
     * the analysis and last review don't have yet. Idempotent: checks stored or running are
     * answered as they are, and nothing starts for them; a failed one starts only from `recheck`.
     */
    async checkFixes(id: AnalysisId): Promise<Result<FixChecksView, UseCaseError>> {
      const found = await read(id);
      if (!found.ok) return found;
      if (found.value === null) return ok(NONE);
      const { analysis, delta, threads, reviewerId } = found.value;
      const head = delta.lastReview.headSha;
      const key = `${id} ${head}`;
      // Another request is writing this round down: answer what's stored.
      if (starting.has(key)) {
        const stored = await deps.store.getFixChecks(id, head);
        return ok(viewOf(analysis, delta, threads, stored, null));
      }
      starting.add(key);
      try {
        const stored = await deps.store.getFixChecks(id, head);
        const known = new Set(stored.map((check) => check.threadId));
        const fresh = threads.filter((thread) => !known.has(thread.id));
        if (fresh.length === 0) return ok(viewOf(analysis, delta, threads, stored, null));
        const checker = await checkerFor();
        if (!checker.ok) return ok(viewOf(analysis, delta, threads, stored, checker.error));
        const begun = await begin(
          { analysis, delta, reviewerId, ...checker.value },
          fresh,
          threads,
        );
        return ok(viewOf(analysis, delta, threads, [...stored, ...begun], null));
      } finally {
        starting.delete(key);
      }
    },

    /** Checks one thread again, alone: one whose check failed or ended. */
    async recheckFix(id: AnalysisId, threadId: ThreadId): Promise<Result<FixCheck, UseCaseError>> {
      const found = await read(id);
      if (!found.ok) return found;
      if (found.value === null)
        return err(appError("not-found", "Nothing changed since your review"));
      const { analysis, delta, threads, reviewerId } = found.value;
      const thread = threads.find((one) => one.id === threadId);
      if (thread === undefined) return err(appError("not-found", `No thread ${threadId} to check`));
      const key = `${delta.lastReview.headSha} ${threadId}`;
      if (running.get(id)?.has(key) === true || starting.has(`${id} ${key}`)) {
        return err(appError("conflict", "The thread is still being checked"));
      }
      starting.add(`${id} ${key}`);
      try {
        const checker = await checkerFor();
        if (!checker.ok) return err(appError("model-unavailable", checker.error));
        const [check] = await begin(
          { analysis, delta, reviewerId, ...checker.value },
          [thread],
          threads,
        );
        return check === undefined ? err(appError("internal", "No check started")) : ok(check);
      } finally {
        starting.delete(`${id} ${key}`);
      }
    },

    /** The checks stored against the analysis's current last review, for its events stream. */
    async storedFixChecks(id: AnalysisId): Promise<Result<FixCheck[], UseCaseError>> {
      const view = await since.sinceLastReview(id);
      if (!view.ok) return view;
      const { delta } = view.value;
      return ok(delta === null ? [] : await deps.store.getFixChecks(id, delta.lastReview.headSha));
    },

    /** Whether any of the analysis's checks is running, for its events stream. */
    checkingFixes: (id: AnalysisId): boolean => (running.get(id)?.size ?? 0) > 0,

    /** Every fix check of the analysis, for Run details: any last review's. */
    listFixChecks: (id: AnalysisId): Promise<FixCheck[]> => deps.store.getFixChecks(id),

    /** Fails the checks an earlier exit left running. Call once at startup. */
    failInterruptedFixChecks: (): Promise<number> =>
      deps.store.failCheckingFixChecks(deps.clock.now(), INTERRUPTED_CHECK),
  };
};
