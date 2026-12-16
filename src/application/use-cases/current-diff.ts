import { type FileChange, parseUnifiedDiff } from "../../domain/diff/index.ts";
import type { Analysis, PullRequest } from "../../domain/review/index.ts";
import { err, ok, type Result } from "../../domain/shared/index.ts";
import type { GitHost } from "../ports/index.ts";
import { appError, type UseCaseError } from "./errors.ts";

/** The diff comments have to be on to be posted, and its head. */
export interface CurrentDiff {
  readonly headSha: string;
  readonly files: readonly FileChange[];
}

/**
 * The PR's diff as it is now when comments written on the analysis's have to move to it, or null
 * when they post as they are: the head hasn't moved, or the host takes comments on the analyzed
 * commit and the PR still has it, where a comment the new commits overtook shows as outdated
 * rather than having no place.
 */
export const diffToCarryTo = (
  analysis: Analysis,
  current: PullRequest,
  host: GitHost,
): Result<CurrentDiff | null, UseCaseError> => {
  const { headSha } = analysis.key;
  if (current.headSha === headSha) return ok(null);
  if (host.commentsOn === "commit" && current.commits.some((commit) => commit.sha === headSha)) {
    return ok(null);
  }
  const parsed = parseUnifiedDiff(current.diff);
  if (!parsed.ok) {
    const { line, message } = parsed.error;
    return err(
      appError("host-error", `Couldn't parse the pull request's diff: line ${line}: ${message}`),
    );
  }
  return ok({ headSha: current.headSha, files: parsed.value });
};
