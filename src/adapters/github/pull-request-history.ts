import { z } from "zod";
import type { Logger, PullRequestHistory } from "../../application/ports/index.ts";
import type { HostError, LastReview } from "../../domain/review/index.ts";
import { ok, type Result } from "../../domain/shared/index.ts";
import { createGitHubClient, type GitHubClientOptions } from "./client.ts";
import { GitHubSubmittedReview, GitHubText, GitHubUser } from "./schemas.ts";

const DIFF = "application/vnd.github.diff";

/**
 * The user's newest submitted review: a pending one isn't, nor one GitHub keeps no commit on.
 * GitHub lists them oldest first, and a dismissed review was still submitted on its commit.
 */
export const lastReviewOf = (
  reviews: readonly GitHubSubmittedReview[],
  login: string,
): LastReview | null =>
  reviews.reduce<LastReview | null>((newest, review) => {
    const { submitted_at: at, commit_id: headSha } = review;
    if (review.user?.login !== login || review.state === "PENDING") return newest;
    if (at === null || at === undefined || headSha === null) return newest;
    return newest === null || Date.parse(at) >= Date.parse(newest.at)
      ? { headSha, at, source: "host" }
      : newest;
  }, null);

/** The reviews of the token's user on a PR, and the PR's diff at a head it had. */
export const createGitHubPullRequestHistory = (
  options: GitHubClientOptions & { readonly logger: Logger },
): PullRequestHistory => {
  const { octokit, read } = createGitHubClient(options);

  let login: string | null = null;
  const currentLogin = async (): Promise<Result<string, HostError>> => {
    if (login !== null) return ok(login);
    const user = await read("the current user", GitHubUser, async (request) => {
      return (await octokit.request("GET /user", { request })).data;
    });
    if (!user.ok) return user;
    login = user.value.login;
    return ok(login);
  };

  return {
    host: "github",

    async lastReview(ref) {
      const user = await currentLogin();
      if (!user.ok) return user;
      const reviews = await read("the reviews", z.array(GitHubSubmittedReview), (request) =>
        octokit.paginate(octokit.rest.pulls.listReviews, {
          owner: ref.repo.owner,
          repo: ref.repo.repo,
          pull_number: ref.number,
          per_page: 100,
          request,
        }),
      );
      return reviews.ok ? ok(lastReviewOf(reviews.value, user.value)) : reviews;
    },

    // The same three-dot compare the PR's own diff is read with, so the hunks are alike.
    diffAt: (ref, { base, head }) =>
      read("the diff at the last review", GitHubText, async (request) => {
        return (
          await octokit.request("GET /repos/{owner}/{repo}/compare/{basehead}", {
            owner: ref.repo.owner,
            repo: ref.repo.repo,
            basehead: `${base}...${head}`,
            headers: { accept: DIFF },
            request,
          })
        ).data;
      }),
  };
};
