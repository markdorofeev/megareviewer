import type { Logger, PullRequestHistory } from "../../application/ports/index.ts";
import type { HostError, LastReview, PullRequestRef, RepoRef } from "../../domain/review/index.ts";
import { err, ok, type Result } from "../../domain/shared/index.ts";
import { repoUrl, withQuery } from "./bitbucket-host.ts";
import { createBitbucketClient } from "./client.ts";
import {
  BitbucketActivity,
  BitbucketCommitHash,
  BitbucketDatedCommit,
  BitbucketParticipation,
} from "./schemas.ts";
import { createUserLookup } from "./user.ts";

export interface BitbucketPullRequestHistoryOptions {
  readonly username: string;
  readonly password: string;
  /** The workspace whose repository permissions name the user, if configured. */
  readonly workspace: string | null;
  readonly logger: Logger;
  readonly fetch?: typeof fetch;
  readonly requestTimeoutMs?: number;
}

interface Push {
  readonly at: string;
  readonly hash: string;
  readonly repository?: string;
}

/** When the PR's source was each commit, and when the user acted on it. */
export interface Timeline {
  /**
   * The source commit at a push, or at another change to the PR, which keeps it, with the
   * repository it's in when the activity names it: a fork's commit may be only there.
   */
  readonly pushes: readonly Push[];
  readonly acts: readonly string[];
}

const pullRequestUrl = (ref: PullRequestRef): string =>
  `${repoUrl(ref.repo)}/pullrequests/${ref.number}`;

/** The user's approvals, requests for changes and comments, and the PR's source at each update. */
export const timelineOf = (activity: readonly BitbucketActivity[], uuid: string): Timeline => ({
  pushes: activity.flatMap(({ update }) => {
    const hash = update?.source.commit?.hash;
    if (update === undefined || hash === undefined) return [];
    const repository = update.source.repository?.full_name;
    return [{ at: update.date, hash, ...(repository === undefined ? {} : { repository }) }];
  }),
  acts: activity.flatMap(({ approval, changes_requested: changes, comment }) => [
    ...[approval, changes].flatMap((act) => (act?.user?.uuid === uuid ? [act.date] : [])),
    ...(comment?.user?.uuid === uuid ? [comment.created_on] : []),
  ]),
});

/**
 * Bitbucket keeps no commit on an approval or a comment, so the last review's head is the
 * source the PR had at the user's newest act: its newest push at or before it.
 */
export const lastReviewIn = ({
  pushes,
  acts,
}: Timeline): (Push & { readonly at: string }) | null => {
  const newest = Math.max(...acts.map((at) => Date.parse(at)));
  const at = acts.find((one) => Date.parse(one) === newest);
  if (at === undefined) return null;
  const before = pushes.filter((push) => Date.parse(push.at) <= newest);
  const latest = Math.max(...before.map((push) => Date.parse(push.at)));
  const push = before.find((one) => Date.parse(one.at) === latest);
  return push === undefined ? null : { ...push, at };
};

/** The user's reviews of a PR, read from its activity, and the PR's diff at a head it had. */
export const createBitbucketPullRequestHistory = (
  options: BitbucketPullRequestHistoryOptions,
): PullRequestHistory => {
  const { logger } = options;
  const client = createBitbucketClient({
    username: options.username,
    password: options.password,
    logger,
    fetch: options.fetch ?? globalThis.fetch,
    requestTimeoutMs: options.requestTimeoutMs,
  });
  const currentUser = createUserLookup(client, options.workspace);

  /**
   * Without the activity, the commits' dates stand for the pushes, the earliest a commit can have
   * reached the PR, and the user's last participation for their newest act.
   */
  const timelineWithoutActivity = async (
    ref: PullRequestRef,
    uuid: string,
  ): Promise<Result<Timeline, HostError>> => {
    const [pullRequest, commits] = await Promise.all([
      client.json("the pull request's participants", BitbucketParticipation, pullRequestUrl(ref)),
      client.pages(
        "the commits",
        BitbucketDatedCommit,
        withQuery(`${pullRequestUrl(ref)}/commits`, { pagelen: "100" }),
      ),
    ]);
    if (!pullRequest.ok) return pullRequest;
    if (!commits.ok) return commits;
    return ok({
      pushes: commits.value.map(({ hash, date }) => ({ at: date, hash })),
      acts: pullRequest.value.participants.flatMap(({ user, participated_on: at }) =>
        user?.uuid === uuid && at !== null && at !== undefined ? [at] : [],
      ),
    });
  };

  /** Activity names commits by 12 characters: the PR's repository, else the fork, has it whole. */
  const fullHash = async (repo: RepoRef, { hash, repository }: Push) => {
    if (hash.length === 40) return ok({ hash });
    const found = await client.json(
      "the reviewed commit",
      BitbucketCommitHash,
      `${repoUrl(repo)}/commit/${hash}`,
    );
    if (found.ok || found.error.kind !== "not-found" || repository === undefined) return found;
    const [workspace = "", slug = ""] = repository.split("/");
    return client.json(
      "the reviewed commit",
      BitbucketCommitHash,
      `${repoUrl({ ...repo, owner: workspace, repo: slug })}/commit/${hash}`,
    );
  };

  return {
    host: "bitbucket",

    async lastReview(ref) {
      const user = await currentUser(ref.repo);
      if (!user.ok) return user;
      const activity = await client.pages(
        "the pull request's activity",
        BitbucketActivity,
        withQuery(`${pullRequestUrl(ref)}/activity`, { pagelen: "50" }),
      );
      if (!activity.ok && activity.error.kind === "not-found") return activity;
      if (!activity.ok) {
        logger.warn("Couldn't read the pull request's activity; reading its commits' dates", {
          error: activity.error.message,
        });
      }
      const timeline = activity.ok
        ? ok(timelineOf(activity.value, user.value.id))
        : await timelineWithoutActivity(ref, user.value.id);
      if (!timeline.ok) return timeline;
      const found = lastReviewIn(timeline.value);
      if (found === null) return ok(null);
      const head = await fullHash(ref.repo, found);
      if (!head.ok) return err(head.error);
      const review: LastReview = { headSha: head.value.hash, at: found.at, source: "host" };
      return ok(review);
    },

    // The same diff the PR's own is read as: the head against the base, from their merge base.
    diffAt: (ref, { base, head }) =>
      client.text(
        withQuery(`${repoUrl(ref.repo)}/diff/${head}..${base}`, { topic: "true" }),
        "text/plain",
      ),
  };
};
