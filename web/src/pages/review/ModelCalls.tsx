import { FileTextIcon } from "lucide-react";
import { useState } from "react";
import type { LineHistoryView } from "../../../../src/domain/history/index.ts";
import {
  type Clarification,
  type CodeSearchStatus,
  type Effort,
  type FixCheck,
  type Guidance,
  type HarnessRead,
  type ModelCall,
  type ModelCallName,
  type ModelLogEntry,
  type ModelRunOption,
  type ModelSession,
  type ModelUsage,
  modelFamily,
  type RunCodeSearch,
  type TranscriptId,
} from "../../../../src/domain/review/index.ts";
import { Link } from "../../app/Link.tsx";
import { PREFERENCES_PATH } from "../../app/router.ts";
import { cn } from "../../lib/utils.ts";
import { Button } from "../../ui/button.tsx";
import { KindChip, repoName } from "../preferences/rule.tsx";
import { formatBytes } from "../preferences/view.ts";
import { Dialog } from "./Dialog.tsx";
import { LineHistorySection } from "./LineHistory.tsx";
import { formatCost, formatDuration, formatTokens, guidanceRead, runName } from "./UsageFooter.tsx";

const PASS_NAMES: Readonly<Record<ModelCallName, string>> = {
  intent: "Intent",
  findings: "Findings",
  links: "Links",
  risk: "Risk",
  decisions: "Decisions",
  guardrails: "Guardrails",
  steps: "Tour",
  clarification: "Question",
  "fix-check": "Fix check",
};

