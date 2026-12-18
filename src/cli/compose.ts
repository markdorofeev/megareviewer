import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { Hono } from "hono";
import {
  createBitbucketHarnessSource,
  createBitbucketHost,
  createBitbucketPullRequestHistory,
  createBitbucketReviewHistory,
  createBitbucketReviewThreads,
  createBitbucketStatusSource,
} from "../adapters/bitbucket/index.ts";
import { createDelphiCodeSearch, findDelphiCode } from "../adapters/delphi/index.ts";
import {
  type CloneSearch,
  createGitCheckoutDiffs,
  createGitCheckouts,
  createGitLineHistory,
  createRepositoryCopies,
  remotesFor,
} from "../adapters/git/index.ts";
import {
  createGitHubHarnessSource,
  createGitHubHost,
  createGitHubPullRequestHistory,
  createGitHubReviewHistory,
  createGitHubReviewThreads,
  createGitHubStatusSource,
} from "../adapters/github/index.ts";
import { createHttpApp } from "../adapters/http/index.ts";
import { createJiraTicketSource, createUnconfiguredTicketSource } from "../adapters/jira/index.ts";
import { createOpencodeServer, createRunClaude, createRunCodex } from "../adapters/model/index.ts";
import { openSqliteAnalysisStore, type SqliteAnalysisStore } from "../adapters/sqlite/index.ts";
import { createFileTranscriptStore } from "../adapters/transcripts/index.ts";
import { createTreeSitterCodeParser } from "../adapters/treesitter/index.ts";
import {
  createAnalysisEvents,
  createClarificationEvents,
  createFixCheckEvents,
} from "../application/events/index.ts";
import type {
  Clock,
  GitHost,
  HarnessSource,
  Logger,
  PullRequestHistory,
  PullRequestStatusSource,
  ReviewHistory,
  ReviewThreads,
  TicketSource,
} from "../application/ports/index.ts";
import {
  retryingGitHost,
  retryingHarnessSource,
  retryingPullRequestHistory,
  retryingReviewHistory,
  retryingReviewThreads,
  retryingStatusSource,
} from "../application/retries/index.ts";
import {
  type AppDeps,
  createUseCases,
  modelOptions,
  type UseCases,
} from "../application/use-cases/index.ts";
import type { HostKind, ModelOptions } from "../domain/review/index.ts";
import { err, ok, type Result } from "../domain/shared/index.ts";
import type { Config } from "./config.ts";
import { createModelCatalog } from "./model-access.ts";

export interface ComposeOptions {
  /** Holds the tree-sitter runtime, the grammars and their queries. */
  readonly grammarsDir: string;
  /** The built UI, or null when there is none (in development, Vite serves it). */
  readonly staticDir: string | null;
  /** Where unchanged callers are read from, when it's a checkout with the PR's head commit. */
  readonly checkoutDir: string;
  /** Finds clones of a PR's repository on this machine, or null when that's off. */
  readonly search: CloneSearch | null;
  /** Whether a commit no clone has is downloaded. */
  readonly download: boolean;
  readonly version: string;
  readonly logger: Logger;
}

export interface Composition {
  readonly useCases: UseCases;
  readonly sessionToken: string;
  /** The models "Request AI review" can run on, and the one a run without a choice uses. */
  modelOptions(): Promise<ModelOptions>;
  /** The HTTP app for a server listening on `port`, which its Host check needs. */
  app(port: number): Hono;
  /** Closes the database. Safe to call more than once. */
  close(): Promise<void>;
}

/** Where megareviewer's own copies of repositories are kept. */
export const copiesFolder = ({ home }: Pick<Config, "home">): string => join(home, "repos");

export const systemClock: Clock = {
  now: () => new Date().toISOString(),
  wait: (ms) =>
    new Promise((resolve) => {
      setTimeout(resolve, ms).unref();
    }),
};

/** 32 random bytes: the UI's tab gets it in its URL, nothing else on the machine knows it. */
export const newSessionToken = (): string => randomBytes(32).toString("base64url");

export const allowedHosts = (port: number): string[] => [`127.0.0.1:${port}`, `localhost:${port}`];

export const createHosts = (
  config: Pick<Config, "github" | "bitbucket">,
  options: { readonly version: string; readonly clock: Clock; readonly logger: Logger },
): Partial<Record<HostKind, GitHost>> => {
  const { github, bitbucket } = config;
  const { clock, logger } = options;
  const retrying = (host: GitHost) => retryingGitHost(host, { sleep, logger });
  return {
    ...(github !== null && {
      github: retrying(
        createGitHubHost({ token: github.token, version: options.version, clock, logger }),
      ),
    }),
    ...(bitbucket !== null && {
      bitbucket: retrying(createBitbucketHost({ ...bitbucket, clock, logger })),
    }),
  };
};

