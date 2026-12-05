import type { AnalysisInput, FindingDraft } from "../../../application/ports/index.ts";
import { historyRef, type InputLineHistory } from "../../../domain/history/index.ts";

/**
 * The findings with each ref they cite turned into the commit the block gave it, so refs go no
 * further than the adapter. A ref the block didn't have stays as the model wrote it, for the
 * checks to drop and say so; a run given no history has its citations dropped here.
 */
export const citedCommits = (
  findings: readonly FindingDraft[],
  history: InputLineHistory | null,
): FindingDraft[] => {
  const block = history?.given === true ? history.block : null;
  const commits = new Map(
    (block?.pastChanges ?? []).map((change, index) => [historyRef(index), change.commit]),
  );
  return findings.map((finding) => {
    const { history: refs, ...rest } = finding;
    if (block === null || refs === undefined) return rest;
    return { ...rest, history: refs.map((ref) => commits.get(ref.trim()) ?? ref) };
  });
};

/** Whether the run was given line history, which its prompt and schema then say. */
export const givesHistory = (input: Pick<AnalysisInput, "lineHistory">): boolean =>
  input.lineHistory?.given === true;
