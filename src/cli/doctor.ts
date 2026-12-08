import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { createDelphiCodeSearch, findDelphiCode } from "../adapters/delphi/index.ts";
import {
  type CheckoutInfo,
  type CloneSearch,
  type CopyInfo,
  createRepositoryCopies,
  GIT_NEEDED,
  inspectCheckout,
  installedGit,
  isNewEnough,
  type Walk,
} from "../adapters/git/index.ts";
import {
  CLAUDE_MODELS,
  type ClaudeCodeStatus,
  type CodexStatus,
  claudeCodeStatus,
  codexStatus,
  createOpencodeClient,
  createOpencodeServer,
  createRunClaude,
  createRunCodex,
  createRunOpencode,
  DEFAULT_MODEL,
  MIN_CLAUDE_CODE_VERSION,
  MIN_CODEX_VERSION,
  MIN_OPENCODE_VERSION,
  type OpencodeStatus,
  opencodeStatus,
  planName,
} from "../adapters/model/index.ts";
import { openSqliteAnalysisStore } from "../adapters/sqlite/index.ts";
import type {
  CodeSearchError,
  GitHost,
  KnownCheckout,
  Logger,
  TicketSource,
} from "../application/ports/index.ts";
import type { HostKind } from "../domain/review/index.ts";
import { err, ok, type Result } from "../domain/shared/index.ts";
import { clonesSummary, downloadsSummary, repoName } from "./clones.ts";
import { copiesFolder, createHosts, createTicketSource, systemClock } from "./compose.ts";
import type { BitbucketCredential, Config, GitHubTokenSource } from "./config.ts";
import {
  anthropicConfigured,
  claudeCodeProblem,
  codexModels,
  codexProblem,
  describeCodex,
  opencodeModels,
} from "./model-access.ts";

import { NODE_FIX, nodeSupported } from "./node-version.ts";

export interface Check {
  /** "skip": an optional service that isn't configured. */
  readonly status: "pass" | "fail" | "skip";
  readonly title: string;
  readonly detail: string;
  readonly fix: string | null;
}

export interface DoctorDeps {
  readonly nodeVersion: string;
  readonly config: Config;
  readonly problems: readonly string[];
  readonly hosts: Partial<Record<HostKind, GitHost>>;
  readonly tickets: TicketSource;
  readonly claudeCode: ClaudeCodeStatus;
  readonly codex: CodexStatus;
  readonly opencode: OpencodeStatus;
  readonly anthropic: {
    readonly configured: boolean;
    /** Fetches the default model: free, and proves the credentials work. */
    retrieveModel(): Promise<Result<void, string>>;
  };
  /**
   * Creates the home directory if needed, opens the database, reads the folders repositories were
   * read from, and closes it.
   */
  openStore(): Promise<Result<readonly KnownCheckout[], string>>;
  /** Where unchanged callers are read from, and what's there; null when it isn't a checkout. */
  readonly checkout: { readonly dir: string; readonly info: CheckoutInfo | null };
  /** What the search for clones in the home folder found; null when it's off. */
  readonly walk: Walk | null;
  /** git's version; null when it isn't installed. */
  readonly git: string | null;
  /** What delphi-code answered `list` with: the repositories it indexes, or why there are none. */
  readonly codeSearch: Result<readonly string[], CodeSearchError>;
  /** megareviewer's own copies of repositories, and where they're kept. */
  readonly copies: {
    /** Whether a commit no clone has is downloaded. */
    readonly download: boolean;
    readonly folder: string;
    readonly list: readonly CopyInfo[];
  };
}

/** "Haiku 5.5, Sonnet 5.5 and Opus 5.5" */
const listOf = (names: readonly string[]): string =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/** What a Claude provider offers in Request AI review's menu. */
const MODEL_NAMES = listOf(CLAUDE_MODELS.map((model) => model.name));
/** A key no Jira site has, so a working login answers "missing". */
const PROBE_TICKET = "MEGAREVIEWER-0";

