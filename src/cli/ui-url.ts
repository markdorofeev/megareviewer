import { pullRequestPath, TOKEN_QUERY_PARAM } from "../../contracts/index.ts";
import type { PullRequestRef } from "../domain/review/index.ts";

/** Where the browser opens the UI: on a PR given on the command line, or on the picker. */
export const uiUrl = (input: {
  readonly port: number;
  readonly token: string;
  readonly pullRequest: PullRequestRef | null;
}): string => {
  const path = input.pullRequest === null ? "/" : pullRequestPath(input.pullRequest);
  return `http://127.0.0.1:${input.port}${path}?${TOKEN_QUERY_PARAM}=${input.token}`;
};
