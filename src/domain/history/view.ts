import { z } from "zod";
import { HttpUrl, type RepoRef, Sha } from "../review/index.ts";
import { type InputLineHistory, NotGiven } from "./block.ts";
import { foundTickets, historyCounts, historyRef, summaryOf } from "./history.ts";
import { type LineHistory, LineHistoryRead, TicketKey } from "./types.ts";

/** The host's page for a commit. */
export const commitUrl = ({ host, owner, repo }: RepoRef, commit: string): string =>
  host === "github"
    ? `https://github.com/${owner}/${repo}/commit/${commit}`
    : `https://bitbucket.org/${owner}/${repo}/commits/${commit}`;

/** A past change as a finding that cites it shows it. */
export const CitedChange = z
  .object({
    commit: Sha,
    commitUrl: HttpUrl,
    /** Its first found ticket, else none. */
    ticket: z.object({ key: TicketKey, url: HttpUrl.nullable() }).readonly().nullable(),
    summary: z.string(),
  })
  .readonly();
export type CitedChange = z.infer<typeof CitedChange>;

/** What the latest run was given, from its kept input, with refs as the block numbered them. */
export const GivenHistory = z.discriminatedUnion("given", [
  z
    .object({
      given: z.literal(true),
      bytes: z.number().int().nonnegative(),
      rangesCut: z.number().int().nonnegative(),
      pastChangesCut: z.number().int().nonnegative(),
      pastChanges: z
        .array(
          z
            .object({
              ref: z.string(),
              commit: Sha,
              pullRequest: z.number().int().positive().nullable(),
              tickets: z
                .array(z.object({ key: TicketKey, type: z.string() }).readonly())
                .readonly(),
              summary: z.string(),
            })
            .readonly(),
        )
        .readonly(),
    })
    .readonly(),
  z.object({ given: z.literal(false), why: NotGiven }).readonly(),
]);
export type GivenHistory = z.infer<typeof GivenHistory>;

/** An analysis's line history as Run details and the findings' cards show it. */
export const LineHistoryView = z
  .object({
    /** Null while it hasn't been read. */
    read: LineHistoryRead.nullable(),
    counts: z
      .object({
        hunks: z.number().int().nonnegative(),
        pastChanges: z.number().int().nonnegative(),
        tickets: z.number().int().nonnegative(),
        ticketsFromJira: z.number().int().nonnegative(),
        fixes: z.number().int().nonnegative(),
      })
      .readonly()
      .nullable(),
    /** The ticket types Jira answered, each once, sorted: what decides which are fixes. */
    ticketTypes: z.array(z.string()).readonly(),
    /** The keys Jira couldn't fetch, in its words. */
    refusals: z.array(z.object({ key: TicketKey, message: z.string() }).readonly()).readonly(),
    /** What the latest run was given; null without a run, or one started with the flag off. */
    given: GivenHistory.nullable(),
    /** The past changes the findings cite, by commit. */
    cited: z.record(z.string(), CitedChange),
  })
  .readonly();
export type LineHistoryView = z.infer<typeof LineHistoryView>;

const ticketUrl = (site: string | null, key: string): string | null =>
  site === null ? null : `${site}/browse/${encodeURIComponent(key)}`;

/** What `kept` says the run was given, numbered as its block was. */
const givenOf = (kept: InputLineHistory): GivenHistory =>
  kept.given
    ? {
        given: true,
        bytes: kept.bytes,
        rangesCut: kept.block.rangesCut,
        pastChangesCut: kept.block.pastChangesCut,
        pastChanges: kept.block.pastChanges.map((change, index) => ({
          ref: historyRef(index),
          commit: change.commit,
          pullRequest: change.pullRequest,
          tickets: change.tickets.map(({ key, type }) => ({ key, type })),
          summary: change.tickets[0]?.summary ?? change.summary ?? "",
        })),
      }
    : { given: false, why: kept.why };

/** The view of an analysis's history, its latest run's input and the commits its findings cite. */
export const lineHistoryView = (
  history: LineHistory | null,
  kept: InputLineHistory | null,
  cited: readonly string[],
  repo: RepoRef,
  site: string | null,
): LineHistoryView => {
  const tickets = history === null ? [] : [...history.tickets.values()];
  const changes = history === null ? [] : [...history.pastChanges.values()];
  const keys = new Set(changes.flatMap((change) => change.ticketKeys));
  const seen = tickets.filter((ticket) => keys.has(ticket.key));
  return {
    read: history?.read ?? null,
    counts: history === null || history.read.state === "none" ? null : historyCounts(history),
    ticketTypes: [...new Set(seen.flatMap((ticket) => (ticket.found ? [ticket.type] : [])))].sort(),
    refusals: seen.flatMap((ticket) =>
      ticket.found ? [] : [{ key: ticket.key, message: ticket.refusal }],
    ),
    given: kept === null ? null : givenOf(kept),
    cited: Object.fromEntries(
      [...new Set(cited)].flatMap((commit) => {
        const change = history?.pastChanges.get(commit);
        if (change === undefined || history === null) return [];
        const ticket = foundTickets(change, history.tickets)[0];
        return [
          [
            commit,
            {
              commit: change.commit,
              commitUrl: commitUrl(repo, change.commit),
              ticket:
                ticket === undefined ? null : { key: ticket.key, url: ticketUrl(site, ticket.key) },
              summary: summaryOf(change, history.tickets),
            },
          ],
        ];
      }),
    ),
  };
};
