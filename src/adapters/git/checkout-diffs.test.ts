import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parseUnifiedDiff } from "../../domain/diff/index.ts";
import { createGitCheckoutDiffs } from "./checkout-diffs.ts";

const made: string[] = [];
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const git = (dir: string, ...args: string[]): string =>
  execFileSync("git", ["-C", dir, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
    },
  }).trim();

/** main gets a commit after the PR's branch left it, which the PR's diff mustn't show. */
const repository = () => {
  const dir = mkdtempSync(join(tmpdir(), "megareviewer-diffs-"));
  made.push(dir);
  git(dir, "init", "-q", "-b", "main");
  writeFileSync(join(dir, "a.ts"), "one\ntwo\nthree\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "Start");
  git(dir, "checkout", "-q", "-b", "feature");
  writeFileSync(join(dir, "a.ts"), "one\n2\nthree\n");
  git(dir, "commit", "-q", "-am", "Change two");
  const head = git(dir, "rev-parse", "HEAD");
  git(dir, "checkout", "-q", "main");
  writeFileSync(join(dir, "b.ts"), "main only\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "Move main on");
  // A setting of the reviewer's that would change the hunks.
  git(dir, "config", "diff.context", "0");
  return { dir, base: git(dir, "rev-parse", "HEAD"), head };
};

describe("createGitCheckoutDiffs", () => {
  it("reads the PR's diff from the merge base, as a host shows it", async () => {
    const { dir, base, head } = repository();
    const result = await createGitCheckoutDiffs().diffAt(dir, { base, head });
    if (!result.ok) throw new Error(result.error.message);
    const files = parseUnifiedDiff(result.value);
    if (!files.ok) throw new Error(files.error.message);
    expect(files.value.map((file) => file.path)).toEqual(["a.ts"]);
    expect(files.value[0]?.hunks[0]?.lines.map((line) => line.text)).toEqual([
      "one",
      "two",
      "2",
      "three",
    ]);
  });

  it("answers missing-commit for a commit the repository hasn't", async () => {
    const { dir, base } = repository();
    const result = await createGitCheckoutDiffs().diffAt(dir, { base, head: "9".repeat(40) });
    expect(!result.ok && result.error.kind).toBe("missing-commit");
  });

  it("runs nothing for what isn't a SHA", async () => {
    const result = await createGitCheckoutDiffs({
      run: () => {
        throw new Error("ran git");
      },
    }).diffAt("/x", { base: "--output=/tmp/x", head: "a".repeat(40) });
    expect(!result.ok && result.error.kind).toBe("failed");
  });
});
