import { useCallback, useEffect, useRef, useState } from "react";
import {
  type AnalysisId,
  type CommentKey,
  commentKeyOf,
  composeBody,
  DisplacedDraft,
  HunkComment,
} from "../../../../src/domain/review/index.ts";
import { type ApiError, useApi } from "../../api/index.ts";
import { forget, readStored, useStoredState } from "./storage.ts";

const NO_COMMENTS: readonly HunkComment[] = [];
const NO_DISPLACED: readonly DisplacedDraft[] = [];
const parseHunkComments = (stored: unknown): readonly HunkComment[] | undefined =>
  HunkComment.array().safeParse(stored).data;
const parseDisplaced = (stored: unknown): readonly DisplacedDraft[] | undefined =>
  DisplacedDraft.array().safeParse(stored).data;

const commentsKey = (id: AnalysisId) => `hunk-comments:${id}`;
const displacedKey = (id: AnalysisId) => `displaced-drafts:${id}`;

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * The drafts with those brought from another analysis. A line has one draft, so one that comes to
 * a line with another goes after it; one already there isn't added again.
 */
export const withDrafts = (
  drafts: readonly HunkComment[],
  brought: readonly HunkComment[],
): readonly HunkComment[] => {
  const all = [...drafts];
  for (const draft of brought) {
    const key = commentKeyOf(draft);
    const at = all.findIndex((one) => commentKeyOf(one) === key);
    const there = all[at];
    if (there === undefined) {
      all.push(draft);
      continue;
    }
    const text = composeBody(draft);
    if (composeBody(there).includes(text)) continue;
    all[at] = { ...there, body: there.body.trim() === "" ? text : `${there.body}\n\n${text}` };
  }
  return all;
};

/** What stays a draft after a review: the comments it didn't post, as their lines had changed. */
export const unposted = (
  drafts: readonly HunkComment[],
  posted: Readonly<Record<CommentKey, string>>,
): readonly HunkComment[] =>
  drafts.filter((draft) => composeBody(draft) !== "" && posted[commentKeyOf(draft)] === undefined);

/**
 * The reviewer's drafts on an analysis, in this browser until they're published. A new analysis of
 * the pull request has an ID of its own, so once it's `ready` the drafts left on the others come
 * to it: on the same lines, or displaced when the new commits changed them. They leave the other
 * analysis only once they're stored on this one.
 */
export const useDrafts = (
  analysisId: AnalysisId,
  otherAnalyses: readonly AnalysisId[],
  ready: boolean,
) => {
  const { client } = useApi();
  const [hunkComments, setHunkComments] = useStoredState(
    commentsKey(analysisId),
    NO_COMMENTS,
    parseHunkComments,
  );
  const [displaced, setDisplaced] = useStoredState(
    displacedKey(analysisId),
    NO_DISPLACED,
    parseDisplaced,
  );
  const asked = useRef(new Set<AnalysisId>());
  const [brought, setBrought] = useState<readonly AnalysisId[]>([]);
  const [error, setError] = useState<ApiError | null>(null);

  const bring = useCallback(
    async (from: AnalysisId) => {
      const drafts = parseHunkComments(readStored(commentsKey(from))) ?? NO_COMMENTS;
      const already = parseDisplaced(readStored(displacedKey(from))) ?? NO_DISPLACED;
      if (drafts.length === 0 && already.length === 0) return;
      const carried = await client.carryDrafts(analysisId, { from, hunkComments: drafts });
      if (!carried.ok) {
        asked.current.delete(from);
        setError(carried.error);
        return;
      }
      setHunkComments((previous) => withDrafts(previous, carried.value.hunkComments));
      setDisplaced((previous) => [
        ...previous,
        ...[...already, ...carried.value.displaced].filter(
          (draft) => !previous.some((one) => same(one, draft)),
        ),
      ]);
      setBrought((previous) => [...previous, from]);
    },
    [analysisId, client, setHunkComments, setDisplaced],
  );
  const bringAll = useCallback(() => {
    setError(null);
    for (const from of otherAnalyses) {
      if (asked.current.has(from)) continue;
      asked.current.add(from);
      void bring(from);
    }
  }, [otherAnalyses, bring]);
  useEffect(() => {
    if (ready && otherAnalyses.some((from) => !asked.current.has(from))) bringAll();
  }, [ready, otherAnalyses, bringAll]);

  useEffect(() => {
    if (brought.length === 0) return;
    // Storage can refuse a write, and then the only copy that outlives the page is the other one.
    if (
      !same(readStored(commentsKey(analysisId)), hunkComments) ||
      !same(readStored(displacedKey(analysisId)), displaced)
    ) {
      return;
    }
    for (const from of brought) {
      forget(commentsKey(from));
      forget(displacedKey(from));
    }
    setBrought([]);
  }, [analysisId, brought, hunkComments, displaced]);

  return {
    hunkComments,
    setHunkComments,
    displaced,
    discardDisplaced: (draft: DisplacedDraft) =>
      setDisplaced((previous) => previous.filter((one) => !same(one, draft))),
    /** Why drafts are still on another analysis, with another try. */
    failure: error === null ? null : { error, retry: bringAll },
  };
};
