// Records the token owner's reviews of a PR and its diff at the head of the newest one, scrubbed:
//   GITHUB_TOKEN=$(gh auth token) node src/adapters/github/fixtures/record-pull-request-history.ts <owner>/<repo>#<n> [out.json]
// Writes pull-request-history.json next to this file, or to the path given.
//
// The token owner's login becomes "reviewer" and every other login "user-N"; reviews keep only
// the fields the adapter reads. The diff stays as it is, so record only from a public repository.
// The fixtures the tests read are pull-request-history.synthetic.ts.

import { writeFile } from "node:fs/promises";
import { z } from "zod";
import { lastReviewOf } from "../pull-request-history.ts";
import { GitHubSubmittedReview, GitHubUser } from "../schemas.ts";

/** The format of createFixtureFetch in src/application/testing, which non-test code can't import. */
interface RecordedExchange {
  request: { method: string; url: string; accept?: string };
  response: { status: number; headers: Record<string, string>; body: unknown };
}

const API = "https://api.github.com";
const JSON_ACCEPT = "application/vnd.github.v3+json";
const DIFF = "application/vnd.github.diff";

const [target, out = new URL("./pull-request-history.json", import.meta.url).pathname] =
  process.argv.slice(2);
const match = /^([\w.-]+)\/([\w.-]+)#(\d+)$/.exec(target ?? "");
const token = process.env.GITHUB_TOKEN;
if (match === null || token === undefined) {
  process.stderr.write(
    "Usage: GITHUB_TOKEN=... node record-pull-request-history.ts <owner>/<repo>#<n>\n",
  );
  process.exit(1);
}
const [, owner, repo, number] = match;

const exchanges: RecordedExchange[] = [];
const get = async (url: string, accept = JSON_ACCEPT): Promise<unknown> => {
  const response = await fetch(url, { headers: { authorization: `Bearer ${token}`, accept } });
  const text = await response.text();
  const body = accept === DIFF && response.ok ? text : JSON.parse(text);
  exchanges.push({
    request: { method: "GET", url, accept },
    response: {
      status: response.status,
      headers: { "content-type": response.headers.get("content-type") ?? "" },
      body,
    },
  });
  return body;
};

const { login } = GitHubUser.parse(await get(`${API}/user`));
const pseudonyms = new Map<string, string>([[login, "reviewer"]]);
const pseudonym = (name: string): string => {
  const known = pseudonyms.get(name) ?? `user-${pseudonyms.size}`;
  pseudonyms.set(name, known);
  return known;
};

const repoUrl = `${API}/repos/${owner}/${repo}`;
const reviews = z
  .array(GitHubSubmittedReview)
  .parse(await get(`${repoUrl}/pulls/${number}/reviews?per_page=100`));
const pull = z
  .object({ base: z.object({ sha: z.string() }) })
  .parse(await get(`${repoUrl}/pulls/${number}`));
const last = lastReviewOf(reviews, login);
if (last !== null) await get(`${repoUrl}/compare/${pull.base.sha}...${last.headSha}`, DIFF);

for (const exchange of exchanges) {
  const path = new URL(exchange.request.url).pathname;
  if (path === "/user") exchange.response.body = { login: "reviewer", name: null };
  if (path.endsWith("/reviews")) {
    exchange.response.body = reviews.map((review) => ({
      ...review,
      user: review.user === null ? null : { login: pseudonym(review.user.login) },
    }));
  }
}
await writeFile(out, `${JSON.stringify(exchanges, null, 2)}\n`);
process.stdout.write(`Wrote ${exchanges.length} exchanges to ${out}\n`);
