// Collects merged GitLab merge requests of 500+ changed lines with their discussions, from the
// public GraphQL API, no token, and saves each as it came, so labeling and the eval replay offline:
// node evals/fix-check-big/reviewer-signals/collect.ts [--per-project <n>] [--pages <n>]
// Only what the API returns is kept; nothing here is trusted beyond being JSON. A second run skips
// what's saved. It waits a second between requests, well within GitLab's limit.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    "per-project": { type: "string", default: "12" },
    pages: { type: "string", default: "4" },
  },
});

/** The projects, and the merge requests the real-prs session's cases already use. */
export const PROJECTS = [
  { path: "gitlab-org/gitlab", slug: "gitlab", skip: [] as string[] },
  { path: "gitlab-org/gitlab-vscode-extension", slug: "vscode", skip: ["3530", "3562"] },
  {
    path: "gitlab-org/editor-extensions/gitlab-lsp",
    slug: "lsp",
    skip: ["4891", "4902", "4954", "5203"],
  },
  { path: "gitlab-org/cli", slug: "cli", skip: [] },
] as const;

const MIN_LINES = 500;
const folder = new URL("./gitlab/", import.meta.url);
mkdirSync(folder, { recursive: true });

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const graphql = async (query: string, variables: Record<string, unknown>): Promise<unknown> => {
  for (let attempt = 1; ; attempt += 1) {
    await sleep(1000);
    const body = execFileSync(
      "curl",
      [
        "-s",
        "--max-time",
        "120",
        "https://gitlab.com/api/graphql",
        "-H",
        "Content-Type: application/json",
        "--data-binary",
        "@-",
      ],
      {
        input: JSON.stringify({ query, variables }),
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
      },
    );
    try {
      const parsed = JSON.parse(body) as { data?: unknown; errors?: unknown };
      if (parsed.data !== undefined && parsed.data !== null) return parsed.data;
      throw new Error(JSON.stringify(parsed.errors ?? parsed).slice(0, 300));
    } catch (error) {
      if (attempt >= 4) throw error;
      console.error(`retrying: ${String(error).slice(0, 200)}`);
      await sleep(5000 * attempt);
    }
  }
};

const LIST = `query($path: ID!, $after: String) { project(fullPath: $path) { mergeRequests(state: merged, sort: MERGED_AT_DESC, first: 50, after: $after) {
  pageInfo { endCursor hasNextPage }
  nodes { iid userDiscussionsCount diffStatsSummary { additions deletions fileCount } } } } }`;

const NOTE = `id body createdAt system author { username bot }
  position { positionType newLine oldLine newPath oldPath
    diffRefs { baseSha headSha startSha } }`;

const DETAIL = `query($path: ID!, $iid: String!, $after: String) { project(fullPath: $path) { mergeRequest(iid: $iid) {
  iid title description createdAt mergedAt webUrl author { username }
  diffRefs { baseSha headSha startSha }
  diffStatsSummary { additions deletions fileCount }
  approvedBy { nodes { username } }
  commits(first: 100) { nodes { sha committedDate authoredDate } }
  discussions(first: 50, after: $after) { pageInfo { endCursor hasNextPage }
    nodes { id resolvable resolved resolvedAt resolvedBy { username } notes(first: 100) { nodes { ${NOTE} } } } } } } }`;

interface ListNode {
  iid: string;
  userDiscussionsCount: number;
  diffStatsSummary: { additions: number; deletions: number } | null;
}

for (const project of PROJECTS) {
  const chosen: string[] = [];
  let after: string | null = null;
  for (
    let page = 0;
    page < Number(values.pages) && chosen.length < Number(values["per-project"]);
    page += 1
  ) {
    const data = (await graphql(LIST, { path: project.path, after })) as {
      project: {
        mergeRequests: { pageInfo: { endCursor: string; hasNextPage: boolean }; nodes: ListNode[] };
      };
    };
    const { nodes, pageInfo } = data.project.mergeRequests;
    for (const node of nodes) {
      const lines =
        (node.diffStatsSummary?.additions ?? 0) + (node.diffStatsSummary?.deletions ?? 0);
      if (
        lines >= MIN_LINES &&
        node.userDiscussionsCount >= 3 &&
        !(project.skip as readonly string[]).includes(node.iid)
      ) {
        chosen.push(node.iid);
      }
    }
    if (!pageInfo.hasNextPage) break;
    after = pageInfo.endCursor;
  }
  for (const iid of chosen.slice(0, Number(values["per-project"]))) {
    const file = new URL(`${project.slug}-${iid}.json`, folder);
    if (existsSync(file)) continue;
    const pages: unknown[] = [];
    let cursor: string | null = null;
    let mr: Record<string, unknown> | null = null;
    for (;;) {
      const data = (await graphql(DETAIL, { path: project.path, iid, after: cursor })) as {
        project: {
          mergeRequest: Record<string, unknown> & {
            discussions: {
              pageInfo: { endCursor: string; hasNextPage: boolean };
              nodes: unknown[];
            };
          };
        };
      };
      const got = data.project.mergeRequest;
      mr ??= got;
      pages.push(...got.discussions.nodes);
      if (!got.discussions.pageInfo.hasNextPage) break;
      cursor = got.discussions.pageInfo.endCursor;
    }
    writeFileSync(
      file,
      `${JSON.stringify({ project: project.path, ...mr, discussions: pages }, null, 1)}\n`,
    );
    console.log(`${project.slug}!${iid}: ${pages.length} discussions`);
  }
}