const check = (
  status: Check["status"],
  title: string,
  detail: string,
  fix: string | null = null,
): Check => ({ status, title, detail, fix });

const GITHUB_FIX: Readonly<Record<GitHubTokenSource, string>> = {
  GITHUB_TOKEN: "Check GITHUB_TOKEN: it needs read access to the repos and pull requests.",
  GH_TOKEN: "Check GH_TOKEN: it needs read access to the repos and pull requests.",
  "gh auth token": "Run `gh auth login` again, or set GITHUB_TOKEN.",
};

const checkGitHub = async (deps: DoctorDeps): Promise<Check> => {
  const { github } = deps.config;
  const host = deps.hosts.github;
  if (github === null || host === undefined) {
    return check("skip", "GitHub", "not configured", "Set GITHUB_TOKEN or run `gh auth login`.");
  }
  const user = await host.currentUser();
  return user.ok
    ? check("pass", "GitHub", `signed in as ${user.value.id} (token from ${github.source})`)
    : check("fail", "GitHub", user.error.message, GITHUB_FIX[github.source]);
};

const BITBUCKET_FIX: Readonly<Record<BitbucketCredential, string>> = {
  "api token": "Check BITBUCKET_EMAIL and BITBUCKET_API_TOKEN, and the token's scopes.",
  // Atlassian removed app passwords in July 2026, so a rejected one is most likely just that.
  "app password":
    "Check BITBUCKET_USERNAME and BITBUCKET_APP_PASSWORD. If Bitbucket no longer accepts app passwords, set BITBUCKET_EMAIL and BITBUCKET_API_TOKEN (a scoped Atlassian API token) instead.",
};

const checkBitbucket = async (deps: DoctorDeps): Promise<Check> => {
  const { bitbucket } = deps.config;
  const host = deps.hosts.bitbucket;
  if (bitbucket === null || host === undefined) {
    return check(
      "skip",
      "Bitbucket",
      "not configured",
      "Set BITBUCKET_EMAIL and BITBUCKET_API_TOKEN (a scoped Atlassian API token).",
    );
  }
  const user = await host.currentUser();
  if (!user.ok) {
    return check("fail", "Bitbucket", user.error.message, BITBUCKET_FIX[bitbucket.credential]);
  }
  const signedIn = `signed in as ${user.value.name}`;
  return bitbucket.workspace === null
    ? check(
        "pass",
        "Bitbucket",
        `${signedIn}; the picker lists no Bitbucket PRs`,
        "Set BITBUCKET_WORKSPACE to list its PRs.",
      )
    : check("pass", "Bitbucket", `${signedIn}, listing PRs in ${bitbucket.workspace}`);
};

const checkJira = async (deps: DoctorDeps): Promise<Check> => {
  const { jira } = deps.config;
  if (jira === null) {
    return check(
      "skip",
      "Jira",
      "not configured: ticket keys are shown but not fetched",
      "Set JIRA_BASE_URL, JIRA_EMAIL and JIRA_API_TOKEN to fetch them.",
    );
  }
  const lookup = await deps.tickets.getTickets([PROBE_TICKET]);
  return lookup.ok
    ? check("pass", "Jira", `signed in at ${jira.baseUrl}`)
    : check(
        "fail",
        "Jira",
        lookup.error.message,
        "Check JIRA_EMAIL and JIRA_API_TOKEN (an Atlassian API token without scopes).",
      );
};

