// The saved merge requests' shape, as label.ts reads them, and the labeled threads it writes.

import { z } from "zod";

export const Note = z.object({
  id: z.string(),
  body: z.string(),
  createdAt: z.string(),
  system: z.boolean(),
  author: z.object({ username: z.string(), bot: z.boolean() }).nullable(),
  position: z
    .object({
      positionType: z.string().nullable(),
      newLine: z.number().nullable(),
      oldLine: z.number().nullable(),
      newPath: z.string().nullable(),
      oldPath: z.string().nullable(),
      diffRefs: z.object({ baseSha: z.string(), headSha: z.string(), startSha: z.string() }),
    })
    .nullable(),
});
export type Note = z.infer<typeof Note>;

export const SavedMr = z.object({
  project: z.string(),
  iid: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  author: z.object({ username: z.string() }),
  diffRefs: z.object({ baseSha: z.string(), headSha: z.string(), startSha: z.string() }),
  diffStatsSummary: z.object({
    additions: z.number(),
    deletions: z.number(),
    fileCount: z.number(),
  }),
  approvedBy: z.object({ nodes: z.array(z.object({ username: z.string() })) }),
  commits: z.object({ nodes: z.array(z.object({ sha: z.string(), committedDate: z.string() })) }),
  discussions: z.array(
    z.object({
      id: z.string(),
      resolved: z.boolean(),
      resolvedAt: z.string().nullable(),
      resolvedBy: z.object({ username: z.string() }).nullable(),
      notes: z.object({ nodes: z.array(Note) }),
    }),
  ),
});

export const SignalLabel = z.enum(["addressed", "not-addressed", "explained", "unknown"]);
export type SignalLabel = z.infer<typeof SignalLabel>;

export const LabeledThread = z.object({
  /** `<project slug>!<iid>/<discussion hash>` */
  name: z.string(),
  project: z.string(),
  iid: z.string(),
  reviewer: z.string(),
  path: z.string(),
  side: z.enum(["new", "old"]),
  /** The thread's line at the reviewed head (new side) or the base (old side). */
  lineThen: z.number().int().positive(),
  /** True when lineThen is the line at the final head, to be mapped back to the reviewed head. */
  lineAtNow: z.boolean(),
  baseThen: z.string(),
  reviewed: z.string(),
  baseNow: z.string(),
  now: z.string(),
  comments: z.array(z.object({ reviewer: z.boolean(), name: z.string(), body: z.string() })),
  label: SignalLabel,
  /** What the people did that the label rests on. */
  signal: z.string(),
});
export type LabeledThread = z.infer<typeof LabeledThread>;

/** The reviewer saying a push didn't fix it. */
export const COMPLAINT =
  /\b(still|not (yet )?(fixed|addressed|resolved|done)|doesn't (seem to )?(fix|address)|didn't (fix|address)|same (issue|problem)|you missed|was missed|isn't (fixed|addressed))\b/i;