/** The conversation on PRs' code, for the configured hosts; reads retried as the hosts' are. */
export const createReviewThreads = (
  config: Pick<Config, "github" | "bitbucket">,
  options: { readonly version: string; readonly clock: Clock; readonly logger: Logger },
): Partial<Record<HostKind, ReviewThreads>> => {
  const { github, bitbucket } = config;
  const { clock, logger } = options;
  const retrying = (threads: ReviewThreads) => retryingReviewThreads(threads, { sleep, logger });
  return {
    ...(github !== null && {
      github: retrying(
        createGitHubReviewThreads({ token: github.token, version: options.version, clock, logger }),
      ),
    }),
    ...(bitbucket !== null && {
      bitbucket: retrying(
        createBitbucketReviewThreads({
          username: bitbucket.username,
          password: bitbucket.password,
          logger,
        }),
      ),
    }),
  };
};

/** Where PRs stand on the configured hosts; reads retried as the hosts' are. */
export const createStatusSources = (
  config: Pick<Config, "github" | "bitbucket">,
  options: { readonly version: string; readonly clock: Clock; readonly logger: Logger },
): Partial<Record<HostKind, PullRequestStatusSource>> => {
  const { github, bitbucket } = config;
  const { clock, logger } = options;
  const retrying = (source: PullRequestStatusSource) =>
    retryingStatusSource(source, { sleep, logger });
  return {
    ...(github !== null && {
      github: retrying(
        createGitHubStatusSource({ token: github.token, version: options.version, clock, logger }),
      ),
    }),
    ...(bitbucket !== null && {
      bitbucket: retrying(
        createBitbucketStatusSource({
          username: bitbucket.username,
          password: bitbucket.password,
          logger,
        }),
      ),
    }),
  };
};

/** The reviewer's last review and past diffs on the configured hosts; reads retried as the hosts' are. */
export const createPullRequestHistories = (
  config: Pick<Config, "github" | "bitbucket">,
  options: { readonly version: string; readonly clock: Clock; readonly logger: Logger },
): Partial<Record<HostKind, PullRequestHistory>> => {
  const { github, bitbucket } = config;
  const { clock, logger } = options;
  const retrying = (history: PullRequestHistory) =>
    retryingPullRequestHistory(history, { sleep, logger });
  return {
    ...(github !== null && {
      github: retrying(
        createGitHubPullRequestHistory({
          token: github.token,
          version: options.version,
          clock,
          logger,
        }),
      ),
    }),
    ...(bitbucket !== null && {
      bitbucket: retrying(
        createBitbucketPullRequestHistory({
          username: bitbucket.username,
          password: bitbucket.password,
          workspace: bitbucket.workspace,
          logger,
        }),
      ),
    }),
  };
};

/** The reviewer's past comments on the configured hosts; reads retried as the hosts' are. */
export const createReviewHistories = (
  config: Pick<Config, "github" | "bitbucket">,
  options: { readonly version: string; readonly clock: Clock; readonly logger: Logger },
): Partial<Record<HostKind, ReviewHistory>> => {
  const { github, bitbucket } = config;
  const { clock, logger } = options;
  const retrying = (history: ReviewHistory) => retryingReviewHistory(history, { sleep, logger });
  return {
    ...(github !== null && {
      github: retrying(
        createGitHubReviewHistory({ token: github.token, version: options.version, clock, logger }),
      ),
    }),
    ...(bitbucket !== null && {
      bitbucket: retrying(
        createBitbucketReviewHistory({
          username: bitbucket.username,
          password: bitbucket.password,
          workspace: bitbucket.workspace,
          logger,
        }),
      ),
    }),
  };
};

/** The configured hosts a repository's harness can be read from; reads retried as the hosts' are. */
export const createHarnessSources = (
  config: Pick<Config, "github" | "bitbucket">,
  options: { readonly version: string; readonly clock: Clock; readonly logger: Logger },
): Partial<Record<HostKind, HarnessSource>> => {
  const { github, bitbucket } = config;
  const { clock, logger } = options;
  const retrying = (source: HarnessSource) => retryingHarnessSource(source, { sleep, logger });
  return {
    ...(github !== null && {
      github: retrying(
        createGitHubHarnessSource({ token: github.token, version: options.version, clock, logger }),
      ),
    }),
    ...(bitbucket !== null && {
      bitbucket: retrying(
        createBitbucketHarnessSource({
          username: bitbucket.username,
          password: bitbucket.password,
          logger,
        }),
      ),
    }),
  };
};

/** Where a repository's harness is read from: its host's source, if the host has one. */
export const harnessSourceIn =
  (sources: Partial<Record<HostKind, HarnessSource>>): AppDeps["harnessSource"] =>
  (repo) =>
    sources[repo.host] ?? null;

export const createTicketSource = (
  config: Pick<Config, "jira">,
  logger: Logger,
  clock: Clock = systemClock,
): TicketSource =>
  config.jira === null
    ? createUnconfiguredTicketSource()
    : createJiraTicketSource({ ...config.jira, clock, logger });

