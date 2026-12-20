import type { DiffLine, Hunk } from "../../domain/diff/index.ts";
import type { FixAnswer, ModelSession, ModelUsage } from "../../domain/review/index.ts";
import type { Result } from "../../domain/shared/index.ts";
import type { CallOptions, PassError } from "./analysis-model.ts";

/**
 * A hunk the commits since the last review changed, added or took back, as the check reads it. A
 * *gone* hunk is the last review's, none of whose lines is in the PR now: a fix that puts the base's
 * code back leaves no hunk of the PR's, so the check reads it here.
 */
export interface FixCheckHunk {
  readonly hunk: Hunk;
  readonly class: "changed" | "new" | "gone";
  /**
   * A changed hunk against the lines the reviewer saw; a gone one, what the reviewer saw against
   * the head's lines in its place now; null for a new one.
   */
  readonly interdiff: readonly DiffLine[] | null;
}

export interface FixCheckFile {
  readonly path: string;
  /** Null when it's left out: the input says so, so the model knows it hasn't seen it. */
  readonly content: string | null;
  /**
   * Why it's left out; null when it's in. A file is in whole or not at all. "deleted": the commits
   * since the review deleted it, so there's nothing at the head to give.
   */
  readonly leftOut: "unreadable" | "too-large" | "deleted" | null;
}

/**
 * What a thread's check reads beside the thread, first in its call: the PR's words, what changed
 * since the last review, and the files the threads are on. Every thread of a round shares it, so
 * the later calls read it from the cache, unless it's too large for the model: then a thread gets
 * one of its own, its file and the changes that fit.
 */
export interface FixCheckInput {
  readonly pullRequest: { readonly title: string; readonly description: string };
  readonly hunks: readonly FixCheckHunk[];
  /** The files the threads are on, at the head, each whole or left out and why. */
  readonly files: readonly FixCheckFile[];
  /**
   * The files whose changes since the review are left out whole as too large for the model, in a
   * thread's own input: the input names them, so the model knows a fix there is unseen. None when
   * absent.
   */
  readonly leftOutChanges?: readonly string[];
}

/** One comment of a thread: its words are data, the reviewer's as much as the author's. */
export interface CheckedComment {
  readonly author: string;
  /** Whether the reviewer wrote it, rather than the author or someone else. */
  readonly reviewer: boolean;
  readonly body: string;
}

/** The thread one call checks. */
export interface CheckedThread {
  readonly path: string;
  readonly side: "new" | "old";
  /** Its lines at the head; null when the diff no longer places it. */
  readonly lines: { readonly start: number; readonly end: number } | null;
  /**
   * Its lines as the last review had them, or, for a thread the diff no longer places, as its
   * first comment was written, from the host's original line and commit; null when they can't be
   * told.
   */
  readonly linesThen: readonly string[] | null;
  /** The lines then are as the comment was written, on a commit older than the last review. */
  readonly linesThenWritten?: boolean;
  readonly comments: readonly CheckedComment[];
}

export interface FixCheckOptions extends CallOptions {
  /**
   * Called once the model has read the input and begun its answer, which is when the input is in
   * the prompt cache, so the other threads' calls can start and read it. A transport without a
   * cache calls it at once; one that can't tell doesn't call it.
   */
  readonly onAnswering?: () => void;
}

export interface FixCheckOutput {
  /** As the model wrote it, parsed: the server checks its lines next. */
  readonly answer: FixAnswer;
  /** As a pass's usage, without its name: the use case names it. */
  readonly usage: Omit<ModelUsage, "pass">;
  readonly session?: ModelSession;
}

/**
 * Says whether the commits since the reviewer's last review addressed one of their threads. One
 * call a thread, each with the same input first, so they share the prompt cache where the
 * transport has one.
 */
export interface FixChecker {
  /**
   * Whether the input and the thread fit the model's window, as the transport counts the prompt
   * it would send: the same estimate its analysis makes of a pass's, less room for the answer.
   * With `atMost`, they must also come to no more than that many tokens.
   */
  fits(input: FixCheckInput, thread: CheckedThread, atMost?: number): boolean;
  check(
    input: FixCheckInput,
    thread: CheckedThread,
    options?: FixCheckOptions,
  ): Promise<Result<FixCheckOutput, PassError>>;
}
