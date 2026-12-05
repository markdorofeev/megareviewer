import type { Hunk, HunkId } from "../../domain/diff/index.ts";
import {
  type DataFlow,
  type DataFlowProblem,
  type DraftLines,
  type FindingProblem,
  hunkNamed,
  type IntentDraft,
  type StepProblem,
} from "../../domain/review/index.ts";
import type { AnalysisInput, FindingDraft, TourDraft } from "../ports/index.ts";

/**
 * How Run details says what the checks found wrong with an answer. What a retry is told names
 * hunks by ID and says what to do instead; the reviewer can look up neither, so this names each
 * hunk by its file and lines, and each finding, step or station by its own words.
 */

const quoted = (text: string): string => `“${text.trim()}”`;

/** "Finding 2, “Retries skip the cache”," or "Finding 2" when it has no words to quote. */
const named = (label: string, text: string): string =>
  text.trim() === "" ? label : `${label}, ${quoted(text)},`;

const span = (from: number, to: number): string =>
  from === to ? `line ${from}` : `lines ${from}–${to}`;

/** The lines a hunk shows on a side, or null for none. */
const sideSpan = (hunk: Hunk, side: DraftLines["side"]): string | null => {
  const [start, count] =
    side === "new" ? [hunk.newStart, hunk.newLines] : [hunk.oldStart, hunk.oldLines];
  return count === 0 ? null : span(start, start + count - 1);
};

const BEFORE = " before the change";

/** "src/cart.ts, lines 10–24": where a hunk is, on the side it has lines on. */
export const hunkPlace = (hunk: Hunk): string => {
  const after = sideSpan(hunk, "new");
  return after === null
    ? `${hunk.path}, ${sideSpan(hunk, "old") ?? "no lines"}${BEFORE}`
    : `${hunk.path}, ${after}`;
};

/** Where each hunk of the input is: by file and lines, or by file for one sent as stats only. */
export const hunkPlaces = (input: AnalysisInput): ReadonlyMap<string, string> =>
  new Map(
    input.files.flatMap((file) => [
      ...file.hunks.map((hunk) => [hunk.id, hunkPlace(hunk)] as const),
      ...file.mechanicalHunks.map(({ hunkId }) => [hunkId, file.path] as const),
    ]),
  );

/** "lines 40–45 of src/cart.ts, outside its hunk, which shows lines 10–24" */
const outside = (lines: DraftLines, hunk: Hunk | undefined): string => {
  const before = lines.side === "old" ? BEFORE : "";
  const asked = `${span(lines.startLine, lines.line)} of ${hunk?.path ?? lines.hunkId}${before}`;
  if (hunk === undefined) return asked;
  const shown = sideSpan(hunk, lines.side);
  return shown === null
    ? `${asked}, where its hunk shows no lines`
    : `${asked}, outside its hunk, which shows ${shown}`;
};

const NOT_IN_PR = "a hunk this pull request doesn't have";

export const describeUnknownInMismatch = (
  intent: IntentDraft,
  mismatch: number,
  hunkId: string,
): string =>
  `${named(`Mismatch ${mismatch + 1}`, intent.mismatches[mismatch]?.description ?? "")} names ${hunkId}, ${NOT_IN_PR}`;

export const describeFindingProblem = (
  problem: FindingProblem,
  drafts: readonly FindingDraft[],
  hunks: ReadonlyMap<HunkId, Hunk>,
): string => {
  const draft = drafts[problem.index];
  const finding = named(`Finding ${problem.index + 1}`, draft?.title ?? "");
  switch (problem.kind) {
    case "unknown-hunk":
      return `${finding} is on ${problem.hunkId}, ${NOT_IN_PR}`;
    case "lines-outside":
      return draft === undefined
        ? `${finding} is on lines its hunk doesn't show`
        : `${finding} is on ${outside(draft.lines, hunkNamed(problem.hunkId, hunks))}`;
    case "blank": {
      const hunk = draft === undefined ? undefined : hunkNamed(draft.lines.hunkId, hunks);
      return hunk === undefined
        ? `${finding} has a blank title`
        : `${finding}, on ${hunk.path}, has a blank title`;
    }
    case "suggestion-old-side":
      return `${finding} suggests code in place of lines from before the change; a suggestion can replace only lines of the new version`;
  }
};

