import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createGitLineHistory, parseBlame, parseIgnoreRevs } from "./line-history.ts";

const made: string[] = [];
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

let tick = 1_700_000_000;
const git = (dir: string, ...args: string[]): string => {
  tick += 60;
  return execFileSync("git", ["-C", dir, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
      GIT_AUTHOR_DATE: `@${tick} +0000`,
      GIT_COMMITTER_DATE: `@${tick} +0000`,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
    },
  }).trim();
};

const lines = (changes: Readonly<Record<number, string>> = {}) =>
  Array.from({ length: 10 }, (_, index) => changes[index + 1] ?? `line ${index + 1}`)
    .join("\n")
    .concat("\n");

/**
 * charge.ts: lines 4–5 from a merged PR #812 whose branch names PAY-41, lines 8–9 from a squashed
 * PR #901, line 2 re-indented and line 1 reformatted by a commit `.git-blame-ignore-revs` names.
 */
const history = () => {
  const dir = mkdtempSync(join(tmpdir(), "megareviewer-history-"));
  made.push(dir);
  const write = (content: string) => writeFileSync(join(dir, "charge.ts"), content);
  git(dir, "init", "-q", "-b", "main");
  write(lines());
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "Add the charge");
  const first = git(dir, "rev-parse", "HEAD");

  git(dir, "checkout", "-q", "-b", "PAY-41-idempotency");
  write(lines({ 4: "if (seen(key)) return;", 5: "remember(key);" }));
  git(dir, "commit", "-q", "-am", "PAY-41: Skip the charge when the key was seen");
  write(lines({ 4: "if (seen(key)) return;", 5: "remember(key); // PAY-41" }));
  git(dir, "commit", "-q", "-am", "Note the ticket");
  git(dir, "checkout", "-q", "main");
  git(
    dir,
    "merge",
    "-q",
    "--no-ff",
    "-m",
    "Merge pull request #812 from acme/PAY-41-idempotency",
    "PAY-41-idempotency",
  );
  const merge = git(dir, "rev-parse", "HEAD");

  const fixed = { 4: "if (seen(key)) return;", 5: "remember(key); // PAY-41" };
  write(lines({ ...fixed, 8: "retry(charge);", 9: "wait(timeout);" }));
  git(dir, "commit", "-q", "-am", "Retry failed charges on gateway timeout (#901)");
  const squash = git(dir, "rev-parse", "HEAD");

  const retried = { ...fixed, 8: "retry(charge);", 9: "wait(timeout);" };
  write(lines({ ...retried, 2: "    line 2" }));
  git(dir, "commit", "-q", "-am", "Indent line 2");
  write(lines({ ...retried, 1: "line  1", 2: "    line 2" }));
  git(dir, "commit", "-q", "-am", "Reformat");
  const reformat = git(dir, "rev-parse", "HEAD");
  writeFileSync(join(dir, ".git-blame-ignore-revs"), `# formatting\n${reformat}\n`);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "Ignore the reformat in blame");
  return { dir, base: git(dir, "rev-parse", "HEAD"), first, merge, squash };
};

