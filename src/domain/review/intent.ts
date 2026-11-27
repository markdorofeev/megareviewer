import { z } from "zod";
import { HunkId } from "../diff/index.ts";
import { HttpUrl } from "./primitives.ts";
import { knownHunkId, nearHunkId } from "./validation.ts";

export const Ticket = z
  .object({
    key: z.string().min(1),
    url: HttpUrl,
    summary: z.string(),
    description: z.string(),
    type: z.string(),
    status: z.string(),
  })
  .readonly();
export type Ticket = z.infer<typeof Ticket>;

export const IntentSourceKind = z.enum(["description", "ticket", "commits", "branch"]);
export type IntentSourceKind = z.infer<typeof IntentSourceKind>;

export const StatedIntent = z
  .object({
    summary: z.string(),
    sources: z
      .array(
        z
          .object({
            kind: IntentSourceKind,
            /** The ticket key for a ticket source, otherwise null. */
            ref: z.string().nullable(),
          })
          .readonly(),
      )
      .readonly(),
  })
  .readonly();
export type StatedIntent = z.infer<typeof StatedIntent>;

export const InferredIntent = z
  .object({
    summary: z.string(),
    behaviorChanges: z.array(z.string()).readonly(),
  })
  .readonly();
export type InferredIntent = z.infer<typeof InferredIntent>;

export const IntentMismatchKind = z.enum(["unrequested", "missing", "contradicts"]);
export type IntentMismatchKind = z.infer<typeof IntentMismatchKind>;

export const IntentMismatch = z
  .object({
    kind: IntentMismatchKind,
    description: z.string(),
    hunkIds: z.array(HunkId).readonly(),
  })
  .readonly();
export type IntentMismatch = z.infer<typeof IntentMismatch>;

export const Intent = z
  .object({
    /** null when there's no description, no tickets and no meaningful commit messages. */
    stated: StatedIntent.nullable(),
    inferred: InferredIntent,
    mismatches: z.array(IntentMismatch).readonly(),
  })
  .readonly();
export type Intent = z.infer<typeof Intent>;

/** A mismatch as the model writes it: its hunks are any strings until they're resolved. */
export const IntentMismatchDraft = z
  .object({
    kind: IntentMismatchKind,
    description: z.string(),
    hunkIds: z.array(z.string()).readonly(),
  })
  .readonly();
export type IntentMismatchDraft = z.infer<typeof IntentMismatchDraft>;

/** The intent as the model writes it, checked only for what the sent schema says. */
export const IntentDraft = z
  .object({
    stated: StatedIntent.nullable(),
    inferred: InferredIntent,
    mismatches: z.array(IntentMismatchDraft).readonly(),
  })
  .readonly();
export type IntentDraft = z.infer<typeof IntentDraft>;

/** The intent with each mismatch on the analysis's hunks, any other reference left out. */
export const intentOf = (draft: IntentDraft, known: ReadonlySet<HunkId>): Intent => ({
  ...draft,
  mismatches: draft.mismatches.map((mismatch) => ({
    ...mismatch,
    hunkIds: mismatch.hunkIds.flatMap((id) => knownHunkId(id, known) ?? []),
  })),
});

/** A mismatch's hunk reference the server read as the hunk it nearly names. */
export interface MendedMismatch {
  readonly mismatch: number;
  readonly from: string;
  readonly to: HunkId;
}

/** The intent with each reference to no hunk of the analysis put on the one it nearly names. */
export const mendMismatchHunks = (
  draft: IntentDraft,
  known: ReadonlySet<HunkId>,
): { readonly intent: IntentDraft; readonly mended: MendedMismatch[] } => {
  const mended: MendedMismatch[] = [];
  const mismatches = draft.mismatches.map((mismatch, index) => ({
    ...mismatch,
    hunkIds: mismatch.hunkIds.map((id) => {
      if (knownHunkId(id, known) !== null) return id;
      const to = nearHunkId(id, known);
      if (to === null) return id;
      mended.push({ mismatch: index, from: id, to });
      return to;
    }),
  }));
  return { intent: { ...draft, mismatches }, mended };
};
