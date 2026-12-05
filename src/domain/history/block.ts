import { z } from "zod";
import { HunkId } from "../diff/index.ts";
import { Sha } from "../review/index.ts";
import {
  fixesOf,
  foundTickets,
  historyRef,
  mergedMonth,
  mergeRanges,
  oneLineSummary,
  summaryOf,
} from "./history.ts";
import { type LineHistory, OldLineRange, TicketKey } from "./types.ts";

/** The most of the shared text the block may take. */
export const LINE_HISTORY_BUDGET = 16 * 1024;

/** A found ticket of a past change, as the block gives it. */
export const BlockTicket = z
  .object({ key: TicketKey, type: z.string(), summary: z.string() })
  .readonly();
export type BlockTicket = z.infer<typeof BlockTicket>;

/**
 * A past change as the block gives it: its found tickets, or its kept subject as the summary when
 * it has none. Its ref is its place in the block.
 */
export const BlockPastChange = z
  .object({
    commit: Sha,
    /** "2025-03". */
    merged: z.string(),
    pullRequest: z.number().int().positive().nullable(),
    tickets: z.array(BlockTicket).readonly(),
    /** The subject, when no ticket of it was found; null otherwise. */
    summary: z.string().nullable(),
  })
  .readonly();
export type BlockPastChange = z.infer<typeof BlockPastChange>;

/** A hunk's history: who wrote each range of its old lines, how often it changed, which were fixes. */
export const BlockHunk = z
  .object({
    hunkId: HunkId,
    changes: z.number().int().nonnegative(),
    fixes: z.array(Sha).readonly(),
    ranges: z.array(z.object({ range: OldLineRange, commit: Sha }).readonly()).readonly(),
  })
  .readonly();
export type BlockHunk = z.infer<typeof BlockHunk>;

/** What `<line_history>` gives, with what the budget left out. */
export const LineHistoryBlock = z
  .object({
    /** In ref order: h1 first. */
    pastChanges: z.array(BlockPastChange).readonly(),
    hunks: z.array(BlockHunk).readonly(),
    rangesCut: z.number().int().nonnegative(),
    pastChangesCut: z.number().int().nonnegative(),
  })
  .readonly();
export type LineHistoryBlock = z.infer<typeof LineHistoryBlock>;

/**
 * Why a run wasn't given history. not-in: it wasn't read yet when the run started. no-history: the
 * read found none, as from a shallow clone. empty: no hunk removes or rewrites a line. over-budget:
 * even cut, it was over the budget. did-not-fit: the PR fit the model only without it.
 */
export const NotGiven = z.enum(["not-in", "no-history", "empty", "over-budget", "did-not-fit"]);
export type NotGiven = z.infer<typeof NotGiven>;

/** What a run was given of line history, as its input keeps it. */
export const InputLineHistory = z.discriminatedUnion("given", [
  z
    .object({
      given: z.literal(true),
      block: LineHistoryBlock,
      /** The block's size as measured for the budget. */
      bytes: z.number().int().nonnegative(),
    })
    .readonly(),
  z.object({ given: z.literal(false), why: NotGiven }).readonly(),
]);
export type InputLineHistory = z.infer<typeof InputLineHistory>;

/** A changed hunk, in the diff's order: the files by path, then their hunks. */
export interface OrderedHunk {
  readonly id: HunkId;
  readonly path: string;
}

/**
 * The block's lines as the passes read them, with its text and attributes written by `text` and
 * `attribute`: the model adapter's escapes, or none for measuring.
 */
export const lineHistoryLines = (
  block: LineHistoryBlock,
  write: {
    readonly text: (value: string) => string;
    readonly attributes: (values: Readonly<Record<string, string | number | null>>) => string;
  },
): string[] => {
  const refs = new Map(
    block.pastChanges.map((change, index) => [change.commit, historyRef(index)]),
  );
  const ref = (commit: string) => refs.get(commit) ?? "";
  const changes = block.pastChanges.flatMap((change, index) => [
    `<past_change${write.attributes({
      ref: historyRef(index),
      commit: change.commit.slice(0, 12),
      merged: change.merged,
      pr: change.pullRequest,
    })}>`,
    ...change.tickets.map(
      (ticket) =>
        `<ticket${write.attributes({ key: ticket.key, type: ticket.type })}>summary: ${write.text(ticket.summary)}</ticket>`,
    ),
    ...(change.summary === null ? [] : [`summary: ${write.text(change.summary)}`]),
    "</past_change>",
  ]);
  const hunks = block.hunks.flatMap((hunk) => [
    `<hunk_history${write.attributes({
      hunk: hunk.hunkId,
      changes: hunk.changes,
      fixes: hunk.fixes.length === 0 ? null : hunk.fixes.map(ref).join(" "),
    })}>`,
    ...hunk.ranges.map(({ range, commit }) => `${range.first}–${range.last} ${ref(commit)}`),
    "</hunk_history>",
  ]);
  const cuts = [
    ...(block.rangesCut === 0 ? [] : [`and ${block.rangesCut} more ranges`]),
    ...(block.pastChangesCut === 0 ? [] : [`and ${block.pastChangesCut} more past changes`]),
  ];
  return ["<line_history>", ...changes, ...hunks, ...cuts, "</line_history>"];
};

