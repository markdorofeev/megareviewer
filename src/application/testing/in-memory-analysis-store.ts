import {
  type Analysis,
  type AnalysisId,
  type AnalysisKey,
  type Clarification,
  type ClarificationId,
  type CommentKey,
  type FixCheck,
  type ModelOptionId,
  type PointId,
  type PointReview,
  type PullRequestRef,
  type ReviewActivity,
  type Sha,
  sameRepo,
  type Timestamp,
} from "../../domain/review/index.ts";
import type { AnalysisStore, Clock, StoredPublication, ThreadPostKind } from "../ports/index.ts";
import { FixedClock } from "./fixed-clock.ts";

const sameKey = (a: AnalysisKey, b: AnalysisKey): boolean =>
  a.ref.repo.host === b.ref.repo.host &&
  a.ref.repo.owner === b.ref.repo.owner &&
  a.ref.repo.repo === b.ref.repo.repo &&
  a.ref.number === b.ref.number &&
  a.headSha === b.headSha &&
  a.pipelineVersion === b.pipelineVersion;

/** Copies on every read and write, so a test that mutates stored data fails loudly. */
export class InMemoryAnalysisStore implements AnalysisStore {
  private readonly analyses = new Map<AnalysisId, Analysis>();
  private readonly pointReviews = new Map<AnalysisId, Map<PointId, PointReview>>();
  private readonly clarifications = new Map<AnalysisId, Map<ClarificationId, Clarification>>();
  private readonly fixChecks = new Map<AnalysisId, Map<string, FixCheck>>();
  /** By analysis, then publication number. */
  private readonly postedComments = new Map<
    AnalysisId,
    Map<number, Map<CommentKey, { readonly id: string; readonly at: Timestamp }>>
  >();
  private readonly publications = new Map<AnalysisId, StoredPublication[]>();
  private readonly threadPosts: {
    readonly id: AnalysisId;
    readonly kind: ThreadPostKind;
    readonly at: Timestamp;
  }[] = [];

  private lastModelOption: ModelOptionId | null = null;

  private readonly clock: Clock;

  constructor(clock: Clock = new FixedClock()) {
    this.clock = clock;
  }

  async getAnalysis(id: AnalysisId): Promise<Analysis | null> {
    return structuredClone(this.analyses.get(id) ?? null);
  }

  async findByKey(key: AnalysisKey): Promise<Analysis | null> {
    const found = [...this.analyses.values()].find((analysis) => sameKey(analysis.key, key));
    return structuredClone(found ?? null);
  }

  async saveAnalysis(analysis: Analysis): Promise<void> {
    this.analyses.set(analysis.id, structuredClone(analysis));
  }

  async listRecent(limit: number): Promise<Analysis[]> {
    return [...this.analyses.values()]
      .sort((a, b) => (a.updatedAt > b.updatedAt ? -1 : a.updatedAt < b.updatedAt ? 1 : 0))
      .slice(0, limit)
      .map((analysis) => structuredClone(analysis));
  }

  async listAnalyzedPullRequests(limit: number): Promise<PullRequestRef[]> {
    const refs = new Map<string, PullRequestRef>();
    for (const analysis of await this.listRecent(this.analyses.size)) {
      const { ref } = analysis.key;
      const key = `${ref.repo.host}/${ref.repo.owner}/${ref.repo.repo}#${ref.number}`;
      if (!refs.has(key)) refs.set(key, ref);
    }
    return [...refs.values()].slice(0, limit);
  }

  async listAnalysisIds(ref: PullRequestRef): Promise<AnalysisId[]> {
    const { repo, number } = ref;
    return (await this.listRecent(this.analyses.size))
      .filter(({ key }) => key.ref.number === number && sameRepo(key.ref.repo, repo))
      .map((analysis) => analysis.id);
  }

  async getPointReviews(id: AnalysisId): Promise<PointReview[]> {
    return [...(this.pointReviews.get(id)?.values() ?? [])].map((review) =>
      structuredClone(review),
    );
  }

  async savePointReview(id: AnalysisId, review: PointReview): Promise<void> {
    const reviews = this.pointReviews.get(id) ?? new Map<PointId, PointReview>();
    reviews.set(review.pointId, structuredClone(review));
    this.pointReviews.set(id, reviews);
  }

  async clearPointReviews(id: AnalysisId): Promise<void> {
    this.pointReviews.delete(id);
  }

  async getClarifications(id: AnalysisId): Promise<Clarification[]> {
    return [...(this.clarifications.get(id)?.values() ?? [])]
      .sort((a, b) => (a.pointId < b.pointId ? -1 : a.pointId > b.pointId ? 1 : a.order - b.order))
      .map((clarification) => structuredClone(clarification));
  }

