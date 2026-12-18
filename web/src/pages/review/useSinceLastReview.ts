import { useCallback, useEffect, useRef, useState } from "react";
import { PartId } from "../../../../src/domain/diff/index.ts";
import type { AnalysisId, SinceLastReview } from "../../../../src/domain/review/index.ts";
import { useApi } from "../../api/index.ts";
import { navigate, useSearch } from "../../app/router.ts";
import { type ReviewView, viewOfSearch, viewUrl } from "./since.ts";

export interface SinceRead {
  /** undefined until the first read answers; null when there's nothing to show, or it failed. */
  readonly delta: SinceLastReview | null | undefined;
  readonly reload: () => void;
}

/**
 * What the PR changed since the reviewer's last review, read once the analysis's diff is in, and
 * again when asked: a review published here moves the last review. A failed read is none: the
 * page is whole without it.
 */
export const useSinceLastReview = (analysisId: AnalysisId, ready: boolean): SinceRead => {
  const { client } = useApi();
  const [delta, setDelta] = useState<SinceLastReview | null | undefined>(undefined);
  const latest = useRef(0);
  const reload = useCallback(() => {
    latest.current += 1;
    const request = latest.current;
    void client.getSinceLastReview(analysisId).then((result) => {
      if (request === latest.current) setDelta(result.ok ? result.value.delta : null);
    });
  }, [client, analysisId]);
  useEffect(() => {
    if (ready) reload();
  }, [ready, reload]);
  return { delta, reload };
};

/** The Code layout's view, in its address as the layout is, so a reload and Back keep it. */
export const useReviewView = () => {
  const search = useSearch();
  const view = viewOfSearch(search);
  const setView = useCallback((next: ReviewView) => {
    if (next !== viewOfSearch(window.location.search)) navigate(viewUrl(window.location, next));
  }, []);
  return [view, setView] as const;
};

/** How far down the window, as a share of its height, a part has to reach to be the one read. */
const PROBE = 0.25;

/**
 * The part being read: the last whose top has passed a line a quarter down the window, or the
 * first on the page before any has. Null on a page with none laid out.
 */
export const partInView = (): PartId | null => {
  const parts = [...document.querySelectorAll<HTMLElement>("[aria-label=Changes] [data-hunk-id]")];
  const line = window.innerHeight * PROBE;
  const read =
    parts.findLast((part) => part.getBoundingClientRect().top <= line) ?? parts[0] ?? null;
  const id = PartId.safeParse(read?.dataset.hunkId);
  return id.success ? id.data : null;
};