/** What Request AI review runs on first, and the models it offers there. */
const checkClaudeCode = ({ claudeCode }: DoctorDeps): Check => {
  const title = "Claude Code";
  switch (claudeCode.state) {
    case "not-installed":
      return check(
        "skip",
        title,
        `not installed: ${MODEL_NAMES} on it are listed, disabled, in Request AI review's menu`,
        "Install Claude Code (https://code.claude.com) and sign in with `claude` to analyze on your Claude plan.",
      );
    case "signed-out":
      return check(
        "skip",
        title,
        `${claudeCode.version}, not signed in: ${MODEL_NAMES} on it are listed, disabled, in Request AI review's menu`,
        "Run `claude` and sign in to analyze on your Claude plan.",
      );
    case "failed":
      return check("fail", title, claudeCode.message, "Run `claude doctor`.");
    case "signed-in": {
      const problem = claudeCodeProblem(claudeCode);
      if (problem !== null) {
        return check(
          "fail",
          title,
          `${claudeCode.version}, older than ${MIN_CLAUDE_CODE_VERSION}, the oldest megareviewer was checked with`,
          "Run `claude update`.",
        );
      }
      const pays =
        claudeCode.billing === "plan"
          ? `on ${planName(claudeCode.plan)}`
          : "billed to your Anthropic Console account";
      return check(
        "pass",
        title,
        `${claudeCode.version}, signed in, ${pays}: Request AI review offers ${MODEL_NAMES} on it`,
      );
    }
  }
};

const checkAnthropic = async (deps: DoctorDeps): Promise<Check> => {
  const title = "Anthropic API";
  if (!deps.anthropic.configured) {
    return check(
      "skip",
      title,
      `not configured: ${MODEL_NAMES} on it are listed, disabled, in Request AI review's menu`,
      "Set ANTHROPIC_API_KEY or run `ant auth login` to use it.",
    );
  }
  const retrieved = await deps.anthropic.retrieveModel();
  return retrieved.ok
    ? check(
        "pass",
        title,
        `credentials work, billed to your account: Request AI review offers ${MODEL_NAMES} on it`,
      )
    : check(
        "fail",
        title,
        retrieved.error,
        "Check ANTHROPIC_API_KEY, or run `ant auth login` again.",
      );
};

/** OpenAI's models through the reviewer's Codex, on their ChatGPT plan. */
const checkCodex = ({ codex }: DoctorDeps): Check => {
  const title = "Codex";
  const all = listOf(codexModels(null).map((model) => model.name));
  switch (codex.state) {
    case "not-installed":
      return check(
        "skip",
        title,
        `not installed: ${all} on it are listed, disabled, in Request AI review's menu`,
        "Install the Codex CLI and run `codex login` to analyze on your ChatGPT plan.",
      );
    case "signed-out":
      return check(
        "skip",
        title,
        `${codex.version}, not signed in: ${all} on it are listed, disabled, in Request AI review's menu`,
        "Run `codex login` to analyze on your ChatGPT plan.",
      );
    case "failed":
      return check("fail", title, codex.message, "Run `codex login status`.");
    case "signed-in": {
      if (codexProblem(codex) !== null) {
        return check(
          "fail",
          title,
          `${codex.version}, older than ${MIN_CODEX_VERSION}, the oldest megareviewer was checked with`,
          "Run `codex update`.",
        );
      }
      const offered = codexModels(codex.models).map((model) => model.name);
      const via = describeCodex(codex.billing).replace(/^Codex, /, "");
      return offered.length === 0
        ? check(
            "fail",
            title,
            `${codex.version}, signed in, ${via}, but its catalog has none of ${all}`,
            "Run `codex debug models` to see the models your account has.",
          )
        : check(
            "pass",
            title,
            `${codex.version}, signed in, ${via}: Request AI review offers ${listOf(offered)} on it`,
          );
    }
  }
};

/** The models of whichever providers the reviewer connected in opencode, at their own prices. */
const checkOpencode = ({ opencode }: DoctorDeps): Check => {
  const title = "opencode";
  switch (opencode.state) {
    case "not-installed":
      return check(
        "skip",
        title,
        "not installed: its row in Request AI review's menu is disabled",
        "Install opencode (https://opencode.ai) and connect a provider with `opencode auth login` to analyze on the models you connected.",
      );
    case "outdated":
      return check(
        "fail",
        title,
        `${opencode.version}, older than ${MIN_OPENCODE_VERSION}, the first whose server megareviewer speaks`,
        "Run `opencode upgrade`.",
      );
    case "failed":
      return check(
        "fail",
        title,
        opencode.message,
        "Run `opencode serve` to see why it doesn't start.",
      );
    case "running": {
      const models = opencodeModels(opencode.models);
      if (models.length === 0) {
        return check(
          "skip",
          title,
          `${opencode.version}, no provider connected`,
          "Run `opencode auth login` to connect one.",
        );
      }
      const providers = [...new Set(opencode.models.map((model) => model.providerName))];
      return check(
        "pass",
        title,
        `${opencode.version}: Request AI review offers ${models.length} ${models.length === 1 ? "model" : "models"} through ${listOf(providers)}, none measured by megareviewer's evals`,
      );
    }
  }
};

