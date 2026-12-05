import { z } from "zod";
import { HunkId } from "../diff/index.ts";
import { RepoRef, Sha, Timestamp } from "../review/index.ts";

/** Lines of the base commit's file, the old side of a hunk, both ends included. */
export const OldLineRange = z
  .object({ first: z.number().int().positive(), last: z.number().int().positive() })
  .readonly();
export type OldLineRange = z.infer<typeof OldLineRange>;

export const TicketKey = z
  .string()
  .regex(/^[A-Z][A-Z0-9]+-\d+$/)
  .brand<"TicketKey">();
export type TicketKey = z.infer<typeof TicketKey>;

/** A change the base branch took before the PR, by the commit it took it in. */
export const PastChange = z
  .object({
    repository: RepoRef,
    /** With the repository, its identity: a merge, a squash or a fast-forwarded commit. */
    commit: Sha,
    /** When the base branch took it. */
    mergedAt: Timestamp,
    pullRequest: z.number().int().positive().nullable(),
    /** The merged branch's first subject, or the commit's own. */
    subject: z.string(),
    /** In the order the subjects name them. */
    ticketKeys: z.array(TicketKey).readonly(),
  })
  .readonly();
export type PastChange = z.infer<typeof PastChange>;

/** What Jira said of a ticket: its summary and type, or why it couldn't give them. */
export const TicketSummary = z.discriminatedUnion("found", [
  z
    .object({
      found: z.literal(true),
      key: TicketKey,
      summary: z.string(),
      type: z.string(),
      fetchedAt: Timestamp,
    })
    .readonly(),
  z
    .object({
      found: z.literal(false),
      key: TicketKey,
      refusal: z.string(),
      fetchedAt: Timestamp,
    })
    .readonly(),
]);
export type TicketSummary = z.infer<typeof TicketSummary>;

/** The past change that last wrote a range of a hunk's old lines. */
export const LineOrigin = z.object({ hunkId: HunkId, range: OldLineRange, commit: Sha }).readonly();
export type LineOrigin = z.infer<typeof LineOrigin>;

/** One of a hunk's recent past changes, newest first by position. */
export const HunkChange = z
  .object({ hunkId: HunkId, position: z.number().int().nonnegative(), commit: Sha })
  .readonly();
export type HunkChange = z.infer<typeof HunkChange>;

/** Why an analysis has no line history. */
export const LineHistoryGap = z.enum([
  "no-clone",
  "no-base-commit",
  "shallow-clone",
  "git-missing",
  "git-failed",
]);
export type LineHistoryGap = z.infer<typeof LineHistoryGap>;

/** How reading an analysis's history went. cut: git's time ran out, and what it read is kept. */
export const LineHistoryRead = z.discriminatedUnion("state", [
  z
    .object({
      state: z.literal("none"),
      gap: LineHistoryGap,
      /** The clone that couldn't be read, when one was found. */
      folder: z.string().nullable().default(null),
    })
    .readonly(),
  z
    .object({
      state: z.enum(["read", "cut"]),
      checkout: z.object({ folder: z.string(), baseCommit: Sha }).readonly(),
      gitMs: z.number().nonnegative(),
      gitProcesses: z.number().int().nonnegative(),
      jiraMs: z.number().nonnegative(),
      jiraRequests: z.number().int().nonnegative(),
    })
    .readonly(),
]);
export type LineHistoryRead = z.infer<typeof LineHistoryRead>;

/** The rows of one analysis's history, put together by the store. */
export interface LineHistory {
  readonly read: LineHistoryRead;
  readonly origins: readonly LineOrigin[];
  readonly changes: readonly HunkChange[];
  readonly pastChanges: ReadonlyMap<Sha, PastChange>;
  readonly tickets: ReadonlyMap<TicketKey, TicketSummary>;
}
