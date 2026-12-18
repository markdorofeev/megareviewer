import { describe, expect, it } from "vitest";
import type { HostError } from "../../domain/review/index.ts";
import {
  FakeGitHost,
  FakeHarnessSource,
  FakePullRequestHistory,
  FakePullRequestStatusSource,
  FakeReviewHistory,
  FakeReviewThreads,
  RecordingLogger,
  smallFeature,
  smallFeaturePublication,
  smallFeatureThreadList,
} from "../testing/index.ts";
import {
  retryingGitHost,
  retryingHarnessSource,
  retryingPullRequestHistory,
  retryingReviewHistory,
  retryingReviewThreads,
  retryingStatusSource,
} from "./index.ts";

const networkError: HostError = {
  kind: "network",
  message: "Can't reach GitHub: other side closed",
  retryAfterSeconds: null,
};

const setup = () => {
  const fake = new FakeGitHost({ host: "github", fixtures: [smallFeature] });
  const logger = new RecordingLogger();
  const delays: number[] = [];
  const host = retryingGitHost(fake, {
    logger,
    sleep: async (ms) => {
      delays.push(ms);
    },
  });
  return { fake, host, logger, delays };
};

const { ref } = smallFeature.pullRequest;

describe("retryingGitHost", () => {
  it("retries a network failure after 1 s, then 2 s, then 4 s", async () => {
    const { fake, host, delays } = setup();
    for (let i = 0; i < 3; i += 1) fake.failNext("getPullRequest", networkError);

    const result = await host.getPullRequest(ref);

    expect(result.ok).toBe(true);
    expect(delays).toEqual([1000, 2000, 4000]);
  });

  it("gives up after four attempts with the last network error", async () => {
    const { fake, host, delays } = setup();
    for (let i = 0; i < 4; i += 1) fake.failNext("currentUser", networkError);

    expect(await host.currentUser()).toEqual({ ok: false, error: networkError });
    expect(delays).toEqual([1000, 2000, 4000]);
  });

  it("logs each retry as info", async () => {
    const { fake, host, logger } = setup();
    fake.failNext("listPullRequests", networkError);

    await host.listPullRequests();

    expect(logger.entries.filter((entry) => entry.level === "info")).toEqual([
      expect.objectContaining({
        message: "Retrying the pull request list after a network error",
        fields: { host: "github", error: networkError.message, delayMs: 1000 },
      }),
    ]);
  });

  it("retries file reads", async () => {
    const { fake, host } = setup();
    fake.failNext("getFiles", networkError);
    const [path, content] = Object.entries(smallFeature.headFiles)[0] ?? [];
    const sha = smallFeature.pullRequest.headSha;

    const result = await host.getFiles(ref.repo, [{ sha, path: path ?? "" }]);

    expect(result).toEqual({ ok: true, value: [content] });
  });

  it("retries the lookup of opened PRs", async () => {
    const { fake, host } = setup();
    fake.failNext("getOpenPullRequests", networkError);

    const result = await host.getOpenPullRequests([ref]);

    expect(result.ok && result.value.map((summary) => summary.ref)).toEqual([ref]);
  });

  it.each([
    ["unauthorized", { kind: "unauthorized", message: "no", retryAfterSeconds: null }],
    ["rate-limited", { kind: "rate-limited", message: "slow down", retryAfterSeconds: 60 }],
    ["not-found", { kind: "not-found", message: "gone", retryAfterSeconds: null }],
  ] as const)("returns %s at once", async (_kind, error) => {
    const { fake, host, delays } = setup();
    fake.failNext("getPullRequest", error);

    expect(await host.getPullRequest(ref)).toEqual({ ok: false, error });
    expect(delays).toEqual([]);
  });

  it("never retries publishing, since a failed post may still have been posted", async () => {
    const { fake, host, delays } = setup();
    fake.failNext("publish", networkError);

    const result = await host.publish(ref, smallFeaturePublication, {
      headSha: smallFeature.pullRequest.headSha,
      alreadyPosted: new Set(),
      onPosted: async () => {},
    });

    expect(result).toEqual({ ok: false, error: networkError });
    expect(delays).toEqual([]);
  });

  it("keeps the wrapped host's kind", () => {
    expect(setup().host.host).toBe("github");
  });
});

describe("retryingReviewThreads", () => {
  const threadSetup = () => {
    const fake = new FakeReviewThreads({ host: "github" });
    fake.setThreads(ref, smallFeatureThreadList);
    const delays: number[] = [];
    const threads = retryingReviewThreads(fake, {
      logger: new RecordingLogger(),
      sleep: async (ms) => {
        delays.push(ms);
      },
    });
    return { fake, threads, delays };
  };

  it("retries reading threads after a network failure", async () => {
    const { fake, threads, delays } = threadSetup();
    fake.failNext("getThreads", networkError);
    expect((await threads.getThreads(ref)).ok).toBe(true);
    expect(delays).toEqual([1000]);
    expect(threads.host).toBe("github");
  });

  it("never retries a write", async () => {
    const { fake, threads, delays } = threadSetup();
    fake.failNext("reply", networkError);
    fake.failNext("setResolved", networkError);
    fake.failNext("comment", networkError);
    expect(await threads.reply(ref, "PRRT_cache", "x")).toEqual({ ok: false, error: networkError });
    expect(await threads.setResolved(ref, "PRRT_cache", true)).toEqual({
      ok: false,
      error: networkError,
    });
    expect(
      await threads.comment(ref, {
        path: "src/a.ts",
        side: "new" as const,
        line: 1,
        body: "x",
        headSha: "h",
      }),
    ).toEqual({
      ok: false,
      error: networkError,
    });
    expect(delays).toEqual([]);
    expect((await threads.reply(ref, "PRRT_cache", "x")).ok).toBe(true);
    expect((await threads.setResolved(ref, "PRRT_cache", true)).ok).toBe(true);
  });
});

