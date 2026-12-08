import { z } from "zod";
import type { KeptInput } from "../../application/ports/index.ts";
import {
  CallGraphHint,
  FileStatus,
  Hunk,
  HunkId,
  MechanicalProof,
  UnchangedUse,
} from "../../domain/diff/index.ts";
import { InputLineHistory } from "../../domain/history/index.ts";
import {
  Commit,
  GuidanceRef,
  HarnessHeading,
  PreferenceKind,
  Ticket,
} from "../../domain/review/index.ts";

/**
 * A run's input as `input.json` holds it: the harness's contents as pairs, since a map has no JSON.
 * Parsed at the edge, as any file megareviewer didn't just make.
 */
const StoredKeptInput = z.object({
  tour: z.boolean(),
  reads: z.boolean(),
  /** Absent on an input kept before code search. */
  search: z.boolean().default(false),
  input: z.object({
    pullRequest: z.object({
      title: z.string(),
      description: z.string(),
      sourceBranch: z.string(),
      targetBranch: z.string(),
      commits: z.array(Commit),
      url: z.string(),
    }),
    tickets: z.array(Ticket),
    files: z.array(
      z.object({
        path: z.string(),
        oldPath: z.string().nullable(),
        status: FileStatus,
        language: z.string().nullable(),
        mechanical: z.boolean(),
        hunks: z.array(Hunk),
        mechanicalHunks: z.array(
          z.object({
            hunkId: HunkId,
            proof: MechanicalProof,
            additions: z.number().int().nonnegative(),
            deletions: z.number().int().nonnegative(),
          }),
        ),
        headContent: z.string().nullable(),
      }),
    ),
    callGraph: z.array(CallGraphHint),
    unchangedCallers: z.array(
      z.object({
        symbol: z.string(),
        hunkId: HunkId,
        uses: z.array(UnchangedUse),
        more: z.number().int().nonnegative(),
      }),
    ),
    guidance: z.object({
      preferences: z.array(
        z.object({
          ref: GuidanceRef,
          kind: PreferenceKind,
          text: z.string(),
          scope: z.enum(["global", "repo"]),
        }),
      ),
      guidelines: z.array(
        z.object({
          ref: GuidanceRef,
          path: z.string(),
          linkedFrom: z.string().nullable(),
          content: z.string(),
        }),
      ),
    }),
    harness: z
      .object({
        files: z.array(
          z.object({
            ref: GuidanceRef,
            path: z.string(),
            bytes: z.number().int().nonnegative(),
            lines: z.number().int().nonnegative(),
            linkedFrom: z.string().nullable(),
            headings: z.array(HarnessHeading),
          }),
        ),
        contents: z.array(z.tuple([z.string(), z.string()])),
      })
      .nullable(),
    // An input kept before line history has none.
    lineHistory: InputLineHistory.nullable().default(null),
  }),
});

export const keptInputJson = (kept: KeptInput): string => {
  const { harness } = kept.input;
  return JSON.stringify({
    ...kept,
    input: {
      ...kept.input,
      harness: harness === null ? null : { ...harness, contents: [...harness.contents] },
    },
  });
};

/** The kept input, or null when the text isn't one: a file from another version, or cut short. */
export const parseKeptInput = (text: string): KeptInput | null => {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = StoredKeptInput.safeParse(json);
  if (!parsed.success) return null;
  const { harness } = parsed.data.input;
  return {
    ...parsed.data,
    input: {
      ...parsed.data.input,
      harness: harness === null ? null : { ...harness, contents: new Map(harness.contents) },
    },
  };
};
