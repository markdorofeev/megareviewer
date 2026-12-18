import type { CheckoutDiffs } from "../../application/ports/index.ts";
import { err, ok } from "../../domain/shared/index.ts";
import { type RunGit, runGit } from "./run-git.ts";

/** Only whole SHAs reach git, so nothing passed can read as an option. */
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/**
 * A PR's diff from a repository on this machine: `git diff base...head`, from the commits' merge
 * base, as hosts show a PR. The repository's own diff settings are overridden so the hunks are the
 * ones a host gives. It needs both commits and the history between them, and never fetches:
 * megareviewer's own copies hold one commit each, so it's the reviewer's clones that answer.
 */
export const createGitCheckoutDiffs = (options: { readonly run?: RunGit } = {}): CheckoutDiffs => {
  const run = options.run ?? runGit;
  return {
    async diffAt(dir, { base, head }) {
      if (!SHA.test(base) || !SHA.test(head)) {
        return err({ kind: "failed", message: "Not a commit SHA" });
      }
      for (const sha of [base, head]) {
        if ((await run(dir, ["cat-file", "-e", `${sha}^{commit}`])).code !== 0) {
          return err({ kind: "missing-commit", message: `${dir} doesn't have commit ${sha}` });
        }
      }
      const diff = await run(dir, [
        "-c",
        "core.quotePath=true",
        "diff",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        "--no-relative",
        "--find-renames",
        "--unified=3",
        "--diff-algorithm=myers",
        "--src-prefix=a/",
        "--dst-prefix=b/",
        `${base}...${head}`,
        "--",
      ]);
      if (diff.code === 0) return ok(diff.stdout.toString("utf8"));
      // A shallow copy has both commits and not the history between them.
      return /no merge base|symmetric difference/i.test(diff.stderr)
        ? err({ kind: "missing-commit", message: diff.stderr.split("\n")[0] ?? diff.stderr })
        : err({ kind: "failed", message: diff.stderr || "git diff failed" });
    },
  };
};
