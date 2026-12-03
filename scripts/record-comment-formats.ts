// Stage 88's live check: posts one comment with every format the comment toolbar writes to a
// scratch PR, reads back how the host rendered it, and writes both beside the host's fixtures.
//
// GITHUB_TOKEN=$(gh auth token) node scripts/record-comment-formats.ts <github-pr-url> <path> <line>
// BITBUCKET_EMAIL=... BITBUCKET_API_TOKEN=... node scripts/record-comment-formats.ts \
//   <bitbucket-pr-url> <path> <line>
//
// It posts a real comment, on lines <line>-2 to <line> of <path> on the PR's head, so only ever to
// a PR its owner named as a scratch PR, and never from CI. Then look at the comment on the host's
// page and apply its suggestion: a host that applies it to one line doesn't anchor a range.

import { writeFile } from "node:fs/promises";
import { type PullRequestRef, parsePullRequestUrl } from "../src/domain/review/index.ts";

/** Every format, a table, a list straight after a paragraph, and a three-line suggestion. */
const BODY = [
  "### Heading",
  "",
  "**bold** _italic_ ~~strike~~ `code` [link](https://example.com)",
  "A list straight after a paragraph:",
  "- bullet",
  "",
  "> quote",
  "",
  "1. numbered",
  "",
  "- [ ] task",
  "- [x] done",
  "",
  "| Name | Note |",
  "| --- | --- |",
  "| a\\|b | c |",
  "",
  "```suggestion",
  "suggested line 1",
  "suggested line 2",
  "suggested line 3",
  "```",
].join("\n");

const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};

const json = async (response: Response): Promise<unknown> => {
  if (!response.ok) fail(`${response.status} ${response.url}: ${await response.text()}`);
  return response.json();
};

const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined;

const github = async (ref: PullRequestRef, path: string, line: number) => {
  const token = process.env.GITHUB_TOKEN ?? fail("GITHUB_TOKEN is not set");
  const api = `https://api.github.com/repos/${ref.repo.owner}/${ref.repo.repo}`;
  const headers = { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" };
  const pull = await json(await fetch(`${api}/pulls/${ref.number}`, { headers }));
  const head = field(field(pull, "head"), "sha");
  const posted = await json(
    await fetch(`${api}/pulls/${ref.number}/comments`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        body: BODY,
        commit_id: head,
        path,
        start_line: line - 2,
        line,
        side: "RIGHT",
      }),
    }),
  );
  const read = await json(
    await fetch(`${api}/pulls/comments/${String(field(posted, "id"))}`, {
      headers: { ...headers, accept: "application/vnd.github.full+json" },
    }),
  );
  return {
    file: "src/adapters/github/fixtures/comment-formats.json",
    kept: {
      body: field(read, "body"),
      body_html: field(read, "body_html"),
      start_line: field(read, "start_line"),
      line: field(read, "line"),
    },
  };
};

const bitbucket = async (ref: PullRequestRef, path: string, line: number) => {
  const email = process.env.BITBUCKET_EMAIL ?? fail("BITBUCKET_EMAIL is not set");
  const token = process.env.BITBUCKET_API_TOKEN ?? fail("BITBUCKET_API_TOKEN is not set");
  const comments = `https://api.bitbucket.org/2.0/repositories/${ref.repo.owner}/${ref.repo.repo}/pullrequests/${ref.number}/comments`;
  const headers = {
    authorization: `Basic ${Buffer.from(`${email}:${token}`).toString("base64")}`,
    "content-type": "application/json",
  };
  const posted = await json(
    await fetch(comments, {
      method: "POST",
      headers,
      // `start_to` is what the check asks of Bitbucket: whether a new comment takes a range.
      body: JSON.stringify({
        content: { raw: BODY },
        inline: { path, to: line, start_to: line - 2 },
      }),
    }),
  );
  const read = await json(await fetch(`${comments}/${String(field(posted, "id"))}`, { headers }));
  return {
    file: "src/adapters/bitbucket/fixtures/comment-formats.json",
    kept: { content: field(read, "content"), inline: field(read, "inline") },
  };
};

const [url, path, at] = process.argv.slice(2);
const line = Number(at);
if (url === undefined || path === undefined || !Number.isInteger(line) || line < 3) {
  fail("usage: node scripts/record-comment-formats.ts <pr-url> <path> <line, 3 or more>");
}
const ref = parsePullRequestUrl(url ?? "");
if (!ref.ok) fail(`Not a GitHub or Bitbucket PR: ${url}`);
else {
  const recorded =
    ref.value.repo.host === "github"
      ? await github(ref.value, path ?? "", line)
      : await bitbucket(ref.value, path ?? "", line);
  // The author's name and the PR's place are left out: only the body and how it rendered are kept.
  await writeFile(recorded.file, `${JSON.stringify(recorded.kept, null, 2)}\n`);
  console.log(`Wrote ${recorded.file}`);
}
