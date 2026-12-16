import type { PullRequest } from "../../../domain/review/index.ts";
import { smallFeature } from "./small-feature.ts";

const RECEIPTS = "src/services/receipts.ts";
const NOTE = "// Receipts are plain text.";
const OLD_TTL = "const RECEIPT_TTL_MS = 60 * 60 * 1000;";
const NEW_TTL = "const RECEIPT_TTL_MS = 30 * 60 * 1000;";

const { pullRequest, headFiles } = smallFeature;
const headSha = "5".repeat(40);

/**
 * small-feature after its author pushed again: receipts.ts has a line more at its top, so its code
 * is a line lower, and caches for half an hour.
 */
export const smallFeaturePushed: Pick<PullRequest, "headSha" | "commits" | "diff"> & {
  readonly headFiles: Readonly<Record<string, string>>;
} = {
  headSha,
  commits: [
    ...pullRequest.commits,
    { sha: headSha, message: "Cache receipts for half an hour", author: "Dana Kim" },
  ],
  diff: pullRequest.diff
    .replace("@@ -0,0 +1,20 @@\n", `@@ -0,0 +1,21 @@\n+${NOTE}\n`)
    .replace(OLD_TTL, NEW_TTL),
  headFiles: {
    ...headFiles,
    [RECEIPTS]: `${NOTE}\n${headFiles[RECEIPTS]?.replace(OLD_TTL, NEW_TTL) ?? ""}`,
  },
};