  async saveClarification(id: AnalysisId, clarification: Clarification): Promise<void> {
    const kept = this.clarifications.get(id) ?? new Map<ClarificationId, Clarification>();
    kept.set(clarification.id, structuredClone(clarification));
    this.clarifications.set(id, kept);
  }

  async clearClarifications(id: AnalysisId): Promise<void> {
    this.clarifications.delete(id);
  }

  async failAnsweringClarifications(at: Timestamp, error: string): Promise<number> {
    let failed = 0;
    for (const kept of this.clarifications.values()) {
      for (const [key, clarification] of kept) {
        if (clarification.state !== "answering") continue;
        kept.set(key, { ...clarification, state: "failed", error, endedAt: at });
        failed += 1;
      }
    }
    return failed;
  }

  async getFixChecks(id: AnalysisId, lastReviewHead?: Sha): Promise<FixCheck[]> {
    const order = (check: FixCheck) => `${check.lastReviewHead} ${check.threadId}`;
    return [...(this.fixChecks.get(id)?.values() ?? [])]
      .filter((check) => lastReviewHead === undefined || check.lastReviewHead === lastReviewHead)
      .sort((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0))
      .map((check) => structuredClone(check));
  }

  async saveFixCheck(id: AnalysisId, check: FixCheck): Promise<void> {
    const kept = this.fixChecks.get(id) ?? new Map<string, FixCheck>();
    kept.set(`${check.lastReviewHead} ${check.threadId}`, structuredClone(check));
    this.fixChecks.set(id, kept);
  }

  async failCheckingFixChecks(at: Timestamp, error: string): Promise<number> {
    let failed = 0;
    for (const kept of this.fixChecks.values()) {
      for (const [key, check] of kept) {
        if (check.state !== "checking") continue;
        kept.set(key, { ...check, state: "failed", error, endedAt: at });
        failed += 1;
      }
    }
    return failed;
  }

  async getPublications(id: AnalysisId): Promise<StoredPublication[]> {
    return structuredClone(this.publications.get(id) ?? []);
  }

  async getPostedComments(
    id: AnalysisId,
    number: number,
  ): Promise<ReadonlyMap<CommentKey, string>> {
    return new Map(
      [...(this.postedComments.get(id)?.get(number) ?? [])].map(
        ([key, posted]) => [key, posted.id] as const,
      ),
    );
  }

  async recordPostedComment(
    id: AnalysisId,
    number: number,
    key: CommentKey,
    hostCommentId: string,
  ): Promise<void> {
    const byNumber = this.postedComments.get(id) ?? new Map();
    const posted = byNumber.get(number) ?? new Map();
    posted.set(key, { id: hostCommentId, at: this.clock.now() });
    byNumber.set(number, posted);
    this.postedComments.set(id, byNumber);
  }

  async recordPublication(id: AnalysisId, publication: StoredPublication): Promise<void> {
    const others = (this.publications.get(id) ?? []).filter(
      (stored) => stored.number !== publication.number,
    );
    this.publications.set(
      id,
      [...others, structuredClone(publication)].sort((a, b) => a.number - b.number),
    );
  }

  async recordThreadPost(id: AnalysisId, kind: ThreadPostKind): Promise<void> {
    this.threadPosts.push({ id, kind, at: this.clock.now() });
  }

  async getReviewActivity(since: Timestamp): Promise<ReviewActivity> {
    const after = (at: Timestamp) => Date.parse(at) >= Date.parse(since);
    const reviews = [...this.publications].flatMap(([id, publications]) => {
      const analysis = this.analyses.get(id);
      return publications.flatMap(({ receipt }) =>
        analysis === undefined || !after(receipt.publishedAt)
          ? []
          : [{ at: receipt.publishedAt, pullRequest: structuredClone(analysis.key.ref) }],
      );
    });
    const comments = [
      ...[...this.postedComments.values()].flatMap((byNumber) =>
        [...byNumber.values()].flatMap((posted) =>
          [...posted].flatMap(([key, { at }]) => (key === "summary" ? [] : [at])),
        ),
      ),
      ...this.threadPosts.map((post) => post.at),
    ].filter(after);
    return { reviews, comments };
  }

  async getLastModelOption(): Promise<ModelOptionId | null> {
    return this.lastModelOption;
  }

  async recordModelOption(id: ModelOptionId): Promise<void> {
    this.lastModelOption = id;
  }
}
