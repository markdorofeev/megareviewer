import { type FileChange, parseUnifiedDiff } from "../../domain/diff/index.ts";
import {
  type Analysis,
  type AnalysisId,
  type LastReview,
  lastReviewOf,
  type SinceLastReview,
  sinceLastReview,
} from "../../domain/review/index.ts";
import { err, ok, type Result } from "../../domain/shared/index.ts";
import type { AppDeps } from "./deps.ts";
import { appError, type UseCaseError } from "./errors.ts";
import { lookUpCheckout } from "./unchanged-callers.ts";

/** What the page reads: the delta, or none, which the page shows as nothing. */
export interface SinceLastReviewView {
  readonly delta: SinceLastReview | null;
}

/** Deltas kept per analysis and last review; past this many, the oldest is forgotten. */
const KEPT_DELTAS = 50;

/** Why there's no delta, for the log: never a failed page. */
type NoDelta = { readonly reason: string };

const parsed = (diff: string, from: string): Result<readonly FileChange[], NoDelta> => {
  const files = parseUnifiedDiff(diff);
  return files.ok
    ? ok(files.value)
    : err({ reason: `Couldn't parse the diff from ${from}: line ${files.error.line}` });
};

/** What the PR changed since the reviewer's last review, here or on the host. */
export const createSinceLastReviewUseCases = (deps: AppDeps) => {
  const kept = new Map<string, SinceLastReview | null>();

  /** The reviews published from this machine on the PR, each at its analysis's head. */
  const publishedHere = async (analysis: Analysis): Promise<readonly LastReview[]> => {
    const reviews: LastReview[] = [];
    for (const id of await deps.store.listAnalysisIds(analysis.key.ref)) {
      const publications = await deps.store.getPublications(id);
      if (publications.length === 0) continue;
      const published = await deps.store.getAnalysis(id);
      if (published === null) continue;
      for (const { receipt } of publications) {
        reviews.push({
          headSha: published.key.headSha,
          at: receipt.publishedAt,
          source: "megareviewer",
        });
      }
    }
    return reviews;
  };

  /**
   * The PR's diff when the reviewer last reviewed it: kept on an analysis of that head, at any
   * pipeline version, else from the host, else from a repository on this machine that has it.
   */
  const diffAt = async (
    analysis: Analysis,
    baseSha: string,
    headSha: string,
  ): Promise<Result<readonly FileChange[], NoDelta>> => {
    const { ref } = analysis.key;
    for (const id of await deps.store.listAnalysisIds(ref)) {
      const stored = await deps.store.getAnalysis(id);
      if (stored?.key.headSha === headSha && stored.stages.collect === "done") {
        return ok(stored.files);
      }
    }
    const range = { base: baseSha, head: headSha };
    const history = deps.pullRequestHistory[ref.repo.host];
    const fromHost = history === undefined ? null : await history.diffAt(ref, range);
    if (fromHost?.ok) return parsed(fromHost.value, "the host");
    if (fromHost !== null && fromHost.error.kind !== "not-found") {
      return err({ reason: `The host didn't give the diff: ${fromHost.error.message}` });
    }
    const lookup = await lookUpCheckout(deps, ref.repo, headSha);
    if (lookup.at === null || lookup.dir === null) {
      return err({ reason: "Neither the host nor a repository on this machine has the commit" });
    }
    const fromCheckout = await deps.checkoutDiffs.diffAt(lookup.dir, range);
    return fromCheckout.ok
      ? parsed(fromCheckout.value, lookup.dir)
      : err({ reason: `Couldn't read the diff in ${lookup.dir}: ${fromCheckout.error.message}` });
  };

  return {
    /**
     * The delta between what the reviewer last reviewed and the analysis, or none. A failure to
     * read it is none too, and the log says why: the page is whole without it.
     */
    async sinceLastReview(id: AnalysisId): Promise<Result<SinceLastReviewView, UseCaseError>> {
      const analysis = await deps.store.getAnalysis(id);
      if (analysis === null) return err(appError("not-found", `No analysis ${id}`));
      const { pullRequest, key } = analysis;
      if (pullRequest === null || analysis.stages.collect !== "done") return ok({ delta: null });

      const history = deps.pullRequestHistory[key.ref.repo.host];
      const fromHost = history === undefined ? null : await history.lastReview(key.ref);
      if (fromHost?.ok === false) {
        deps.logger.warn("Couldn't read the last review from the host", {
          analysisId: id,
          error: fromHost.error.message,
        });
      }
      const lastReview = lastReviewOf(
        await publishedHere(analysis),
        fromHost?.ok ? fromHost.value : null,
      );
      if (lastReview === null || lastReview.headSha === key.headSha) return ok({ delta: null });

      const keptAs = `${id} ${lastReview.headSha} ${lastReview.at}`;
      const known = kept.get(keptAs);
      if (known !== undefined) return ok({ delta: known });

      const then = await diffAt(analysis, pullRequest.baseSha, lastReview.headSha);
      if (!then.ok) {
        deps.logger.warn("No Since your review: the diff at the last review can't be read", {
          analysisId: id,
          lastReviewHead: lastReview.headSha,
          reason: then.error.reason,
        });
        return ok({ delta: null });
      }
      const delta = sinceLastReview(lastReview, then.value, analysis.files);
      kept.set(keptAs, delta);
      if (kept.size > KEPT_DELTAS) {
        const [oldest] = kept.keys();
        if (oldest !== undefined) kept.delete(oldest);
      }
      return ok({ delta });
    },
  };
};