describe("retryingStatusSource", () => {
  it("retries reading the status after a network failure, but not after a refusal", async () => {
    const fake = new FakePullRequestStatusSource({ host: "github" });
    const delays: number[] = [];
    const source = retryingStatusSource(fake, {
      logger: new RecordingLogger(),
      sleep: async (ms) => {
        delays.push(ms);
      },
    });
    fake.failNext(networkError);
    expect((await source.getStatus(ref, "abc")).ok).toBe(true);
    expect(delays).toEqual([1000]);
    expect(source.host).toBe("github");

    fake.failNext({ kind: "forbidden", message: "no", retryAfterSeconds: null });
    expect((await source.getStatus(ref, "abc")).ok).toBe(false);
    expect(delays).toEqual([1000]);
  });
});

describe("retryingPullRequestHistory", () => {
  it("retries both reads after a network failure, but not after a refusal", async () => {
    const fake = new FakePullRequestHistory({ host: "github" });
    fake.setLastReview(ref, null);
    fake.setDiff(ref, "b".repeat(40), "diff");
    const delays: number[] = [];
    const history = retryingPullRequestHistory(fake, {
      logger: new RecordingLogger(),
      sleep: async (ms) => {
        delays.push(ms);
      },
    });
    const range = { base: "a".repeat(40), head: "b".repeat(40) };
    fake.failNext(networkError);
    expect(await history.lastReview(ref)).toEqual({ ok: true, value: null });
    fake.failNext(networkError);
    expect(await history.diffAt(ref, range)).toEqual({ ok: true, value: "diff" });
    expect(delays).toEqual([1000, 1000]);
    const refused = { kind: "forbidden", message: "no", retryAfterSeconds: null } as const;
    fake.failNext(refused);
    expect(await history.lastReview(ref)).toEqual({ ok: false, error: refused });
  });
});

describe("retryingReviewHistory", () => {
  it("retries reading past comments after a network failure, but not after a refusal", async () => {
    const comment = {
      pullRequest: ref,
      path: "src/a.ts",
      body: "Check the owner here.",
      at: "2026-01-05T10:00:00Z",
    };
    const fake = new FakeReviewHistory({ host: "github", comments: [comment] });
    const logger = new RecordingLogger();
    const delays: number[] = [];
    const history = retryingReviewHistory(fake, {
      logger,
      sleep: async (ms) => {
        delays.push(ms);
      },
    });
    const asked = { repo: ref.repo, pullRequests: 30 };

    fake.failWith(networkError);
    expect(await history.getReviewerComments(ref.repo, { pullRequests: 30 })).toEqual({
      ok: true,
      value: { comments: [comment], pullRequests: 1 },
    });
    expect(delays).toEqual([1000]);
    expect(fake.calls).toEqual([asked, asked]);
    expect(logger.entries.filter((entry) => entry.level === "info")).toEqual([
      expect.objectContaining({
        message: "Retrying the reviewer's past comments after a network error",
      }),
    ]);
    expect(history.host).toBe("github");

    const refused: HostError = { kind: "forbidden", message: "no", retryAfterSeconds: null };
    fake.failWith(refused);
    expect(await history.getReviewerComments(ref.repo, { pullRequests: 30 })).toEqual({
      ok: false,
      error: refused,
    });
    expect(delays).toEqual([1000]);
  });
});

describe("retryingHarnessSource", () => {
  it("retries each read after a network failure, but not after a refusal", async () => {
    const fake = new FakeHarnessSource({ host: "github" });
    const sha = "a".repeat(40);
    fake.setFiles(ref.repo, sha, { "CLAUDE.md": "Name the test." });
    const logger = new RecordingLogger();
    const delays: number[] = [];
    const source = retryingHarnessSource(fake, {
      logger,
      sleep: async (ms) => {
        delays.push(ms);
      },
    });

    for (const method of ["listFiles", "readFiles", "changedPaths"] as const) {
      fake.failNext(method, networkError);
    }
    const listed = await source.listFiles(ref.repo, sha);
    expect(listed.ok && [...(listed.value?.keys() ?? [])]).toEqual(["CLAUDE.md"]);
    expect(await source.readFiles(ref.repo, sha, ["CLAUDE.md"])).toMatchObject({
      ok: true,
      value: [{ kind: "text", content: "Name the test." }],
    });
    expect(await source.changedPaths(ref.repo, sha, sha)).toEqual({ ok: true, value: [] });
    expect(delays).toEqual([1000, 1000, 1000]);
    expect(logger.entries.map((entry) => entry.message)).toEqual([
      "Retrying the files at a commit after a network error",
      "Retrying 1 files after a network error",
      "Retrying the changed files after a network error",
    ]);
    expect(source.host).toBe("github");

    fake.failNext("listFiles", { kind: "rate-limited", message: "no", retryAfterSeconds: 60 });
    expect((await source.listFiles(ref.repo, sha)).ok).toBe(false);
    expect(delays).toHaveLength(3);
  });
});
