import {
  type AnalysisId,
  hitsToGive,
  QUERIES_PER_ASK,
  type RepoRef,
  type RunCodeSearch,
  type Searched,
  searchKeyOf,
} from "../../domain/review/index.ts";
import type { AnalysisModel, SearchCode } from "../ports/index.ts";
import type { AppDeps } from "./deps.ts";
import { flagOn } from "./feature-flags.ts";

/** What a run can search: null with the flag off, when nothing of delphi-code is asked. */
export const runCodeSearch = async (
  deps: Pick<AppDeps, "featureFlags" | "codeSearch" | "logger">,
  repo: RepoRef,
  analysisId: AnalysisId,
): Promise<RunCodeSearch | null> => {
  if (!(await flagOn(deps, "code-search"))) return null;
  const own = searchKeyOf(repo);
  const listed = await deps.codeSearch.available(new AbortController().signal);
  const state: RunCodeSearch = listed.ok
    ? {
        status: listed.value.some((key) => key.toLowerCase() !== own) ? "on" : "nothing-else",
        repositories: listed.value.filter((key) => key.toLowerCase() !== own).length,
      }
    : {
        status: listed.error.kind === "not-installed" ? "not-installed" : "no-answer",
        repositories: 0,
      };
  deps.logger.info(state.status === "on" ? "Code search is on" : "Code search is off", {
    analysisId,
    status: state.status,
    repositories: state.repositories,
    ...(listed.ok ? {} : { message: listed.error.message }),
  });
  return state;
};

/** Whether a run searched or could have: what a question about one of its points sends again. */
export const ranWithSearch = ({ codeSearch }: { readonly codeSearch: RunCodeSearch | null }) =>
  codeSearch?.status === "on";

/**
 * Runs an ask's queries, at most `QUERIES_PER_ASK`, through the port, each given what `hitsToGive`
 * keeps. A query that fails is given with its error and no hits: the pass answers on what it has.
 * The log has a line per search, never its text or a hit's.
 */
export const searchCode =
  (
    deps: Pick<AppDeps, "codeSearch" | "clock" | "logger">,
    repo: RepoRef,
    analysisId: AnalysisId,
    run: string,
  ): SearchCode =>
  (queries) =>
    Promise.all(
      queries.slice(0, QUERIES_PER_ASK).map(async (query): Promise<Searched> => {
        const startedAt = Date.parse(deps.clock.now());
        const found = await deps.codeSearch.search(query, new AbortController().signal);
        const durationMs = Math.max(0, Date.parse(deps.clock.now()) - startedAt);
        const given = found.ok ? hitsToGive(found.value, searchKeyOf(repo)) : null;
        const searched: Searched = {
          query,
          hits: given?.hits ?? [],
          dropped: given?.dropped ?? 0,
          durationMs,
          error: found.ok ? null : found.error.message,
        };
        const fields = {
          analysisId,
          run,
          queryLength: query.length,
          kept: searched.hits.length,
          dropped: searched.dropped,
          durationMs,
        };
        if (found.ok) deps.logger.info("Searched code", fields);
        else deps.logger.warn("A code search failed", { ...fields, kind: found.error.kind });
        return searched;
      }),
    );

/**
 * The model with every pass told the run can search, so they all send the union with the variant
 * that asks and share one cache, its findings pass given `search`, and its size checked with room
 * for what that pass can be given.
 */
export const askingWithSearch = (model: AnalysisModel, search: SearchCode): AnalysisModel => ({
  version: model.version,
  readsHarness: model.readsHarness,
  checkSize: (input, options) => model.checkSize(input, { ...options, codeSearch: true }),
  intent: (input, options) => model.intent(input, { ...options, codeSearch: true }),
  findings: (input, options) =>
    model.findings(input, {
      ...options,
      codeSearch: true,
      // A retry and a call run again without search pass their own.
      ...(options?.search === undefined ? { search } : {}),
    }),
  steps: (input, options) => model.steps(input, { ...options, codeSearch: true }),
});
