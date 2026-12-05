import { FileTextIcon } from "lucide-react";
import { useState } from "react";
import type { LineHistoryView } from "../../../../src/domain/history/index.ts";
import {
  type Clarification,
  type Effort,
  type Guidance,
  type HarnessRead,
  type ModelCall,
  type ModelCallName,
  type ModelRunOption,
  type ModelSession,
  type ModelUsage,
  modelFamily,
  type TranscriptId,
} from "../../../../src/domain/review/index.ts";
import { Link } from "../../app/Link.tsx";
import { PREFERENCES_PATH } from "../../app/router.ts";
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

/** The reader's log of one call: whether it had the tool, then each read in order, by round. */
const ReadLog = ({ call }: { readonly call: ModelCall }) => {
  const header =
    call.reader === "on"
      ? `Read tool on ${call.readable ?? 0} ${call.readable === 1 ? "file" : "files"}${call.reads.length === 0 ? ", nothing read" : ""}`
      : call.reader === "off"
        ? "Without the read tool"
        : null;
  if (header === null && call.reads.length === 0) return null;
  return (
    <div className="mt-1 text-muted-foreground">
      {header}
      {call.reads.length > 0 && (
        <ol aria-label="What it read" className="flex flex-col gap-0.5">
          {call.reads.map((read, index) => (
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

/**
 * What a call's session did besides answering: more than the one turn a call takes, each answer
 * Claude Code refused and why, whether megareviewer took one and stopped the session, and each
 * search that found nothing, which no read records.
 */
const Session = ({ session }: { readonly session: ModelSession }) => (
  <>
    {session.turns > 1 && (
      <div className="mt-1 text-muted-foreground">{session.turns} turns of the model</div>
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
    {session.stopped && (
      <div className="mt-1 text-muted-foreground">
        Stopped there: megareviewer's own checks took the refused answer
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

/** "5.8k from the cache, 1k written, 360 out, ≈ $0.01": what a question's call used. */
export const usageLine = (usage: ModelUsage): string => {
  const cost =
    usage.costUsd === null
      ? ""
      : `, ${usage.billing === "plan" ? "≈ " : ""}${formatCost(usage.costUsd)}`;
  return `${formatTokens(usage.cacheReadTokens)} from the cache, ${formatTokens(usage.inputTokens + usage.cacheWriteTokens)} written, ${formatTokens(usage.outputTokens)} out${cost}`;
};

/** One call's row: what it was, when it started from `start`, how long it took, what came of it. */
const CallRow = ({
  call,
  start,
  transcriptUrl,
  asked,
  usage,
}: {
  readonly call: ModelCall;
  readonly start: number;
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
      <td>{formatDuration(call.durationMs)}</td>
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
        <ReadLog call={call} />
        {call.session !== undefined && <Session session={call.session} />}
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
 * Every call of the model's runs on this analysis: when it ran, how long, and what came of it;
 * then each question asked about its points, with what it used; then what the latest run read
 * beside the code.
 */
export const ModelCalls = ({
  calls,
  clarifications = [],
  option,
  findingsEffort = null,
  guidance = null,
  leftOut = 0,
  preferences = PREFERENCES_PATH,
  transcriptUrl,
  lineHistory = null,
}: {
  readonly calls: readonly ModelCall[];
  /** The questions about the latest run's points; those still answering have no call yet. */
  readonly clarifications?: readonly Clarification[];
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
