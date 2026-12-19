// The real-PR fix check cases: patch series the git project reviewed on its mailing list, sent
// through GitGitGadget, whose v1 is the head at the reviewer's last review and whose v2 is the
// head now. Each case is data: the repository, the three commits, and the reviewer's threads with
// their labels and why. The files are read from a clone, never copied here.

import { readdirSync, readFileSync } from "node:fs";
import { z } from "zod";
import { FixVerdict } from "../../../src/domain/review/index.ts";

export const RealComment = z.object({
  author: z.enum(["reviewer", "author"]),
  name: z.string(),
  body: z.string(),
});

export const RealThread = z.object({
  name: z.string(),
  reviewer: z.string(),
  path: z.string(),
  /** The thread's last line at the reviewed head, as the reviewer commented on it. */
  lineThen: z.number().int().positive(),
  startLineThen: z.number().int().positive().nullable(),
  /** The text of that line, so a wrong number fails loudly. */
  lineTextThen: z.string(),
  comments: z.array(RealComment).min(1),
  /** Any of these is right. */
  accepts: z.array(FixVerdict).min(1),
  /** Why the label is right, citing the lines. */
  reason: z.string(),
  /** The mailing list's commits for the emails the thread was read from. */
  emails: z.array(z.string()),
});

export const RealSeries = z.object({
  slug: z.string(),
  /** GitGitGadget's tag prefix: `<series>-v1` is the reviewed head, `<series>-v2` the head now. */
  series: z.string(),
  repository: z.string().default("https://github.com/gitgitgadget/git"),
  author: z.string(),
  base: z.string().length(40),
  reviewed: z.string().length(40),
  now: z.string().length(40),
  /** The base the head now is on: v2 can be rebased. */
  baseNow: z.string().length(40),
  title: z.string(),
  threads: z.array(RealThread).min(1),
});
export type RealSeries = z.infer<typeof RealSeries>;
export type RealThread = z.infer<typeof RealThread>;

const folder = new URL("./cases/", import.meta.url);

export const realSeries: readonly RealSeries[] = readdirSync(folder)
  .filter((file) => file.endsWith(".json"))
  .sort()
  .map((file) => RealSeries.parse(JSON.parse(readFileSync(new URL(file, folder), "utf8"))));
