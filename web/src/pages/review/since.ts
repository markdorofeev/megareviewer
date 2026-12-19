import type { HunkId, PartId } from "../../../../src/domain/diff/index.ts";
import type {
  ReviewThread,
  SinceHunk,
  SinceLastReview,
} from "../../../../src/domain/review/index.ts";
import type { FileGroup, PartIndex } from "./model.ts";
import type { ThreadPlacement } from "./threads.ts";

/** The Code layout's two views: the whole PR, or what changed since the reviewer's last review. */
export type ReviewView = "all" | "since";

/** The view a review's address names: `?view=since` is the Code layout's Since your review. */
export const viewOfSearch = (search: string): ReviewView =>
  new URLSearchParams(search).get("view") === "since" ? "since" : "all";

/** The address of this page in `view` of the Code layout, keeping the rest of its query. */
export const viewUrl = (location: Pick<Location, "pathname" | "search">, view: ReviewView) => {
  const params = new URLSearchParams(location.search);
  params.set("view", view === "since" ? "since" : "code");
  return `${location.pathname}?${params.toString()}`;
};

/** What the switch counts: the hunks changed or new since the last review. */
export const sinceCount = (delta: SinceLastReview): number =>
  delta.hunks.filter((hunk) => hunk.class !== "seen").length;

/** Each hunk's class since the last review, by ID. */
export const sinceClasses = (delta: SinceLastReview): ReadonlyMap<HunkId, SinceHunk> =>
  new Map(delta.hunks.map((hunk) => [hunk.hunkId, hunk]));

/**
 * The hunks Since your review shows: those changed or new since the last review, and the seen
 * ones in `keep`, which hold the reviewer's own threads.
 */
export const sinceHunks = (
  delta: SinceLastReview,
  keep: ReadonlySet<HunkId> = new Set(),
): ReadonlySet<HunkId> =>
  new Set(
    delta.hunks
      .filter((hunk) => hunk.class !== "seen" || keep.has(hunk.hunkId))
      .map((hunk) => hunk.hunkId),
  );

/** The map's files with only the parts of the hunks shown, and without a file left with none. */
export const viewGroups = (
  files: readonly FileGroup[],
  shown: ReadonlySet<HunkId>,
  index: PartIndex,
): FileGroup[] =>
  files.flatMap((group) => {
    const partIds = group.partIds.filter((id) => {
      const hunk = index.parts.get(id)?.hunk;
      return hunk !== undefined && shown.has(hunk.id);
    });
    return partIds.length === 0 ? [] : [{ ...group, partIds }];
  });

/** A file's added and removed lines on the hunks of its group: the view's, not the file's. */
export const groupCounts = (
  group: FileGroup,
  index: PartIndex,
): { readonly additions: number; readonly deletions: number } => {
  const hunks = new Map(
    group.partIds.flatMap((id) => {
      const hunk = index.parts.get(id)?.hunk;
      return hunk === undefined ? [] : [[hunk.id, hunk] as const];
    }),
  );
  let additions = 0;
  let deletions = 0;
  for (const hunk of hunks.values()) {
    for (const line of hunk.lines) {
      if (line.kind === "add") additions += 1;
      if (line.kind === "del") deletions += 1;
    }
  }
  return { additions, deletions };
};

/**
 * Where the other view lands from `current`: on it when it shows it, else on the nearest part after
 * it in reading order that it shows, else the nearest before. Null when it shows none.
 */
export const keepPlace = (
  current: PartId | null,
  reading: readonly PartId[],
  shown: ReadonlySet<PartId>,
): PartId | null => {
  if (current !== null && shown.has(current)) return current;
  const at = current === null ? -1 : reading.indexOf(current);
  if (at === -1) return null;
  const after = reading.slice(at + 1).find((id) => shown.has(id));
  return after ?? reading.slice(0, at).findLast((id) => shown.has(id)) ?? null;
};

/**
 * The threads the reviewer started before their last review, unresolved first, each group in the
 * order the page shows threads: the ones Since your review keeps on their lines, and checks.
 */
export const yourThreads = (
  threads: readonly ReviewThread[],
  currentUserId: string | null,
  lastReviewAt: string,
): readonly ReviewThread[] => {
  if (currentUserId === null) return [];
  const before = Date.parse(lastReviewAt);
  const yours = threads.filter((thread) => {
    const [first] = thread.comments;
    return first?.author.id === currentUserId && Date.parse(first.createdAt) <= before;
  });
  return [
    ...yours.filter((thread) => !thread.resolved),
    ...yours.filter((thread) => thread.resolved),
  ];
};

/** The words a thread starts with, for its row: its first comment's, without Markdown's marks. */
export const firstWords = (thread: ReviewThread, words = 12): string => {
  const text = (thread.comments[0]?.body ?? "")
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*_>#~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const split = text.split(" ");
  return split.length > words ? `${split.slice(0, words).join(" ")}…` : text;
};

/**
 * The hunks that hold the reviewer's threads: the one its line is on, or, for a thread the diff
 * no longer places, its file's first, so its file's card shows it under Earlier comments.
 */
export const threadHunks = (
  threads: readonly ReviewThread[],
  placement: ThreadPlacement,
  files: readonly FileGroup[],
  index: PartIndex,
): ReadonlySet<HunkId> => {
  const ids = new Set(threads.map((thread) => thread.id));
  const hunks = new Set<HunkId>();
  for (const [partId, lines] of placement.onLine) {
    const placed = [...lines.values()].flat().some((thread) => ids.has(thread.id));
    const hunk = index.parts.get(partId)?.hunk;
    if (placed && hunk !== undefined) hunks.add(hunk.id);
  }
  for (const group of files) {
    const earlier = placement.earlier.get(group.file.path) ?? [];
    const [first] = group.partIds;
    const hunk = first === undefined ? undefined : index.parts.get(first)?.hunk;
    if (hunk !== undefined && earlier.some((thread) => ids.has(thread.id))) hunks.add(hunk.id);
  }
  return hunks;
};