describe("createGitLineHistory", () => {
  let repo: ReturnType<typeof history>;
  beforeAll(() => {
    repo = history();
  });
  const open = (dir = repo.dir, signal = new AbortController().signal) =>
    createGitLineHistory().at(dir, signal);

  it("reads a full clone at a commit it has", async () => {
    expect(await open().check(repo.base)).toEqual({ ok: true, value: undefined });
  });

  it("refuses a commit the clone doesn't have, and a shallow clone", async () => {
    const missing = await open().check("0".repeat(40));
    expect(!missing.ok && missing.error.kind).toBe("missing-commit");
    const shallow = mkdtempSync(join(tmpdir(), "megareviewer-shallow-"));
    made.push(shallow);
    execFileSync("git", ["clone", "-q", "--depth", "1", `file://${repo.dir}`, shallow]);
    const refused = await open(shallow).check(repo.base);
    expect(!refused.ok && refused.error.kind).toBe("shallow");
    expect((await open().check("not-a-sha")).ok).toBe(false);
  });

  it("finds the commit the base branch took each line in, past whitespace and ignored revisions", async () => {
    const source = open();
    const found = await source.origins(repo.base, "charge.ts", [
      { first: 1, last: 2 },
      { first: 4, last: 5 },
      { first: 8, last: 9 },
    ]);
    expect(found).toEqual({
      ok: true,
      value: [
        { range: { first: 1, last: 2 }, commit: repo.first },
        { range: { first: 4, last: 5 }, commit: repo.merge },
        { range: { first: 8, last: 9 }, commit: repo.squash },
      ],
    });
    // The ignored revisions are read once, then blame.
    expect(source.processes()).toBe(2);
    expect(await source.origins(repo.base, "charge.ts", [])).toEqual({ ok: true, value: [] });
  });

  it("lists the base branch's last changes to the ranges, newest first", async () => {
    expect(await open().changes(repo.base, "charge.ts", [{ first: 4, last: 5 }], 20)).toEqual({
      ok: true,
      value: [repo.merge, repo.first],
    });
    expect(await open().changes(repo.base, "charge.ts", [{ first: 4, last: 5 }], 1)).toEqual({
      ok: true,
      value: [repo.merge],
    });
    expect(await open().changes(repo.base, "charge.ts", [], 20)).toEqual({ ok: true, value: [] });
  });

  it("describes a merge by its branch's first subject and a squash by its own", async () => {
    const source = open();
    const described = await source.describe([repo.merge, repo.squash, "nope"]);
    expect(described).toEqual({
      ok: true,
      value: [
        {
          commit: repo.merge,
          mergedAt: expect.stringMatching(/^20\d\d-/),
          pullRequest: 812,
          subject: "PAY-41: Skip the charge when the key was seen",
          ticketKeys: ["PAY-41"],
        },
        {
          commit: repo.squash,
          mergedAt: expect.stringMatching(/^20\d\d-/),
          pullRequest: 901,
          subject: "Retry failed charges on gateway timeout (#901)",
          ticketKeys: [],
        },
      ],
    });
    expect(source.processes()).toBe(2);
    expect(await source.describe([])).toEqual({ ok: true, value: [] });
  });

  it("says git failed, was stopped, or isn't there", async () => {
    const failed = await open().origins(repo.base, "gone.ts", [{ first: 1, last: 1 }]);
    expect(!failed.ok && failed.error.kind).toBe("failed");

    const stop = new AbortController();
    stop.abort();
    const stopped = await open(repo.dir, stop.signal).changes(
      repo.base,
      "charge.ts",
      [{ first: 1, last: 1 }],
      20,
    );
    expect(!stopped.ok && stopped.error.kind).toBe("stopped");

    const noGit = createGitLineHistory({
      run: async () => ({ code: null, stdout: Buffer.alloc(0), stderr: "git couldn't be started" }),
    }).at(repo.dir, new AbortController().signal);
    const missing = await noGit.check(repo.base);
    expect(!missing.ok && missing.error.kind).toBe("git-missing");
    const notStarted = await noGit.describe([repo.merge]);
    expect(!notStarted.ok && notStarted.error.kind).toBe("git-missing");
  });
});

describe("parseBlame", () => {
  it("joins adjacent lines of one commit and keeps others apart", () => {
    const a = "a".repeat(40);
    const b = "b".repeat(40);
    const out = [
      `${a} 1 1 2`,
      "author Test",
      "\tline 1",
      `${a} 2 2`,
      "\tline 2",
      `${b} 7 3 1`,
      "\tline 3",
      `${a} 9 5 1`,
      "\tline 5",
    ].join("\n");
    expect(parseBlame(out)).toEqual([
      { range: { first: 1, last: 2 }, commit: a },
      { range: { first: 3, last: 3 }, commit: b },
      { range: { first: 5, last: 5 }, commit: a },
    ]);
  });
});

describe("parseIgnoreRevs", () => {
  it("keeps the full commits, without comments", () => {
    const a = "a".repeat(40);
    expect(parseIgnoreRevs(`# formatting\n${a} # prettier\n\nabc123\n`)).toEqual([a]);
  });
});
