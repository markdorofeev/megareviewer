# GitHub fixtures

Each JSON file is a list of exchanges in the format of `createFixtureFetch` (`src/application/testing/`).

| File | Source |
|---|---|
| `read.json` | Recorded with `record.ts` from [sindresorhus/is#210](https://github.com/sindresorhus/is/pull/210), a merged two-file PR, plus a missing file (read in the same GraphQL query as a changed one) and a missing PR in the same repo. Bodies keep only the fields the adapter reads. Names are replaced: the token owner's with `null`, commit authors' with their GitHub login. |
| `search.synthetic.json` | Written from GitHub's docs for `GET /search/issues`. Recording would capture the token owner's own PRs. |
| `open.synthetic.ts` | Written from GitHub's GraphQL docs: the state of #210, merged, and of a missing PR in the same query, which fails only its own alias. A TypeScript file, since its query is built by the adapter. |
| `publish.synthetic.json` | Written from GitHub's docs for creating a review and listing its comments, against #210's head SHA. Recording would post a real review. |
| `history.synthetic.ts` | Written from GitHub's docs for `GET /search/issues` and `GET /repos/{owner}/{repo}/pulls/{n}/comments` and from the shapes of live answers, for a made-up `octo-org`: the reviewer's comments on three reviewed PRs, one of them on two pages, a repository with nothing reviewed, and the 422 for one the token can't search. Recording would capture the token owner's own comments; `record-history.ts` records a read with every comment's text and every login replaced, from a public repository. |
| `harness.json` | Recorded with `record-harness.ts` from [sindresorhus/is](https://github.com/sindresorhus/is) at `e9c026c`, whose `CLAUDE.md` is a symlink: its tree, and a file query with `oid` for three files, a missing one, a directory and a binary one. Then the tree of [torvalds/linux](https://github.com/torvalds/linux) v6.12, which GitHub cuts short, with its first three entries kept. Bodies keep only the fields the adapter reads. |
| `pull-request-history.synthetic.ts` | The reviews of #210 written from GitHub's docs for `GET /repos/{owner}/{repo}/pulls/{n}/reviews` and the shapes of live answers: the user's comment on the first commit and approval of the last, a pending review after them, and others' reviews, one by a deleted account; a PR only others reviewed and a missing one. The diff at the approved head is `read.json`'s, recorded; the 404 for a head GitHub doesn't have is written. Recording would capture the token owner's own reviews, and no PR this work could read had any; `record-pull-request-history.ts` records a scrubbed read. |
| `unauthorized.synthetic.json`, `rate-limited.synthetic.json` | Written from GitHub's docs: a 401 for every method, including the GraphQL file read, and a 403 with `x-ratelimit-remaining: 0`. |

To re-record `read.json`:

```bash
GITHUB_TOKEN=$(gh auth token) node src/adapters/github/fixtures/record.ts https://github.com/sindresorhus/is/pull/210
```

To re-record `harness.json`:

```bash
GITHUB_TOKEN=$(gh auth token) node src/adapters/github/fixtures/record-harness.ts
```

To record the token owner's reviews of a PR and the diff at the newest one, scrubbed:

```bash
GITHUB_TOKEN=$(gh auth token) node src/adapters/github/fixtures/record-pull-request-history.ts owner/repo#123
```