export const describeStepProblem = (
  problem: StepProblem,
  tour: TourDraft,
  hunks: ReadonlyMap<HunkId, Hunk>,
): string => {
  const draft = tour.steps[problem.step];
  const step = named(`Step ${problem.step + 1}`, draft?.sentence ?? "");
  switch (problem.kind) {
    case "unknown-hunk":
      return `${step} has excerpt ${problem.excerpt + 1} on ${problem.hunkId}, ${NOT_IN_PR}`;
    case "mechanical": {
      const hunk = hunkNamed(problem.hunkId, hunks);
      const where = hunk === undefined ? problem.hunkId : hunkPlace(hunk);
      return `${step} has excerpt ${problem.excerpt + 1} on ${where}, a change megareviewer proved mechanical, which the model saw only as counts`;
    }
    case "lines-outside": {
      const excerpt = draft?.excerpts[problem.excerpt];
      return excerpt === undefined
        ? `${step} has excerpt ${problem.excerpt + 1} on lines its hunk doesn't show`
        : `${step} has excerpt ${problem.excerpt + 1} on ${outside(excerpt, hunkNamed(problem.hunkId, hunks))}`;
    }
    case "overlap":
      return `${step} has two excerpts that show some of the same lines`;
    case "too-many":
      return `${step} is past the 7 steps a tour can have`;
    case "blank":
      return `${step} has a blank sentence`;
    case "excerpts":
      return problem.count === 0
        ? `${step} shows no lines`
        : `${step} has ${problem.count} excerpts, and a step has one or two`;
  }
};

const stationNamed = (flow: DataFlow | null, station: number): string =>
  named(`Station ${station + 1} of the flow`, flow?.stations[station]?.name ?? "");

/** "station 2, “Read the config”", with the comma that closes the name when more follows. */
const stationAt = (flow: DataFlow | null, station: number, more: boolean): string => {
  const name = flow?.stations[station]?.name.trim() ?? "";
  if (name === "") return `station ${station + 1}`;
  return `station ${station + 1}, ${quoted(name)}${more ? "," : ""}`;
};

export const describeFlowProblem = (problem: DataFlowProblem, flow: DataFlow | null): string => {
  const station = stationNamed(flow, problem.station);
  switch (problem.kind) {
    case "unknown-file":
      return `${station} lists ${problem.path}, which this pull request doesn't change`;
    case "repeated-file":
      return `${station} lists ${problem.path}, which an earlier station or its own list already has`;
    case "unnamed":
      return `${station} has no name`;
    case "no-files":
      return `${station} lists none of the files this pull request changes`;
    case "too-many":
      return `${station} is past the 7 stations a flow can have`;
    case "unlinked":
      return `Nothing the code shows joins ${stationAt(flow, problem.station, true)} to ${stationAt(flow, problem.next, false)}: neither's files call, name or request the other's. Kept, with its arrow marked not checked`;
  }
};

/** A hunk reference the server read as the one it nearly names. */
export const describeReadAs = (
  where: string,
  { from, to }: { readonly from: string; readonly to: string },
  places: ReadonlyMap<string, string>,
): string =>
  `${where} named ${from}, ${NOT_IN_PR}; read as ${places.get(to) ?? to}, the one hunk it nearly names`;

/** A ref of the run's guidance in the answer's prose, which the reviewer can't look up. */
export const describeRefTakenOut = (ref: string, path: string | null): string =>
  path === null
    ? `The answer's text named a preference by its ref, ${ref}: taken out`
    : `The answer's text named ${path} by its ref, ${ref}: replaced with the path`;

/** Why a finding's citation was dropped: a ref the block didn't have, or a commit its hunk doesn't. */
export type CitationDrop = "unknown-ref" | "not-on-hunk";

/** "Finding 2, “Undoes the double-charge fix”, cites h7, which isn't in the history of src/billing/charge.ts, lines 40–52" */
export const describeDroppedCitation = (
  index: number,
  draft: FindingDraft,
  ref: string,
  why: CitationDrop,
  hunks: ReadonlyMap<HunkId, Hunk>,
): string => {
  const finding = named(`Finding ${index + 1}`, draft.title);
  if (why === "unknown-ref") return `${finding} cites ${ref}, which the line history didn't have`;
  const hunk = hunkNamed(draft.lines.hunkId, hunks);
  const place = hunk === undefined ? draft.lines.hunkId : hunkPlace(hunk);
  return `${finding} cites ${ref}, which isn't in the line history of ${place}`;
};
