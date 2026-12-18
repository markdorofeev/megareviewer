import readExchanges from "./read.json" with { type: "json" };

// The reviews are written from GitHub's REST docs for `GET /repos/{owner}/{repo}/pulls/{n}/reviews`
// and the shapes of live answers, on sindresorhus/is#210: recording would capture the token
// owner's own reviews, and the PRs this session can read have none. record-pull-request-history.ts
// records a scrubbed read. The diff at the reviewed head is read.json's, recorded from #210.
// Bodies keep only the fields the adapter reads.

/** One request and its answer, in the shape `createFixtureFetch` reads. */
export interface Exchange {
  readonly request: { method: string; url: string; accept?: string; body?: unknown };
  readonly response: { status: number; headers: Record<string, string>; body: unknown };
}

const API = "https://api.github.com";
const REPO = `${API}/repos/sindresorhus/is`;
const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };

export const HISTORY_PR = {
  repo: { host: "github", owner: "sindresorhus", repo: "is" },
  number: 210,
} as const;
/** #210's base and its last commit, which the user approved. */
export const BASE = "ab85d9bca9564eb0f867ab45e3cbf45659d9ac4c";
export const APPROVED_HEAD = "b177d02e3aee907af72dc76aece21faf74be7935";
/** #210's first commit, which the user commented on. */
const FIRST_HEAD = "d77be18d429fd70b303de7da2aaa0a9246bfeda7";
export const MISSING_HEAD = "0".repeat(40);
/** The token's user. */
export const REVIEWER = "lee-park";
export const APPROVED_AT = "2026-10-20T15:04:05Z";

const get = (url: string, status: number, body: unknown, accept?: string): Exchange => ({
  request: { method: "GET", url, ...(accept === undefined ? {} : { accept }) },
  response: { status, headers: JSON_HEADERS, body },
});

const review = (
  id: number,
  login: string | null,
  state: string,
  submittedAt: string | null,
  commit: string | null,
) => ({
  id,
  user: login === null ? null : { login },
  state,
  ...(submittedAt === null ? {} : { submitted_at: submittedAt }),
  commit_id: commit,
});

const recordedDiff = readExchanges.find(
  (exchange) =>
    exchange.request.url === `${REPO}/compare/${BASE}...${APPROVED_HEAD}` &&
    exchange.request.accept === "application/vnd.github.diff",
);
if (recordedDiff === undefined) throw new Error("read.json has no diff of #210");

export const pullRequestHistoryExchanges: Exchange[] = [
  get(`${API}/user`, 200, { login: REVIEWER, name: null }),
  get(`${REPO}/pulls/210/reviews?per_page=100`, 200, [
    review(1, REVIEWER, "COMMENTED", "2026-10-19T09:00:00Z", FIRST_HEAD),
    review(2, "ana-silva", "CHANGES_REQUESTED", "2026-10-19T12:00:00Z", FIRST_HEAD),
    review(3, REVIEWER, "APPROVED", APPROVED_AT, APPROVED_HEAD),
    review(4, "ana-silva", "APPROVED", "2026-10-21T08:00:00Z", APPROVED_HEAD),
    // Being written: not submitted, so not the last review.
    review(5, REVIEWER, "PENDING", null, APPROVED_HEAD),
    review(6, null, "COMMENTED", "2026-10-21T09:00:00Z", APPROVED_HEAD),
  ]),
  // Only others reviewed #209.
  get(`${REPO}/pulls/209/reviews?per_page=100`, 200, [
    review(7, "ana-silva", "APPROVED", "2026-10-18T10:00:00Z", FIRST_HEAD),
  ]),
  get(`${REPO}/pulls/999999/reviews?per_page=100`, 404, {
    message: "Not Found",
    documentation_url: "https://docs.github.com/rest/pulls/reviews#list-reviews-for-a-pull-request",
  }),
  recordedDiff,
  get(
    `${REPO}/compare/${BASE}...${MISSING_HEAD}`,
    404,
    { message: `No commit found for SHA: ${MISSING_HEAD}` },
    "application/vnd.github.diff",
  ),
];
