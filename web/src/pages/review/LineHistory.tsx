import { HistoryIcon } from "lucide-react";
import { createContext, type ReactNode, useContext } from "react";
import type {
  CitedChange,
  GivenHistory,
  LineHistoryGap,
  LineHistoryView,
  NotGiven,
} from "../../../../src/domain/history/index.ts";
import { formatBytes } from "../preferences/view.ts";
import { formatDuration } from "./UsageFooter.tsx";

const NONE: Readonly<Record<string, CitedChange>> = {};

/** The past changes the run's findings cite, by commit, for their cards. */
const CitedHistoryContext = createContext<Readonly<Record<string, CitedChange>>>(NONE);

/** The page with the past changes its findings cite, which their cards read. */
export const withCitations = (view: LineHistoryView | null, page: ReactNode) => (
  <CitedHistoryContext value={view?.cited ?? NONE}>{page}</CitedHistoryContext>
);

const short = (commit: string): string => commit.slice(0, 7);

const CommitLink = ({ change }: { readonly change: CitedChange }) => (
  <a
    href={change.commitUrl}
    target="_blank"
    rel="noreferrer"
    className="font-mono text-code-compact underline"
  >
    {short(change.commit)}
  </a>
);

/**
 * Under a finding's text, a line per past change it cites: "From PAY-41: Customers charged twice
 * on retry", the key a link to the ticket and the commit to the host. A change without a ticket
 * says its commit. Model and Jira text, so text.
 */
export const CitedLines = ({ commits }: { readonly commits: readonly string[] }) => {
  const cited = useContext(CitedHistoryContext);
  const shown = commits.flatMap((commit) => cited[commit] ?? []);
  if (shown.length === 0) return null;
  return (
    <ul data-slot="point-history" className="flex flex-col gap-0.5">
      {shown.map((change) => (
        <li
          key={change.commit}
          className="flex items-start gap-1.5 text-caption text-muted-foreground"
        >
          <HistoryIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          <span className="min-w-0 break-words">
            From{" "}
            {change.ticket === null ? (
              <CommitLink change={change} />
            ) : change.ticket.url === null ? (
              change.ticket.key
            ) : (
              <a href={change.ticket.url} target="_blank" rel="noreferrer" className="underline">
                {change.ticket.key}
              </a>
            )}
            : {change.summary}
            {change.ticket !== null && (
              <>
                {" · "}
                <CommitLink change={change} />
              </>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
};

const plural = (count: number, one: string, many = `${one}s`): string =>
  `${count} ${count === 1 ? one : many}`;

/** What would bring history to a review that has none, by why there's none. */
const gapWords = (gap: LineHistoryGap, folder: string | null): string => {
  const clone = folder === null ? "the clone" : `the clone at ${folder}`;
  switch (gap) {
    case "no-clone":
      return "No history: no clone of the repository with the base commit was found on this machine. Run megareviewer in a full clone of it.";
    case "no-base-commit":
      return `No history: ${clone} doesn't have the base commit. A git fetch there would bring it.`;
    case "shallow-clone":
      return `No history: ${clone} is shallow. git fetch --unshallow there would bring its history.`;
    case "git-missing":
      return "No history: git couldn't be started. Install git and open the review again.";
    case "git-failed":
      return `No history: git couldn't read ${clone}. The server's log says why.`;
  }
};

const NOT_GIVEN: Readonly<Record<NotGiven, string | null>> = {
  "not-in": "Not given: history wasn't in when the run started",
  "did-not-fit": "Not given: the PR fit only without it",
  "over-budget": "Not given: even cut, it was over the 16 KB it may take",
  empty: "Not given: no hunk removes or rewrites a line",
  // The read's own line says why.
  "no-history": null,
};

/** "Cut to 16 KB: 4 ranges and 2 past changes left out", or how much was given in full. */
const givenLine = (given: Extract<GivenHistory, { given: true }>): string => {
  const left = [
    ...(given.rangesCut === 0 ? [] : [plural(given.rangesCut, "range")]),
    ...(given.pastChangesCut === 0 ? [] : [plural(given.pastChangesCut, "past change")]),
  ];
  return left.length === 0
    ? `Given to every pass: ${formatBytes(given.bytes)}`
    : `Cut to 16 KB: ${left.join(" and ")} left out`;
};

/** "7 tickets, 6 from Jira and 1 from commit subjects". */
const ticketWords = (tickets: number, fromJira: number): string => {
  const fromSubjects = tickets - fromJira;
  const where =
    fromJira === 0
      ? "from commit subjects"
      : fromSubjects === 0
        ? "from Jira"
        : `${fromJira} from Jira and ${fromSubjects} from commit subjects`;
  return tickets === 0 ? "no tickets" : `${plural(tickets, "ticket")}, ${where}`;
};

/**
 * Run details' Line history: where it was read from and what it found, what the latest run was
 * given with its refs, the ticket types Jira answered and the keys it couldn't fetch.
 */
export const LineHistorySection = ({ view }: { readonly view: LineHistoryView }) => {
  const { read, counts, given } = view;
  const lines: string[] = [];
  if (read === null) {
    if (given === null) return null;
  } else if (read.state === "none") {
    lines.push(gapWords(read.gap, read.folder));
  } else {
    lines.push(`Line history from ${read.checkout.folder} at ${short(read.checkout.baseCommit)}`);
    if (counts !== null) {
      lines.push(
        [
          plural(counts.hunks, "hunk"),
          plural(counts.pastChanges, "past change"),
          ticketWords(counts.tickets, counts.ticketsFromJira),
          plural(counts.fixes, "fix", "fixes"),
        ].join(" · "),
      );
    }
    lines.push(
      `git ${formatDuration(read.gitMs)} in ${plural(read.gitProcesses, "process", "processes")}` +
        (read.jiraRequests === 0
          ? ""
          : ` · Jira ${formatDuration(read.jiraMs)} in ${plural(read.jiraRequests, "request")}`),
    );
    if (read.state === "cut") lines.push("History was cut at 30 s");
  }
  const givenWords = given === null ? null : given.given ? givenLine(given) : NOT_GIVEN[given.why];
  return (
    <section aria-label="Line history" data-slot="line-history" className="flex flex-col gap-1.5">
      <h3 className="font-medium">Line history</h3>
      <div className="flex flex-col gap-0.5 text-ui text-muted-foreground">
        {lines.map((line) => (
          <p key={line} className="break-words">
            {line}
          </p>
        ))}
        {givenWords !== null && <p>{givenWords}</p>}
      </div>
      {given?.given === true && given.pastChanges.length > 0 && (
        <table className="tabular text-ui [&_td]:py-0.5 [&_td]:pr-3 [&_td]:align-top">
          <tbody>
            {given.pastChanges.map((change) => (
              <tr key={change.ref}>
                <td className="font-mono text-code-compact">{change.ref}</td>
                <td className="font-mono text-code-compact">{short(change.commit)}</td>
                <td className="whitespace-nowrap">
                  {change.pullRequest === null ? "" : `PR ${change.pullRequest}`}
                </td>
                <td className="whitespace-nowrap">
                  {change.tickets.map((ticket) => `${ticket.key} ${ticket.type}`).join(", ")}
                </td>
                <td className="break-words">{change.summary}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {view.ticketTypes.length > 0 && (
        <p className="text-ui text-muted-foreground">
          Ticket types seen: {view.ticketTypes.join(", ")}
        </p>
      )}
      {view.refusals.map((refusal) => (
        <p key={refusal.key} className="text-ui text-muted-foreground">
          Jira couldn't fetch {refusal.key}: {refusal.message}
        </p>
      ))}
    </section>
  );
};
