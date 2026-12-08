import { z } from "zod";
import type { RepoRef } from "./pull-request.ts";

/** How many times a findings pass can ask before it must answer. */
export const MAX_SEARCH_ASKS = 2;
export const QUERIES_PER_ASK = 3;
/** What delphi-code is asked for a query, so that hits are left once the PR's own are dropped. */
export const RESULTS_PER_QUERY = 20;
export const HITS_PER_QUERY = 3;
/** A hit longer than this is cut at a line end. */
export const HIT_BYTES = 1_200;
/** A query delphi-code hasn't answered by then fails, and the pass answers without it. */
export const SEARCH_TIMEOUT_MS = 10_000;

/** Lines of a file in another repository that a code search returned. */
export const SearchHit = z
  .object({
    /** delphi-code's key: "github.com/microservices-demo/orders". */
    repository: z.string().min(1),
    path: z.string().min(1),
    fromLine: z.number().int().positive(),
    toLine: z.number().int().positive(),
    text: z.string(),
  })
  .readonly();
export type SearchHit = z.infer<typeof SearchHit>;

/** A hit as a pass is given it: `cut` when it was longer than `HIT_BYTES`. */
export interface GivenHit extends SearchHit {
  readonly cut: boolean;
}

/** One query a pass asked for, with the hits it's given or why it has none. */
export interface Searched {
  readonly query: string;
  readonly hits: readonly GivenHit[];
  /** How many of delphi-code's results the filter dropped. */
  readonly dropped: number;
  readonly durationMs: number;
  /** delphi-code's refusal, a timeout or a child that died, in words; null when it answered. */
  readonly error: string | null;
}

/** A search as a model call keeps it: the hits by place, never their text. */
export const KeptSearch = z
  .object({
    query: z.string(),
    hits: z
      .array(
        z
          .object({
            repository: z.string(),
            path: z.string(),
            fromLine: z.number().int().positive(),
            toLine: z.number().int().positive(),
            bytes: z.number().int().nonnegative(),
            cut: z.boolean(),
          })
          .readonly(),
      )
      .readonly(),
    durationMs: z.number().int().nonnegative(),
    error: z.string().nullable(),
  })
  .readonly();
export type KeptSearch = z.infer<typeof KeptSearch>;

const encoder = new TextEncoder();
const bytesOf = (text: string): number => encoder.encode(text).length;

export const keptSearch = ({ query, hits, durationMs, error }: Searched): KeptSearch => ({
  query,
  hits: hits.map(({ repository, path, fromLine, toLine, text, cut }) => ({
    repository,
    path,
    fromLine,
    toLine,
    bytes: bytesOf(text),
    cut,
  })),
  durationMs,
  error,
});

/** The key delphi-code indexes a host's repository under. */
export const searchKeyOf = ({ host, owner, repo }: RepoRef): string =>
  `${host === "github" ? "github.com" : "bitbucket.org"}/${owner}/${repo}`.toLowerCase();

/** Cut at the last line end that fits; a first line longer than that is cut inside it. */
const cutHit = (hit: SearchHit): GivenHit => {
  if (bytesOf(hit.text) <= HIT_BYTES) return { ...hit, cut: false };
  const lines = hit.text.split("\n");
  const kept: string[] = [];
  let bytes = 0;
  for (const line of lines) {
    const more = bytesOf(line) + (kept.length === 0 ? 0 : 1);
    if (bytes + more > HIT_BYTES) break;
    kept.push(line);
    bytes += more;
  }
  if (kept.length === 0) {
    const first = lines[0] ?? "";
    let end = Math.min(first.length, HIT_BYTES);
    while (bytesOf(first.slice(0, end)) > HIT_BYTES) end -= 1;
    // A surrogate pair split in two would be an unpaired half.
    if (end > 0 && /[\uD800-\uDBFF]/.test(first.charAt(end - 1))) end -= 1;
    return { ...hit, text: first.slice(0, end), toLine: hit.fromLine, cut: true };
  }
  return {
    ...hit,
    text: kept.join("\n"),
    toLine: Math.min(hit.toLine, hit.fromLine + kept.length - 1),
    cut: true,
  };
};

const sameText = (text: string): string => text.replace(/\s+/g, " ").trim();

/**
 * The hits a pass is given of one query's results, in delphi-code's order: none of the PR's own
 * repository, text that several results have word for word once, and the first `HITS_PER_QUERY`
 * left, each cut to `HIT_BYTES`. The same LICENSE in every repository outranked the consumer on a
 * two-word query.
 */
export const hitsToGive = (
  hits: readonly SearchHit[],
  ownRepository: string,
): { readonly hits: readonly GivenHit[]; readonly dropped: number } => {
  const seen = new Set<string>();
  const outside = hits.filter((hit) => {
    if (hit.repository.toLowerCase() === ownRepository.toLowerCase()) return false;
    const text = sameText(hit.text);
    if (seen.has(text)) return false;
    seen.add(text);
    return true;
  });
  const given = outside.slice(0, HITS_PER_QUERY).map(cutHit);
  return { hits: given, dropped: hits.length - given.length };
};

/** Whether the run can search: the flag is on and delphi-code indexes another repository. */
export const CodeSearchStatus = z.enum(["on", "not-installed", "no-answer", "nothing-else"]);
export type CodeSearchStatus = z.infer<typeof CodeSearchStatus>;

/** What a run with the flag on had to search, kept on the analysis; null with the flag off. */
export const RunCodeSearch = z
  .object({
    status: CodeSearchStatus,
    /** The other repositories it could search. */
    repositories: z.number().int().nonnegative(),
  })
  .readonly();
export type RunCodeSearch = z.infer<typeof RunCodeSearch>;
