import type { HunkId } from "../diff/index.ts";
import type { Sha } from "../review/index.ts";
import type {
  HunkChange,
  LineHistory,
  LineOrigin,
  PastChange,
  TicketKey,
  TicketSummary,
} from "./types.ts";

/** Jira's own limit for a summary, which a subject in its place keeps too. */
export const MAX_SUMMARY = 255;

/** The changes to a range given at most. Old churn says little about today. */
export const MAX_HUNK_CHANGES = 20;

/** The ticket keys a past change keeps; the rest are counted. */
export const MAX_TICKETS_PER_CHANGE = 3;

/** Ticket types that mean a fix, ignoring case. Jira has no flag for it. */
const FIX_TYPES: ReadonlySet<string> = new Set(["bug", "defect", "incident", "hotfix"]);

export const isFix = (ticket: TicketSummary | undefined): boolean =>
  ticket?.found === true && FIX_TYPES.has(ticket.type.trim().toLowerCase());

/** A summary on one line, at most `MAX_SUMMARY` characters, a cut one ending in "…". */
export const oneLineSummary = (text: string): string => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length <= MAX_SUMMARY ? line : `${line.slice(0, MAX_SUMMARY - 1).trimEnd()}…`;
};

/** The found tickets of a past change, in the order its subjects name them. */
export const foundTickets = (
  change: PastChange,
  tickets: ReadonlyMap<TicketKey, TicketSummary>,
): Extract<TicketSummary, { found: true }>[] =>
  change.ticketKeys.flatMap((key) => {
    const ticket = tickets.get(key);
    return ticket?.found === true ? [ticket] : [];
  });

/** What a past change was for: its first found ticket's summary, else its subject. */
export const summaryOf = (
  change: PastChange,
  tickets: ReadonlyMap<TicketKey, TicketSummary>,
): string => oneLineSummary(foundTickets(change, tickets)[0]?.summary ?? change.subject);

/** Whether a past change is a fix: one of its tickets is. */
export const isFixChange = (
  change: PastChange | undefined,
  tickets: ReadonlyMap<TicketKey, TicketSummary>,
): boolean => change !== undefined && change.ticketKeys.some((key) => isFix(tickets.get(key)));

const changesOf = (hunkId: HunkId, changes: readonly HunkChange[]): HunkChange[] =>
  changes.filter((change) => change.hunkId === hunkId).sort((a, b) => a.position - b.position);

/** The commits of a hunk's recent changes that were fixes, newest first. */
export const fixesOf = (hunkId: HunkId, history: LineHistory): Sha[] =>
  changesOf(hunkId, history.changes).flatMap(({ commit }) =>
    isFixChange(history.pastChanges.get(commit), history.tickets) ? [commit] : [],
  );

/** Adjacent lines of one commit in one hunk as one range, in order of hunk and line. */
export const mergeRanges = (origins: readonly LineOrigin[]): LineOrigin[] => {
  const sorted = [...origins].sort(
    (a, b) =>
      (a.hunkId < b.hunkId ? -1 : a.hunkId > b.hunkId ? 1 : 0) || a.range.first - b.range.first,
  );
  const merged: LineOrigin[] = [];
  for (const origin of sorted) {
    const last = merged.at(-1);
    if (
      last !== undefined &&
      last.hunkId === origin.hunkId &&
      last.commit === origin.commit &&
      origin.range.first <= last.range.last + 1
    ) {
      merged[merged.length - 1] = {
        ...last,
        range: { first: last.range.first, last: Math.max(last.range.last, origin.range.last) },
      };
    } else {
      merged.push(origin);
    }
  }
  return merged;
};

/**
 * The PR number a host writes in a merge's subject: GitHub's "Merge pull request #812", a
 * squash's trailing "(#812)", Bitbucket's "(pull request #812)". Null when there's none.
 */
export const pullRequestFromSubject = (subject: string): number | null => {
  const found =
    /^Merge pull request #(\d+)\b/.exec(subject) ??
    /\(pull request #(\d+)\)/.exec(subject) ??
    /\(#(\d+)\)\s*$/.exec(subject);
  const number = found?.[1] === undefined ? Number.NaN : Number(found[1]);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
};

/** The commits a hunk's history has: in an origin of its lines, or among its changes. */
const commitsOf = (hunkId: string, history: LineHistory): ReadonlySet<string> =>
  new Set([
    ...history.origins.flatMap((origin) => (origin.hunkId === hunkId ? [origin.commit] : [])),
    ...history.changes.flatMap((change) => (change.hunkId === hunkId ? [change.commit] : [])),
  ]);

/** A finding as far as its citations go: its hunk, and the commits or refs it cites. */
export interface Citing {
  /** As the model named it: a hunk the analysis doesn't have has no history. */
  readonly lines: { readonly hunkId: string };
  readonly history: readonly string[];
}

/** The finding's citations its hunk has, in an origin or among its changes, each once. */
export const citationsOn = (finding: Citing, history: LineHistory): Sha[] => {
  const has = commitsOf(finding.lines.hunkId, history);
  return [...new Set(finding.history)].filter((commit): commit is Sha => has.has(commit));
};

/** Ref `h1` for the block's first past change. Refs are positions, worked out where needed. */
export const historyRef = (index: number): string => `h${index + 1}`;

/** "2025-03": the month the base branch took a change. */
export const mergedMonth = (change: PastChange): string => change.mergedAt.slice(0, 7);

/** What the counts of an analysis's history come to, for the log and Run details. */
export interface HistoryCounts {
  readonly hunks: number;
  readonly pastChanges: number;
  readonly tickets: number;
  readonly ticketsFromJira: number;
  readonly fixes: number;
}

export const historyCounts = (history: LineHistory): HistoryCounts => {
  const hunks = new Set([
    ...history.origins.map((origin) => origin.hunkId),
    ...history.changes.map((change) => change.hunkId),
  ]);
  const used = new Set([
    ...history.origins.map((origin) => origin.commit),
    ...history.changes.map((change) => change.commit),
  ]);
  const changes = [...used].flatMap((commit) => {
    const change = history.pastChanges.get(commit);
    return change === undefined ? [] : [change];
  });
  const keys = new Set(changes.flatMap((change) => change.ticketKeys));
  const fromJira = [...keys].filter((key) => history.tickets.get(key)?.found === true).length;
  const fixes = new Set([...hunks].flatMap((hunkId) => fixesOf(hunkId, history)));
  return {
    hunks: hunks.size,
    pastChanges: changes.length,
    tickets: keys.size,
    ticketsFromJira: fromJira,
    fixes: fixes.size,
  };
};