/** Everything after the adapters, shared by the real composition and fake mode. */
export const assemble = async (
  deps: Omit<AppDeps, "events" | "clarificationEvents" | "fixCheckEvents">,
  options: {
    readonly staticDir: string | null;
    readonly version: string;
    readonly sessionToken?: string;
    readonly close: () => Promise<void>;
  },
): Promise<Composition> => {
  const events = createAnalysisEvents();
  const clarificationEvents = createClarificationEvents();
  const fixCheckEvents = createFixCheckEvents();
  const useCases = createUseCases(
    { ...deps, events, clarificationEvents, fixCheckEvents },
    { version: options.version },
  );
  const interrupted = await useCases.recoverInterruptedAnalyses();
  if (interrupted > 0) {
    deps.logger.info("Marked analyses interrupted by an earlier exit as failed", {
      count: interrupted,
    });
  }
  const unanswered = await useCases.failInterruptedClarifications();
  if (unanswered > 0) {
    deps.logger.info("Marked questions an earlier exit left unanswered as failed", {
      count: unanswered,
    });
  }
  const unchecked = await useCases.failInterruptedFixChecks();
  if (unchecked > 0) {
    deps.logger.info("Marked fix checks an earlier exit left running as failed", {
      count: unchecked,
    });
  }
  await useCases.forgetOldCopies();
  await useCases.forgetOldTranscripts();
  const sessionToken = options.sessionToken ?? newSessionToken();
  return {
    useCases,
    sessionToken,
    modelOptions: () => modelOptions(deps),
    app: (port) =>
      createHttpApp({
        useCases,
        events,
        clarificationEvents,
        fixCheckEvents,
        sessionToken,
        allowedHosts: allowedHosts(port),
        staticDir: options.staticDir,
        logger: deps.logger,
      }),
    close: options.close,
  };
};

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Wires the real adapters into the use cases. The only place that knows them. Fails with a
 * message for the user when the home directory or the database can't be opened.
 */
export const compose = async (
  config: Config,
  options: ComposeOptions,
): Promise<Result<Composition, string>> => {
  const { logger } = options;
  const clock = systemClock;
  // Aborted on close, which kills the passes still running.
  const running = new AbortController();
  const models = createModelCatalog({
    runClaude: createRunClaude({ signal: running.signal }),
    runCodex: createRunCodex({ signal: running.signal }),
    opencodeServer: createOpencodeServer({ signal: running.signal }),
    logger,
  });
  try {
    mkdirSync(config.home, { recursive: true, mode: 0o700 });
  } catch (error) {
    return err(`Can't create ${config.home}: ${messageOf(error)}`);
  }

  const path = join(config.home, "db.sqlite");
  let store: SqliteAnalysisStore;
  try {
    store = openSqliteAnalysisStore({ path, clock, logger });
  } catch (error) {
    // A database from a newer megareviewer lands here, with a message saying to upgrade.
    return err(`Can't open the database at ${path}: ${messageOf(error)}`);
  }

  const codeSearch = createDelphiCodeSearch({
    command: findDelphiCode(homedir(), process.env.PATH) ?? "delphi-code",
    env: process.env,
    logger,
  });
  const copies = createRepositoryCopies({
    folder: copiesFolder(config),
    on: options.download,
    remoteFor: remotesFor(config),
    clock,
    logger,
    signal: running.signal,
  });
  try {
    return ok(
      await assemble(
        {
          hosts: createHosts(config, { version: options.version, clock, logger }),
          threads: createReviewThreads(config, { version: options.version, clock, logger }),
          statuses: createStatusSources(config, { version: options.version, clock, logger }),
          pullRequestHistory: createPullRequestHistories(config, {
            version: options.version,
            clock,
            logger,
          }),
          checkoutDiffs: createGitCheckoutDiffs(),
          tickets: createTicketSource(config, logger, clock),
          models,
          store,
          preferences: store,
          history: createReviewHistories(config, { version: options.version, clock, logger }),
          fileCache: store,
          featureFlags: store,
          lineHistory: createGitLineHistory(),
          lineHistoryStore: store,
          transcripts: createFileTranscriptStore({
            dir: join(config.home, "transcripts"),
            clock,
            logger,
          }),
          harnessSource: harnessSourceIn(
            createHarnessSources(config, { version: options.version, clock, logger }),
          ),
          harnessStore: store,
          knownCheckouts: store,
          checkouts: createGitCheckouts({ dir: options.checkoutDir, search: options.search }),
          copies,
          parser: await createTreeSitterCodeParser({ grammarsDir: options.grammarsDir }),
          codeSearch,
          clock,
          logger,
        },
        {
          staticDir: options.staticDir,
          version: options.version,
          close: async () => {
            running.abort();
            codeSearch.stop();
            // A download that's stopped takes its half-made pack away with it.
            await copies.settled();
            store.close();
          },
        },
      ),
    );
  } catch (error) {
    store.close();
    throw error;
  }
};