/** No PR to check the commit of: says where callers come from, and what a missing commit needs. */
const checkCheckout = ({ checkout: { dir, info }, walk, copies }: DoctorDeps): Check => {
  if (info === null && walk !== null) {
    return check(
      "skip",
      "Checkout",
      `${dir} isn't in a git checkout: a clone is looked for instead`,
    );
  }
  if (info === null && copies.download) {
    return check(
      "skip",
      "Checkout",
      `${dir} isn't in a git checkout: the PR's repository is downloaded instead`,
    );
  }
  if (info === null) {
    return check(
      "skip",
      "Checkout",
      `${dir} isn't in a git checkout: callers outside a PR aren't shown`,
      "Run megareviewer in a checkout of the PR's repository, or pass --checkout <dir>.",
    );
  }
  const repos =
    info.repos.length === 0
      ? "with no GitHub or Bitbucket remote; read for a PR whose head commit it has"
      : `a checkout of ${info.repos.map(repoName).join(", ")}`;
  return check(
    "pass",
    "Checkout",
    `${info.root}, ${repos}`,
    "Callers outside a PR need its head commit: if a review says it's missing, run `git fetch` there.",
  );
};

/** Where else a PR's repository is looked for, when the checkout doesn't have its head commit. */
const checkClones = ({ walk }: DoctorDeps): Check =>
  check(walk === null ? "skip" : "pass", "Clones", clonesSummary(walk));

const checkKnown = (known: readonly KnownCheckout[]): Check[] =>
  known.length === 0
    ? []
    : [
        check(
          "pass",
          "Read before",
          known.map(({ dir, repo }) => `${dir} (${repoName(repo)})`).join(", "),
        ),
      ];

/** Callers are read with git, and downloading needs one that's new enough. */
const checkGit = ({ git, copies }: DoctorDeps): Check => {
  if (git === null) {
    return check(
      "skip",
      "git",
      "not installed: callers outside a PR aren't shown",
      `Install git ${GIT_NEEDED} or newer.`,
    );
  }
  return copies.download && !isNewEnough(git)
    ? check(
        "skip",
        "git",
        `${git}, too old to download a repository with`,
        `Install git ${GIT_NEEDED} or newer.`,
      )
    : check("pass", "git", git);
};

const megabytes = (bytes: number): string =>
  bytes < 1_000_000 ? "under 1 MB" : `${Math.round(bytes / 1_000_000)} MB`;

const checkCopies = ({ copies: { download, folder, list } }: DoctorDeps): Check[] => [
  check(download ? "pass" : "skip", "Download", downloadsSummary(download ? folder : null)),
  ...(list.length === 0
    ? []
    : [
        check(
          "pass",
          "Downloaded",
          `${list.map(({ repo, bytes }) => `${repoName(repo)} (${megabytes(bytes)})`).join(", ")}, in ${folder}`,
          "Removed when nothing has read them for 30 days. Deleting them is safe.",
        ),
      ]),
];

const checkCodeSearch = ({ codeSearch }: DoctorDeps): Check => {
  if (codeSearch.ok) {
    const count = codeSearch.value.length;
    return check(
      "pass",
      "Code search",
      `delphi-code indexes ${count} ${count === 1 ? "repository" : "repositories"}, searched when the code-search flag is on`,
    );
  }
  return codeSearch.error.kind === "not-installed"
    ? check("skip", "Code search", "delphi-code isn't installed")
    : check("fail", "Code search", codeSearch.error.message, "Run `delphi-code doctor`.");
};