/** "+1:05" from the run's first call, so parallel passes and waits read at a glance. */
export const formatOffset = (ms: number): string => {
  const seconds = Math.round(ms / 1_000);
  return `+${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

const outcomeLabel = (call: ModelCall): string => {
  if (call.outcome === "ok") return "✓ Answered";
  if (call.outcome === "failed") return `✕ Failed: ${call.error?.kind ?? "unknown"}`;
  const count = call.problems.length;
  return `⚠ ${count} ${count === 1 ? "problem" : "problems"}`;
};

/** "harness/docs/rules.md, lines 3–40" */
const readLabel = ({ path, fromLine, toLine }: HarnessRead): string =>
  fromLine === null || toLine === null ? path : `${path}, lines ${fromLine}–${toLine}`;

const VERBS: Readonly<Record<NonNullable<HarnessRead["tool"]>, string>> = {
  read: "Read",
  search: "Searched",
  loaded: "Loaded by itself",
};

const verbOf = ({ outcome, tool }: HarnessRead): string => {
  if (outcome === "refused") return tool === "search" ? "Search refused" : "Refused";
  return tool === undefined ? "Read" : VERBS[tool];
};

/** What the read asked for: a file and its lines, or what a search looked for, where, and a file it showed. */
const askedOf = (read: HarnessRead): string => {
  if (read.search === undefined) return readLabel(read);
  const where = `“${read.search.pattern}” in ${read.search.path}`;
  return read.path === read.search.path ? where : `${where}: ${read.path}`;
};

/**
 * The reader's log of one call: whether it had the tool, then each read in order, by round, for a
 * call stored before calls kept a log, which has the reads in it.
 */
const ReadLog = ({ call }: { readonly call: ModelCall }) => {
  const reads = (call.session?.log.length ?? 0) > 0 ? [] : call.reads;
  const header =
    call.reader === "on"
      ? `Read tool on ${call.readable ?? 0} ${call.readable === 1 ? "file" : "files"}${call.reads.length === 0 ? ", nothing read" : ""}`
      : call.reader === "off"
        ? "Without the read tool"
        : null;
  if (header === null && reads.length === 0) return null;
  return (
    <div className="mt-1 text-muted-foreground">
      {header}
      {reads.length > 0 && (
        <ol aria-label="What it read" className="flex flex-col gap-0.5">
          {reads.map((read, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the log is fixed and can repeat a read.
            <li key={index} className="flex gap-2">
              <span className="tabular w-6 shrink-0 text-caption">
                {read.round === undefined ? "" : `R${read.round}`}
              </span>
              <span className="min-w-0">
                <span className={read.outcome === "refused" ? "text-destructive" : undefined}>
                  {verbOf(read)}
                </span>{" "}
                <span className="font-mono text-code-compact break-all text-foreground">
                  {askedOf(read)}
                </span>
                {read.reason !== undefined && <span className="break-words">: {read.reason}</span>}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
};

/** The code searches a call asked for, each query with the hits it gave, or why it gave none. */
const SearchLog = ({ call }: { readonly call: ModelCall }) => {
  const searches = call.searches ?? [];
  if (searches.length === 0) return null;
  return (
    <ol aria-label="What it searched" className="mt-1 flex flex-col gap-0.5 text-muted-foreground">
      {searches.map((search, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the log is fixed and can repeat a query.
        <li key={index}>
          <span className={search.error === null ? undefined : "text-destructive"}>Searched</span>{" "}
          <span className="break-words text-foreground">“{search.query}”</span>
          {", "}
          {formatDuration(search.durationMs)}
          {search.error !== null ? (
            <span className="break-words">: {search.error}</span>
          ) : search.hits.length === 0 ? (
            ": no hits outside this repository"
          ) : (
            <ul className="pl-4">
              {search.hits.map((hit) => (
                <li
                  key={`${hit.repository}/${hit.path}/${hit.fromLine}`}
                  className="font-mono text-code-compact break-all"
                >
                  {hit.repository}/{hit.path}:{hit.fromLine}–{hit.toLine}
                  {hit.cut && <span className="font-sans text-caption"> (cut)</span>}
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ol>
  );
};

const NO_SEARCH: Readonly<Record<Exclude<CodeSearchStatus, "on">, string>> = {
  "not-installed": "Code search was on, but delphi-code isn't installed.",
  "no-answer": "Code search was on, but delphi-code didn't answer.",
  "nothing-else": "Code search was on, but delphi-code indexes no repository but this one.",
};

/** What the latest run could search, when the code-search flag was on; nothing with it off. */
export const codeSearchLine = (
  codeSearch: RunCodeSearch | null,
  calls: readonly ModelCall[],
): string | null => {
  if (codeSearch === null) return null;
  if (codeSearch.status !== "on") return NO_SEARCH[codeSearch.status];
  const searches = calls.reduce((total, call) => total + (call.searches?.length ?? 0), 0);
  const where = `${codeSearch.repositories} other ${codeSearch.repositories === 1 ? "repository" : "repositories"}`;
  return searches === 0
    ? `Code search on ${where}: the findings pass asked for none.`
    : `Code search on ${where}: ${searches} ${searches === 1 ? "search" : "searches"}.`;
};

/** "12.3 s": when an entry of a call's log began, from its process's start. */
const atLabel = (ms: number): string => `${(ms / 1_000).toFixed(1)} s`;

/** Where a call's time went: thinking, writing, waiting on its tools, and the rest. */
export const timeSpent = (log: readonly ModelLogEntry[], durationMs: number): string | null => {
  const sum = (pick: (entry: ModelLogEntry) => number) =>
    log.reduce((total, entry) => total + pick(entry), 0);
  const thinking = sum((entry) => (entry.kind === "thought" ? entry.ms : 0));
  const writing = sum((entry) => (entry.kind === "wrote" || entry.kind === "tool" ? entry.ms : 0));
  const tools = sum((entry) =>
    entry.kind === "tool" && entry.answeredAt !== null
      ? Math.max(0, entry.answeredAt - entry.at - entry.ms)
      : 0,
  );
  if (thinking + writing + tools === 0) return null;
  // The rest is Claude Code starting and the model reading its prompt before each reply.
  const waiting = Math.max(0, durationMs - thinking - writing - tools);
  const parts = [
    ["thinking", thinking],
    ["writing", writing],
    ["tools", tools],
    ["waiting for the model", waiting],
  ] as const;
  return parts
    .filter(([, ms]) => ms >= 50)
    .map(([name, ms]) => `${name} ${formatDuration(ms)}`)
    .join(" · ")
    .replace(/^./, (first) => first.toUpperCase());
};

/** "lines 3–40" of a read that gave some, nothing for one that gave the whole file. */
const linesOf = (from: number | null, to: number | null): string =>
  from === null || to === null ? "" : `, lines ${from}–${to}`;

type ToolEntry = Extract<ModelLogEntry, { kind: "tool" }>;

/** What a tool call was and what came of it. */
const ToolLine = ({ entry }: { readonly entry: ToolEntry }) => {
  const refused = entry.outcome === "refused";
  const target = (
    <span className="font-mono text-code-compact break-all text-foreground">
      {entry.tool === "search"
        ? `“${entry.pattern ?? ""}” in ${entry.target ?? "."}`
        : entry.target}
      {entry.tool === "read" && linesOf(entry.fromLine, entry.toLine)}
    </span>
  );
  const reason =
    entry.reason === null ? null : <span className="break-words">: {entry.reason}</span>;
  if (entry.tool === "answer") {
    return (
      <span>
        <span className="text-foreground">{refused ? "Wrote an answer" : "Wrote the answer"}</span>{" "}
        {formatDuration(entry.ms)}
        {refused && (
          <>
            , <span className="text-destructive">Claude Code refused it</span>
            {reason}
          </>
        )}
      </span>
    );
  }
  const verb =
    entry.tool === "read"
      ? refused
        ? "Refused to read"
        : "Read"
      : entry.tool === "search"
        ? refused
          ? "Refused to search"
          : "Searched"
        : "Called";
  return (
    <span>
      <span className={refused ? "text-destructive" : "text-foreground"}>{verb}</span> {target}
      {entry.outcome === "nothing" && ", found nothing"}
      {entry.answeredAt === null && ", stopped before it answered"}
      {reason}
    </span>
  );
};

/** One entry of a call's log, under the request it's in. */
const LogLine = ({
  entry,
  request,
}: {
  readonly entry: ModelLogEntry;
  readonly request: number;
}) => {
  switch (entry.kind) {
    case "request":
      return (
        <span>
          <span className="font-medium text-foreground">Request {request}</span>{" "}
          {formatDuration(entry.endedAt - entry.at)}
          {entry.tokens !== null && `, ${tokensLine(entry.tokens)}`}
        </span>
      );
    case "thought":
      return (
        <span>
          <span className="text-foreground">Thought</span> {formatDuration(entry.ms)}
        </span>
      );
    case "wrote":
      return (
        <span className="break-words">
          <span className="text-foreground">Wrote</span> {formatDuration(entry.ms)}: “{entry.text}”
        </span>
      );
    case "tool":
      return <ToolLine entry={entry} />;
  }
};

/**
 * A call's log: where its time went, then each request to the model, when it began and how long
 * its reply took, with what it used, and under it what the model did and when.
 */
const CallLog = ({
  log,
  durationMs,
}: {
  readonly log: readonly ModelLogEntry[];
  readonly durationMs: number;
}) => {
  const timed = log.some((entry) => entry.at > 0);
  const spent = timed ? timeSpent(log, durationMs) : null;
  let requests = 0;
  return (
    <div className="mt-1 text-muted-foreground">
      {spent !== null && <div>{spent}</div>}
      <ol aria-label="Log" className="flex flex-col gap-0.5">
        {log.map((entry, index) => {
          if (entry.kind === "request") requests += 1;
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: the log is fixed and in order.
            <li key={index} className="flex gap-2">
              {timed && (
                <span className="tabular w-12 shrink-0 text-right">{atLabel(entry.at)}</span>
              )}
              <span className={cn("min-w-0", entry.kind !== "request" && "pl-4")}>
                <LogLine entry={entry} request={requests} />
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
};

/**
 * What a call's session did besides answering: its log, or for a call stored before calls kept one,
 * how many requests it took, each answer Claude Code refused and why, and each search that found
 * nothing; and whether megareviewer took a refused answer and stopped the session.
 */
const Session = ({
  session,
  durationMs,
}: {
  readonly session: ModelSession;
  readonly durationMs: number;
}) => (
  <>
    {session.log.length > 0 ? (
      <CallLog log={session.log} durationMs={durationMs} />
    ) : (
      <>
        {session.turns > 1 && (
          <div className="mt-1 text-muted-foreground">{session.turns} requests to the model</div>
        )}
        {session.refusals.length > 0 && (
          <div className="mt-1 text-muted-foreground">
            Answers Claude Code refused
            <ul className="list-disc pl-4">
              {session.refusals.map((reason, at) => (
                // A reason can repeat, and the order is the session's.
                // biome-ignore lint/suspicious/noArrayIndexKey: the list never reorders
                <li key={at} className="break-words">
                  {reason}
                </li>
              ))}
            </ul>
          </div>
        )}
        {session.emptySearches.length > 0 && (
          <div className="mt-1 text-muted-foreground">
            Searched and found nothing
            <ul className="list-disc pl-4">
              {session.emptySearches.map((search, at) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the list never reorders
                <li key={at} className="font-mono text-code-compact break-all">
                  {search.pattern} in {search.path}
                </li>
              ))}
            </ul>
          </div>
        )}
      </>
    )}
    {session.stopped && (
      <div className="mt-1 text-muted-foreground">
        Stopped there: megareviewer's own checks took the refused answer
      </div>
    )}
  </>
);

/** Calls in the order they started; a retry after the call it retries. */
export const chronological = (calls: readonly ModelCall[]): ModelCall[] =>
  [...calls].sort(
    (a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt) || a.attempt - b.attempt,
  );

/**
 * The preferences and guideline files the run read, as it had them, and how many points they left
 * out. The list is the run's own record: a preference edited or deleted since reads as it did then.
 */
const GuidanceRead = ({
  guidance,
  leftOut,
  preferences,
}: {
  readonly guidance: Guidance;
  readonly leftOut: number;
  readonly preferences: string;
}) => {
  const read = guidanceRead(guidance);
  if (read === null) return null;
  return (
    <section aria-label="What the run read beside the code" className="flex flex-col gap-1.5">
      <h3 className="font-medium">Read beside the code</h3>
      <p className="text-ui text-muted-foreground">
        {read}, as they were when the run started.{" "}
        {leftOut === 0
          ? "No point was left out by them."
          : `${leftOut} ${leftOut === 1 ? "point was" : "points were"} left out by them, folded where ${leftOut === 1 ? "its card" : "their cards"} would be.`}{" "}
        <Link to={preferences} className="underline">
          Preferences
        </Link>
      </p>
      <ul className="flex flex-col gap-1 text-ui">
        {guidance.preferences.map((preference) => (
          <li key={preference.ref} className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <KindChip kind={preference.kind} />
            <span className="min-w-0 flex-1 basis-56 break-words">{preference.text}</span>
            <span className="text-caption text-muted-foreground">
              {preference.scope.kind === "global" ? "Everywhere" : repoName(preference.scope.repo)}
            </span>
          </li>
        ))}
        {guidance.guidelines
          .filter((file) => file.given === "prompt")
          .map((file) => (
            <li key={file.ref} className="flex items-center gap-2">
              <FileTextIcon
                aria-hidden="true"
                className="size-3.5 shrink-0 text-muted-foreground"
              />
              <span className="font-mono text-code-compact break-all">{file.path}</span>
              <span className="tabular text-caption text-muted-foreground">
                {formatBytes(file.bytes)}
              </span>
            </li>
          ))}
      </ul>
    </section>
  );
};

/** "6k from the cache, 1k written, 360 out" */
const tokensLine = (
  tokens: NonNullable<Extract<ModelLogEntry, { kind: "request" }>["tokens"]>,
): string =>
  `${formatTokens(tokens.cacheReadTokens)} from the cache, ${formatTokens(tokens.inputTokens + tokens.cacheWriteTokens)} written, ${formatTokens(tokens.outputTokens)} out`;

/** "6k from the cache, 1k written, 360 out, ≈ $0.01": what a call used. */
export const usageLine = (usage: ModelUsage): string => {
  const cost =
    usage.costUsd === null
      ? ""
      : `, ${usage.billing === "plan" ? "≈ " : ""}${formatCost(usage.costUsd)}`;
  return `${tokensLine(usage)}${cost}`;
};

/** A call's usage: what the run kept for the same pass started at the same time. */
const usageOf = (usage: readonly ModelUsage[], call: ModelCall): ModelUsage | null =>
  usage.find((entry) => entry.pass === call.pass && entry.startedAt === call.startedAt) ?? null;

/** Where in the run a call ran: its share of the run's span, at its place in it. */
const Span = ({
  from,
  took,
  span,
}: {
  readonly from: number;
  readonly took: number;
  readonly span: number;
}) => (
  <div aria-hidden="true" className="relative mt-1 h-1.5 w-24 rounded-full bg-muted">
    <div
      className="absolute inset-y-0 min-w-0.5 rounded-full bg-muted-foreground"
      style={{ left: `${(from / span) * 100}%`, width: `${(took / span) * 100}%` }}
    />
  </div>
);

/** One call's row: what it was, when it started from `start`, how long it took, what came of it. */
const CallRow = ({
  call,
  start,
  transcriptUrl,
  asked,
  usage,
  span,
}: {
  readonly call: ModelCall;
  readonly start: number;
  /** The run's span, for the bar of where in it the call ran; none for a question. */
  readonly span?: number;
  readonly transcriptUrl: ((transcript: TranscriptId) => string) | undefined;
  /** A question's words. */
  readonly asked?: string;
  readonly usage?: ModelUsage | null;
}) => {
  const reasons = call.error === null ? call.problems : [call.error.message];
  return (
    <tr>
      <th scope="row">
        {PASS_NAMES[call.pass]}
        {call.attempt > 1 && <span className="text-muted-foreground"> · again</span>}
        {asked !== undefined && (
          <span className="block max-w-56 truncate text-caption text-muted-foreground">
            {asked}
          </span>
        )}
        {call.transcript !== undefined && transcriptUrl !== undefined && (
          <a
            href={transcriptUrl(call.transcript)}
            target="_blank"
            rel="noreferrer"
            className="block text-caption text-muted-foreground underline hover:text-foreground"
          >
            Transcript
          </a>
        )}
      </th>
      <td>{formatOffset(Date.parse(call.startedAt) - start)}</td>
      <td>
        {formatDuration(call.durationMs)}
        {span !== undefined && span > 0 && (
          <Span from={Date.parse(call.startedAt) - start} took={call.durationMs} span={span} />
        )}
      </td>
      <td>
        <span className={call.outcome === "failed" ? "text-destructive" : undefined}>
          {outcomeLabel(call)}
        </span>
        {usage !== undefined && usage !== null && (
          <div className="mt-1 text-muted-foreground">{usageLine(usage)}</div>
        )}
        {reasons.length > 0 && (
          <ul className="mt-1 list-disc pl-4 text-muted-foreground">
            {reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        )}
        {call.notes !== undefined && (
          <ul data-slot="call-notes" className="mt-1 pl-4 text-muted-foreground">
            {call.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}
        <ReadLog call={call} />
        <SearchLog call={call} />
        {call.session !== undefined && (
          <Session session={call.session} durationMs={call.durationMs} />
        )}
      </td>
    </tr>
  );
};

/** "On Sonnet 5.5 through Claude Code, the findings pass at medium effort. " */
const ranOn = (option: ModelRunOption | null, findingsEffort: Effort | null): string => {
  const name = runName(option);
  const effort = findingsEffort === null ? null : `findings pass at ${findingsEffort} effort`;
  if (name === null) return effort === null ? "" : `The ${effort}. `;
  return effort === null ? `On ${name}. ` : `On ${name}, the ${effort}. `;
};

/**
 * Every call of the model's runs on this analysis: when it ran, how long, what it used and what
 * came of it;
 * then each question asked about its points, with what it used; then what the latest run read
 * beside the code.
 */
export const ModelCalls = ({
  calls,
  usage = [],
  clarifications = [],
  fixChecks = [],
  option,
  findingsEffort = null,
  guidance = null,
  leftOut = 0,
  preferences = PREFERENCES_PATH,
  transcriptUrl,
  lineHistory = null,
  codeSearch = null,
}: {
  readonly calls: readonly ModelCall[];
  /** What the run's calls used, each by its pass and start. */
  readonly usage?: readonly ModelUsage[];
  /** The questions about the latest run's points; those still answering have no call yet. */
  readonly clarifications?: readonly Clarification[];
  /** The fix checks of the reviewer's threads, each with the words its thread starts with. */
  readonly fixChecks?: readonly { readonly check: FixCheck; readonly thread: string }[];
  /** The option of the latest run. */
  readonly option: ModelRunOption | null;
  /** What the latest run asked of its findings pass; null for a run that didn't keep it. */
  readonly findingsEffort?: Effort | null;
  /** The preferences and guideline files the latest run read. */
  readonly guidance?: Guidance | null;
  /** How many of its points a preference or a guideline file left out. */
  readonly leftOut?: number;
  /** The preferences page on the PR's repository. */
  readonly preferences?: string;
  /** Where a call's transcript opens; without it, no call links its transcript. */
  readonly transcriptUrl?: (transcript: TranscriptId) => string;
  /** The analysis's line history; null with the flag off. */
  readonly lineHistory?: LineHistoryView | null;
  /** What the latest run could search; null with the code-search flag off. */
  readonly codeSearch?: RunCodeSearch | null;
}) => {
  const [open, setOpen] = useState(false);
  const ordered = chronological(calls);
  const first = ordered[0];
  if (first === undefined) return null;
  const start = Date.parse(first.startedAt);
  const end = Math.max(...ordered.map((call) => Date.parse(call.startedAt) + call.durationMs));
  const asked = clarifications
    .flatMap((one) => (one.call === null ? [] : [{ ...one, call: one.call }]))
    .sort((a, b) => Date.parse(a.call.startedAt) - Date.parse(b.call.startedAt));
  const checked = fixChecks
    .flatMap(({ check, thread }) =>
      check.call === null ? [] : [{ check, thread, call: check.call }],
    )
    .sort((a, b) => Date.parse(a.call.startedAt) - Date.parse(b.call.startedAt));

  return (
    <>
      <Button variant="ghost" size="xs" onClick={() => setOpen(true)}>
        Run details…
      </Button>
      {open && (
        <Dialog
          title={`${modelFamily(option)}'s calls`}
          onClose={() => setOpen(false)}
          className="sm:max-w-3xl"
        >
          <p className="text-ui text-muted-foreground">
            {ranOn(option, findingsEffort)}
            {formatDuration(end - start)} from the first call to the end of the last. A call whose
            answer has problems only it can fix runs once more, told what they are, and one whose
            reading failed runs once more without it.
          </p>
          {codeSearchLine(codeSearch, calls) !== null && (
            <p className="text-ui text-muted-foreground">{codeSearchLine(codeSearch, calls)}</p>
          )}
          <table className="tabular w-full text-ui [&_td]:px-2 [&_td]:py-1 [&_td]:align-top [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_th]:align-top [&_th]:font-normal [&_thead_th]:font-medium [&_thead_th]:text-muted-foreground">
            <thead>
              <tr>
                <th scope="col">Pass</th>
                <th scope="col">Started</th>
                <th scope="col">Time</th>
                <th scope="col">Outcome</th>
              </tr>
            </thead>
            <tbody>
              {ordered.map((call) => (
                <CallRow
                  key={`${call.pass}/${call.attempt}/${call.startedAt}`}
                  call={call}
                  start={start}
                  transcriptUrl={transcriptUrl}
                  usage={usageOf(usage, call)}
                  span={end - start}
                />
              ))}
              {asked.map(({ id, question, call, usage }) => (
                <CallRow
                  key={id}
                  call={call}
                  start={start}
                  transcriptUrl={transcriptUrl}
                  asked={question}
                  usage={usage}
                />
              ))}
              {checked.map(({ check, thread, call }) => (
                <CallRow
                  key={`${check.lastReviewHead}/${check.threadId}/${call.startedAt}`}
                  call={call}
                  start={start}
                  transcriptUrl={transcriptUrl}
                  asked={thread}
                  usage={check.usage ?? undefined}
                />
              ))}
            </tbody>
          </table>
          {guidance !== null && (
            <GuidanceRead guidance={guidance} leftOut={leftOut} preferences={preferences} />
          )}
          {lineHistory !== null && <LineHistorySection view={lineHistory} />}
        </Dialog>
      )}
    </>
  );
};
