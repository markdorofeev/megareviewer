// Records PRs' activity, and the first PR's diff at the head its user last reviewed, scrubbed:
//   node src/adapters/bitbucket/fixtures/record-pull-request-history.ts \
//     <workspace>/<repo>#<n>:<user uuid> [<workspace>/<repo>#<n>:<user uuid> ...]
// Writes pull-request-history.json next to this file. Public repositories need no credentials;
// BITBUCKET_EMAIL and BITBUCKET_API_TOKEN, when set, are sent.
//
// The user is whoever's reviews are to be found: anonymously, Bitbucket can't say who the
// credentials belong to, so the tests' own lookup names them. Entries keep only the fields the
// adapter reads, and display names become "user-<uuid prefix>".

import { writeFile } from "node:fs/promises";
import { z } from "zod";
import { lastReviewIn, timelineOf } from "../pull-request-history.ts";
import { BitbucketActivity, BitbucketPage } from "../schemas.ts";

/** The format of createFixtureFetch in src/application/testing, which non-test code can't import. */
interface RecordedExchange {
  request: { method: string; url: string; accept?: string };
  response: { status: number; headers: Record<string, string>; body: unknown };
}

const API = "https://api.bitbucket.org/2.0";
const targets = process.argv.slice(2).map((arg) => {
  const match = /^([\w.-]+)\/([\w.-]+)#(\d+):(\{[0-9a-f-]+\})$/.exec(arg);
  if (match === null) throw new Error(`Not <workspace>/<repo>#<n>:<user uuid>: ${arg}`);
  const [, workspace = "", repo = "", number = "", uuid = ""] = match;
  return { repoUrl: `${API}/repositories/${workspace}/${repo}`, number, uuid };
});
if (targets.length === 0) {
  process.stderr.write(
    "Usage: node record-pull-request-history.ts <workspace>/<repo>#<n>:<uuid> ...\n",
  );
  process.exit(1);
}

const { BITBUCKET_EMAIL: email, BITBUCKET_API_TOKEN: token } = process.env;
const authorization =
  email && token ? `Basic ${Buffer.from(`${email}:${token}`).toString("base64")}` : null;

const exchanges: RecordedExchange[] = [];
const get = async (url: string, accept = "application/json"): Promise<unknown> => {
  const response = await fetch(url, {
    headers: { accept, ...(authorization === null ? {} : { authorization }) },
  });
  const text = await response.text();
  const body = accept === "application/json" ? JSON.parse(text) : text;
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

const pseudonym = (account: { uuid: string } | null | undefined) =>
  account == null
    ? account
    : { uuid: account.uuid, display_name: `user-${account.uuid.slice(1, 9)}` };

const Pull = z.object({ destination: z.object({ commit: z.object({ hash: z.string() }) }) });

for (const [index, { repoUrl, number, uuid }] of targets.entries()) {
  const activity: BitbucketActivity[] = [];
  let next: string | undefined = `${repoUrl}/pullrequests/${number}/activity?pagelen=50`;
  while (next !== undefined) {
    const raw = z
      .object({ values: z.array(z.record(z.string(), z.unknown())), next: z.string().optional() })
      .parse(await get(next));
    const page = BitbucketPage(BitbucketActivity).parse(raw);
    activity.push(...page.values);
    // Kept as Bitbucket answered, but for the fields the adapter reads.
    const exchange = exchanges.at(-1);
    if (exchange !== undefined) {
      exchange.response.body = {
        values: raw.values.map((entry) => {
          const {
            update,
            approval,
            changes_requested: changes,
            comment,
          } = z
            .object({
              update: z
                .object({
                  date: z.string(),
                  source: z.object({ commit: z.unknown(), repository: z.unknown() }),
                })
                .optional(),
              approval: z.object({ date: z.string(), user: z.any() }).optional(),
              changes_requested: z.object({ date: z.string(), user: z.any() }).optional(),
              comment: z.object({ created_on: z.string(), user: z.any() }).optional(),
            })
            .parse(entry);
          const commit = z.object({ hash: z.string() }).nullable().safeParse(update?.source.commit);
          const fork = z.object({ full_name: z.string() }).safeParse(update?.source.repository);
          return {
            ...(update && {
              update: {
                date: update.date,
                source: {
                  commit: commit.success ? commit.data : null,
                  ...(fork.success && { repository: { full_name: fork.data.full_name } }),
                },
              },
            }),
            ...(approval && { approval: { date: approval.date, user: pseudonym(approval.user) } }),
            ...(changes && {
              changes_requested: { date: changes.date, user: pseudonym(changes.user) },
            }),
            ...(comment && {
              comment: { created_on: comment.created_on, user: pseudonym(comment.user) },
            }),
          };
        }),
        ...(page.next === undefined ? {} : { next: page.next }),
      };
    }
    next = page.next;
  }
  const found = lastReviewIn(timelineOf(activity, uuid));
  if (found === null) continue;
  const Commit = z.object({ hash: z.string() });
  let lookup = Commit.safeParse(await get(`${repoUrl}/commit/${found.hash}`));
  if (!lookup.success && found.repository !== undefined) {
    lookup = Commit.safeParse(
      await get(`${API}/repositories/${found.repository}/commit/${found.hash}`),
    );
  }
  if (!lookup.success) continue;
  const head = lookup.data.hash;
  if (index > 0) continue;
  const pull = Pull.parse(await get(`${repoUrl}/pullrequests/${number}`));
  const base = z
    .object({ hash: z.string() })
    .parse(await get(`${repoUrl}/commit/${pull.destination.commit.hash}`)).hash;
  // The base was looked up for the diff's URL; the adapter is given it whole.
  exchanges.pop();
  await get(`${repoUrl}/diff/${head}..${base}?topic=true`, "text/plain");
}

// The PRs themselves were read only for their destination commit, and of a commit only its hash
// is read: the rest names its author.
const kept = exchanges
  .filter((exchange) => !/\/pullrequests\/\d+$/.test(exchange.request.url))
  .map((exchange) => {
    const commit = z.object({ hash: z.string() }).safeParse(exchange.response.body);
    return /\/commit\/[0-9a-f]+$/.test(exchange.request.url) && commit.success
      ? { ...exchange, response: { ...exchange.response, body: { hash: commit.data.hash } } }
      : exchange;
  });
const out = new URL("./pull-request-history.json", import.meta.url).pathname;
await writeFile(out, `${JSON.stringify(kept, null, 2)}\n`);
process.stdout.write(`Wrote ${kept.length} exchanges to ${out}\n`);