/** One check per line of `doctor`, in a fixed order. Network checks run in parallel. */
export const runDoctor = async (deps: DoctorDeps): Promise<Check[]> => {
  const node = nodeSupported(deps.nodeVersion)
    ? check("pass", "Node", deps.nodeVersion)
    : check("fail", "Node", deps.nodeVersion, NODE_FIX);
  const problems = deps.problems.map((problem) => check("fail", "Configuration", problem));
  const services = await Promise.all([
    checkGitHub(deps),
    checkBitbucket(deps),
    checkJira(deps),
    checkClaudeCode(deps),
    checkAnthropic(deps),
    checkCodex(deps),
    checkOpencode(deps),
  ]);
  const opened = await deps.openStore();
  const store = opened.ok
    ? check("pass", "Home", `${deps.config.home} is writable and the database opens`)
    : check("fail", "Home", opened.error, "Set MEGAREVIEWER_HOME to a writable directory.");
  return [
    node,
    ...problems,
    ...services,
    checkCheckout(deps),
    checkClones(deps),
    ...checkKnown(opened.ok ? opened.value : []),
    checkGit(deps),
    ...checkCopies(deps),
    checkCodeSearch(deps),
    store,
  ];
};

const MARK: Readonly<Record<Check["status"], string>> = { pass: "✓", fail: "✗", skip: "–" };

export const formatCheck = ({ status, title, detail, fix }: Check): string =>
  `${MARK[status]} ${title}: ${detail}${fix === null ? "" : `\n    ${fix}`}`;

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const createDoctorDeps = async (options: {
  readonly config: Config;
  /** The directory unchanged callers are read from. */
  readonly checkoutDir: string;
  /** Null when the search for clones is off. */
  readonly search: CloneSearch | null;
  readonly download: boolean;
  readonly problems: readonly string[];
  readonly version: string;
  readonly logger: Logger;
}): Promise<DoctorDeps> => {
  const { config, logger } = options;
  const client = new Anthropic({ maxRetries: 0 });
  const folder = copiesFolder(config);
  const copies = createRepositoryCopies({
    folder,
    on: false,
    remoteFor: () => null,
    clock: systemClock,
    logger,
    signal: new AbortController().signal,
  });
  return {
    nodeVersion: process.versions.node,
    checkout: { dir: options.checkoutDir, info: await inspectCheckout(options.checkoutDir) },
    walk: (await options.search?.walked()) ?? null,
    git: await installedGit(),
    copies: { download: options.download, folder, list: await copies.list() },
    codeSearch: await (async () => {
      const search = createDelphiCodeSearch({
        command: findDelphiCode(homedir(), process.env.PATH) ?? "delphi-code",
        env: process.env,
        logger,
      });
      try {
        return await search.available(new AbortController().signal);
      } finally {
        search.stop();
      }
    })(),
    config,
    problems: options.problems,
    hosts: createHosts(config, { version: options.version, clock: systemClock, logger }),
    tickets: createTicketSource(config, logger),
    claudeCode: await claudeCodeStatus(createRunClaude()),
    codex: await codexStatus(createRunCodex()),
    opencode: await (async () => {
      const server = createOpencodeServer();
      try {
        return await opencodeStatus(createRunOpencode(), createOpencodeClient(server));
      } finally {
        server.stop();
      }
    })(),
    anthropic: {
      configured: await anthropicConfigured(client, logger),
      async retrieveModel() {
        try {
          await client.models.retrieve(DEFAULT_MODEL);
          return ok(undefined);
        } catch (error) {
          return err(messageOf(error));
        }
      },
    },
    async openStore() {
      try {
        mkdirSync(config.home, { recursive: true, mode: 0o700 });
        const store = openSqliteAnalysisStore({
          path: join(config.home, "db.sqlite"),
          clock: systemClock,
          logger,
        });
        try {
          return ok(await store.knownCheckouts());
        } finally {
          store.close();
        }
      } catch (error) {
        return err(messageOf(error));
      }
    },
  };
};