const plainAttributes = (values: Readonly<Record<string, string | number | null>>): string =>
  Object.entries(values)
    .filter((entry): entry is [string, string | number] => entry[1] !== null)
    .map(([name, value]) => ` ${name}="${value}"`)
    .join("");

/** The block's size in UTF-8 bytes, before the adapter's escapes, with its newlines. */
export const blockBytes = (block: LineHistoryBlock): number =>
  new TextEncoder().encode(
    lineHistoryLines(block, { text: (value) => value, attributes: plainAttributes }).join("\n"),
  ).length;

/** Every hunk's history, in the diff's order, with past changes in the order the hunks cite them. */
const wholeBlock = (history: LineHistory, hunks: readonly OrderedHunk[]): LineHistoryBlock => {
  const ranges = mergeRanges(history.origins);
  const blockHunks = hunks.flatMap((hunk): BlockHunk[] => {
    const own = ranges.filter((origin) => origin.hunkId === hunk.id);
    const changes = history.changes.filter((change) => change.hunkId === hunk.id).length;
    if (own.length === 0 && changes === 0) return [];
    return [
      {
        hunkId: hunk.id,
        changes,
        fixes: fixesOf(hunk.id, history),
        ranges: own.map(({ range, commit }) => ({ range, commit })),
      },
    ];
  });
  return {
    pastChanges: pastChangesOf(history, blockHunks),
    hunks: blockHunks,
    rangesCut: 0,
    pastChangesCut: 0,
  };
};

/** The past changes the hunks cite, by a range or as a fix, in the order they first do. */
const pastChangesOf = (history: LineHistory, hunks: readonly BlockHunk[]): BlockPastChange[] => {
  const cited = [
    ...new Set(
      hunks.flatMap((hunk) => [...hunk.ranges.map((range) => range.commit), ...hunk.fixes]),
    ),
  ];
  return cited.flatMap((commit) => {
    const change = history.pastChanges.get(commit);
    if (change === undefined) return [];
    const tickets = foundTickets(change, history.tickets).map((ticket) => ({
      key: ticket.key,
      type: ticket.type,
      summary: oneLineSummary(ticket.summary),
    }));
    return [
      {
        commit,
        merged: mergedMonth(change),
        pullRequest: change.pullRequest,
        tickets,
        summary: tickets.length === 0 ? summaryOf(change, history.tickets) : null,
      },
    ];
  });
};

/**
 * What of the history fits `bytes`: whole if it does. Over it, hunks without fixes lose their
 * ranges first, from the last file in path order; then past changes no range cites go, and the
 * fixes that named them. Null when there's nothing to give, or it's still over.
 */
export const selectForBudget = (
  history: LineHistory,
  hunks: readonly OrderedHunk[],
  bytes: number,
):
  | { readonly block: LineHistoryBlock; readonly bytes: number }
  | { readonly over: true }
  | null => {
  const whole = wholeBlock(history, hunks);
  if (whole.hunks.length === 0) return null;
  const fits = (block: LineHistoryBlock) => {
    const size = blockBytes(block);
    return size <= bytes ? { block, bytes: size } : null;
  };
  const first = fits(whole);
  if (first !== null) return first;

  let kept = [...whole.hunks];
  let rangesCut = 0;
  const rebuilt = (pastChangesCut: number, from = kept): LineHistoryBlock => {
    const pastChanges = pastChangesOf(history, from);
    return { pastChanges, hunks: from, rangesCut, pastChangesCut };
  };
  for (let at = kept.length - 1; at >= 0; at -= 1) {
    const hunk = kept[at];
    if (hunk === undefined || hunk.fixes.length > 0 || hunk.ranges.length === 0) continue;
    rangesCut += hunk.ranges.length;
    kept = kept.filter((_, index) => index !== at);
    const block = fits(rebuilt(0));
    if (block !== null) return block;
  }

  const ranged = new Set(kept.flatMap((hunk) => hunk.ranges.map((range) => range.commit)));
  const withoutFixOnly = kept.map((hunk) => ({
    ...hunk,
    fixes: hunk.fixes.filter((commit) => ranged.has(commit)),
  }));
  const before = rebuilt(0).pastChanges.length;
  const after = pastChangesOf(history, withoutFixOnly).length;
  return fits(rebuilt(before - after, withoutFixOnly)) ?? { over: true };
};
