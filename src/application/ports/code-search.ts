import type { SearchHit } from "../../domain/review/index.ts";
import type { Result } from "../../domain/shared/index.ts";

/**
 * Why code can't be searched: the engine isn't on this machine, or didn't answer, refused the
 * query, or took too long.
 */
export interface CodeSearchError {
  readonly kind: "not-installed" | "no-answer" | "refused" | "timeout";
  /** In words, for Run details and the log; never a hit's text. */
  readonly message: string;
}

/**
 * The reviewer's other repositories, searched by what code does. Read-only: it never indexes, adds,
 * removes or syncs a repository, so what it holds is what the reviewer chose to index.
 */
export interface CodeSearch {
  /** The keys of the repositories it can search, "github.com/acme/api". */
  available(signal: AbortSignal): Promise<Result<readonly string[], CodeSearchError>>;
  /** Its results for one query, best first, every repository's, the PR's own among them. */
  search(
    query: string,
    signal: AbortSignal,
  ): Promise<Result<readonly SearchHit[], CodeSearchError>>;
}
