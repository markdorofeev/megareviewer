import { permissionsUrl } from "../user.ts";

// Written from Bitbucket's REST docs and the shapes of the answers in pull-request-history.json,
// which is recorded: who the credentials belong to, which an anonymous recording can't say, a PR
// nobody reviewed, a missing one, a head Bitbucket doesn't have, and the PR's participants and
// commits for when its activity is refused.

/** One request and its answer, in the shape `createFixtureFetch` reads. */
interface Exchange {
  readonly request: { method: string; url: string; accept?: string; body?: unknown };
  readonly response: { status: number; headers: Record<string, string>; body: unknown };
}

const API = "https://api.bitbucket.org/2.0";
const REPO = `${API}/repositories/atlassian/bitbucket-upload-file`;
const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };
export const MISSING_HEAD = "0".repeat(40);

const get = (
  url: string,
  status: number,
  body: unknown,
  accept = "application/json",
): Exchange => ({
  request: { method: "GET", url, accept },
  response: { status, headers: JSON_HEADERS, body },
});

/** The credentials belong to `uuid`, as their permissions in the workspace say. */
export const userExchange = (uuid: string): Exchange =>
  get(permissionsUrl("atlassian"), 200, {
    values: [{ user: { uuid, display_name: `user-${uuid.slice(1, 9)}` } }],
  });

const update = (date: string, hash: string) => ({
  update: { date, source: { commit: { hash } } },
});

export const pullRequestHistorySyntheticExchanges: Exchange[] = [
  // Only pushes: nobody acted on #25.
  get(`${REPO}/pullrequests/25/activity?pagelen=50`, 200, {
    values: [update("2024-10-01T10:00:00.000000+00:00", "0123456789ab")],
  }),
  get(`${REPO}/pullrequests/999999/activity?pagelen=50`, 404, "Not Found", "application/json"),
  get(
    `${REPO}/diff/${MISSING_HEAD}..9c2e7d9655b6ac495e905c8e20c933c8e45fa962?topic=true`,
    404,
    { type: "error", error: { message: `Commit not found: ${MISSING_HEAD}` } },
    "text/plain",
  ),
];

/** #26 with its activity refused: its participants and its commits stand for it. */
export const withoutActivityExchanges = (uuid: string): Exchange[] => [
  get(`${REPO}/pullrequests/26/activity?pagelen=50`, 403, {
    type: "error",
    error: { message: "Your credentials lack one or more required privilege scopes." },
  }),
  get(`${REPO}/pullrequests/26`, 200, {
    participants: [
      { user: { uuid, display_name: "user" }, participated_on: "2024-11-21T10:55:45.687730+00:00" },
    ],
  }),
  get(`${REPO}/pullrequests/26/commits?pagelen=100`, 200, {
    values: [
      { hash: "d".repeat(40), date: "2024-11-21T12:00:00+00:00" },
      { hash: "b467819f28a4ca3cfbbdb889bd1bc7ba6918522d", date: "2024-11-21T08:52:37+00:00" },
      { hash: "c".repeat(40), date: "2024-11-20T11:00:00+00:00" },
    ],
  }),
];
