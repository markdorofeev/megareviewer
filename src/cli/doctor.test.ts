import { describe, expect, it } from "vitest";
import { allFixtures, FakeGitHost, FakeTicketSource } from "../application/testing/index.ts";
import { err, ok } from "../domain/shared/index.ts";
import type { BitbucketConfig, Config } from "./config.ts";
import { type DoctorDeps, formatCheck, runDoctor } from "./doctor.ts";
import { NODE_FIX } from "./node-version.ts";

const BITBUCKET: BitbucketConfig = {
  credential: "api token",
  username: "lee@example.com",
  password: "x",
  workspace: "acme",
};

const CONFIG: Config = {
  github: { token: "ghp_x", source: "gh auth token" },
  bitbucket: BITBUCKET,
  jira: { baseUrl: "https://acme.atlassian.net", email: "lee@example.com", apiToken: "x" },
  home: "/home/lee/.megareviewer",
  logLevel: "info",
};

const deps = (overrides: Partial<DoctorDeps> = {}): DoctorDeps => ({
  nodeVersion: "24.21.0",
  config: CONFIG,
  problems: [],
  hosts: {
    github: new FakeGitHost({ host: "github", fixtures: allFixtures }),
    bitbucket: new FakeGitHost({ host: "bitbucket", fixtures: allFixtures }),
  },
  tickets: new FakeTicketSource(),
  claudeCode: { state: "signed-in", version: "2.1.303", plan: "pro", billing: "plan" },
  codex: {
    state: "signed-in",
    version: "0.162.0",
    billing: "plan",
    models: [
      { slug: "gpt-6-luna", contextWindow: 272_000, efforts: ["low", "medium", "high"] },
      { slug: "gpt-6-sol", contextWindow: 272_000, efforts: ["low", "medium", "high"] },
    ],
  },
  opencode: {
    state: "running",
    version: "2.3.0",
    models: [
      {
        providerID: "anthropic",
        providerName: "Anthropic",
        id: "claude-haiku-5-5",
        name: "Claude Haiku 5.5",
        variants: [],
        contextTokens: null,
        priced: true,
      },
      {
        providerID: "ollama",
        providerName: "Ollama",
        id: "qwen3:8b",
        name: "Qwen3 8B",
        variants: [],
        contextTokens: null,
        priced: false,
      },
    ],
    defaultModel: null,
  },
  anthropic: { configured: true, retrieveModel: async () => ok(undefined) },
  openStore: async () => ok([]),
  checkout: {
    dir: "/home/lee/src/shop/web",
    info: {
      root: "/home/lee/src/shop",
      repos: [{ host: "github", owner: "acme", repo: "shop" }],
    },
  },
  walk: { clones: [{ dir: "/home/lee/src/app", repos: [] }], stopped: null },
  git: "2.50.1",
  copies: { download: true, folder: "/home/lee/.megareviewer/repos", list: [] },
  codeSearch: ok(["github.com/acme/shop", "github.com/acme/orders"]),
  ...overrides,
});

const lines = async (overrides: Partial<DoctorDeps> = {}) =>
  (await runDoctor(deps(overrides))).map(formatCheck);

const OFF = { download: false, folder: "/home/lee/.megareviewer/repos", list: [] };

const HOST_ERROR = {
  kind: "unauthorized",
  message: "Bad credentials",
  retryAfterSeconds: null,
} as const;

describe("runDoctor", () => {
  it("passes every check when everything works", async () => {
    expect(await lines()).toEqual([
      "✓ Node: 24.21.0",
      "✓ GitHub: signed in as lee-park (token from gh auth token)",
      "✓ Bitbucket: signed in as Lee Park, listing PRs in acme",
      "✓ Jira: signed in at https://acme.atlassian.net",
      "✓ Claude Code: 2.1.303, signed in, on your Pro plan: Request AI review offers Haiku 5.5, Sonnet 5.5 and Opus 5.5 on it",
      "✓ Anthropic API: credentials work, billed to your account: Request AI review offers Haiku 5.5, Sonnet 5.5 and Opus 5.5 on it",
      "✓ Codex: 0.162.0, signed in, on your ChatGPT plan: Request AI review offers GPT-6 Luna and GPT-6 Sol on it",
      "✓ opencode: 2.3.0: Request AI review offers 2 models through Anthropic and Ollama, none measured by megareviewer's evals",
      "✓ Checkout: /home/lee/src/shop, a checkout of github.com/acme/shop\n    Callers outside a PR need its head commit: if a review says it's missing, run `git fetch` there.",
      "✓ Clones: your home folder is searched for a PR's repository: 1 clone found. --no-search turns this off",
      "✓ git: 2.50.1",
      "✓ Download: when no clone has a PR's head commit, it's downloaded into /home/lee/.megareviewer/repos. --no-download turns this off",
      "✓ Code search: delphi-code indexes 2 repositories, searched when the code-search flag is on",
      "✓ Home: /home/lee/.megareviewer is writable and the database opens",
    ]);
  });

  it("skips code search without delphi-code, and fails it when delphi-code doesn't answer", async () => {
    const absent = err({ kind: "not-installed", message: "delphi-code isn't installed" } as const);
    expect(await lines({ codeSearch: absent })).toContain(
      "– Code search: delphi-code isn't installed",
    );
    const broken = err({ kind: "no-answer", message: "delphi-code exited (code 1)" } as const);
    expect(await lines({ codeSearch: broken })).toContain(
      "✗ Code search: delphi-code exited (code 1)\n    Run `delphi-code doctor`.",
    );
  });

  it("skips the checkout outside a git checkout, where a clone is looked for instead", async () => {
    const output = await lines({ checkout: { dir: "/tmp", info: null } });
    expect(output).toContain(
      "– Checkout: /tmp isn't in a git checkout: a clone is looked for instead",
    );
  });

  it("says how to show callers outside a git checkout when no clone is searched for", async () => {
    const checks = await runDoctor(
      deps({ checkout: { dir: "/tmp", info: null }, walk: null, copies: OFF }),
    );
    expect(checks.find((check) => check.title === "Clones")).toEqual({
      status: "skip",
      title: "Clones",
      detail: "not searched for, with --no-search",
      fix: null,
    });
    expect(checks.find((check) => check.title === "Checkout")).toEqual({
      status: "skip",
      title: "Checkout",
      detail: "/tmp isn't in a git checkout: callers outside a PR aren't shown",
      fix: "Run megareviewer in a checkout of the PR's repository, or pass --checkout <dir>.",
    });
  });

  it("says that the search for clones stopped early", async () => {
    const output = await lines({ walk: { clones: [], stopped: "time" } });
    expect(output).toContain(
      "✓ Clones: your home folder is searched for a PR's repository: 0 clones found. The search stopped early: it took 2 seconds. --no-search turns this off",
    );
  });

  it("says the repository is downloaded when there's no checkout and no search", async () => {
    const output = await lines({ checkout: { dir: "/tmp", info: null }, walk: null });
    expect(output).toContain(
      "– Checkout: /tmp isn't in a git checkout: the PR's repository is downloaded instead",
    );
    expect(await lines({ copies: OFF })).toContain("– Download: off, with --no-download");
  });

  it("lists the copies it downloaded, with their size", async () => {
    const copy = (repo: string, bytes: number) => ({
      repo: { host: "github" as const, owner: "acme", repo },
      dir: `/home/lee/.megareviewer/repos/github/acme/${repo}.git`,
      bytes,
      lastReadAt: "2026-11-25T10:00:00.000Z",
    });
    const output = await lines({
      copies: { ...OFF, list: [copy("shop", 58_400_000), copy("app", 120_000)] },
    });
    expect(output).toContain(
      "✓ Downloaded: github.com/acme/shop (58 MB), github.com/acme/app (under 1 MB), in /home/lee/.megareviewer/repos\n    Removed when nothing has read them for 30 days. Deleting them is safe.",
    );
  });

  it("says when git is missing, or too old to download with", async () => {
    expect(await lines({ git: null })).toContain(
      "– git: not installed: callers outside a PR aren't shown\n    Install git 2.32 or newer.",
    );
    expect(await lines({ git: "2.25.1" })).toContain(
      "– git: 2.25.1, too old to download a repository with\n    Install git 2.32 or newer.",
    );
    expect(await lines({ git: "2.25.1", copies: OFF })).toContain("✓ git: 2.25.1");
  });

  it("lists the folders repositories were read from", async () => {
    const known = (dir: string, repo: string) => ({
      repo: { host: "github" as const, owner: "acme", repo },
      dir,
      lastReadAt: "2026-11-25T10:00:00.000Z",
    });
    const output = await lines({
      openStore: async () => ok([known("/src/shop", "shop"), known("/src/app", "app")]),
    });
    expect(output).toContain(
      "✓ Read before: /src/shop (github.com/acme/shop), /src/app (github.com/acme/app)",
    );
  });

  it("names a checkout without a GitHub or Bitbucket remote", async () => {
    const checks = await runDoctor(
      deps({ checkout: { dir: "/src/shop", info: { root: "/src/shop", repos: [] } } }),
    );
    expect(checks.find((check) => check.title === "Checkout")?.detail).toBe(
      "/src/shop, with no GitHub or Bitbucket remote; read for a PR whose head commit it has",
    );
  });

  it("fails an old Node and each configuration problem", async () => {
    const checks = await runDoctor(deps({ nodeVersion: "22.11.0", problems: ["A", "B"] }));
    expect(checks.slice(0, 3).map((check) => [check.status, check.detail])).toEqual([
      ["fail", "22.11.0"],
      ["fail", "A"],
      ["fail", "B"],
    ]);
    expect(checks[0]?.fix).toBe(NODE_FIX);
  });

  it("skips services that aren't configured", async () => {
    const checks = await runDoctor(
      deps({ config: { ...CONFIG, github: null, bitbucket: null, jira: null }, hosts: {} }),
    );
    expect(checks.filter((check) => check.status === "skip").map((check) => check.title)).toEqual([
      "GitHub",
      "Bitbucket",
      "Jira",
    ]);
  });

  it("fails a host whose currentUser fails, with a fix for its token source", async () => {
    const github = new FakeGitHost({ host: "github" });
    github.failNext("currentUser", HOST_ERROR);
    const output = await lines({ hosts: { ...deps().hosts, github } });
    expect(output[1]).toBe(
      "✗ GitHub: Bad credentials\n    Run `gh auth login` again, or set GITHUB_TOKEN.",
    );
  });

  it("fails Bitbucket's login, and hints at the workspace when there is none", async () => {
    const bitbucket = new FakeGitHost({ host: "bitbucket" });
    bitbucket.failNext("currentUser", HOST_ERROR);
    expect((await lines({ hosts: { ...deps().hosts, bitbucket } }))[2]).toBe(
      "✗ Bitbucket: Bad credentials\n" +
        "    Check BITBUCKET_EMAIL and BITBUCKET_API_TOKEN, and the token's scopes.",
    );
    const noWorkspace = await lines({
      config: {
        ...CONFIG,
        bitbucket: { ...BITBUCKET, workspace: null },
      },
    });
    expect(noWorkspace[2]).toBe(
      "✓ Bitbucket: signed in as Lee Park; the picker lists no Bitbucket PRs\n" +
        "    Set BITBUCKET_WORKSPACE to list its PRs.",
    );
  });

  it("suggests an API token when an app password is rejected", async () => {
    const bitbucket = new FakeGitHost({ host: "bitbucket" });
    bitbucket.failNext("currentUser", HOST_ERROR);
    const appPassword = await lines({
      hosts: { ...deps().hosts, bitbucket },
      config: { ...CONFIG, bitbucket: { ...BITBUCKET, credential: "app password" } },
    });
    expect(appPassword[2]).toContain("set BITBUCKET_EMAIL and BITBUCKET_API_TOKEN");
  });

  it("asks Jira for a key that doesn't exist and fails on an error", async () => {
    const tickets = new FakeTicketSource();
    await lines({ tickets });
    expect(tickets.calls).toEqual([["MEGAREVIEWER-0"]]);

    const failing = new FakeTicketSource();
    failing.failNext({ kind: "unauthorized", message: "Jira said 401" });
    expect((await lines({ tickets: failing }))[3]).toMatch(/^✗ Jira: Jira said 401\n/);
  });

  it("skips Anthropic without credentials, and fails when the model can't be fetched", async () => {
    const missing = await lines({
      anthropic: { configured: false, retrieveModel: async () => ok(undefined) },
    });
    expect(missing[5]).toBe(
      "– Anthropic API: not configured: Haiku 5.5, Sonnet 5.5 and Opus 5.5 on it are listed, disabled, in Request AI review's menu\n    Set ANTHROPIC_API_KEY or run `ant auth login` to use it.",
    );
    const rejected = await lines({
      anthropic: { configured: true, retrieveModel: async () => err("401 invalid x-api-key") },
    });
    expect(rejected[5]).toMatch(/^✗ Anthropic API: 401 invalid x-api-key\n/);
  });

  it.each<[DoctorDeps["claudeCode"], string]>([
    [
      { state: "not-installed" },
      "– Claude Code: not installed: Haiku 5.5, Sonnet 5.5 and Opus 5.5 on it are listed, disabled, in Request AI review's menu\n    Install Claude Code (https://code.claude.com) and sign in with `claude` to analyze on your Claude plan.",
    ],
    [
      { state: "signed-out", version: "2.1.303" },
      "– Claude Code: 2.1.303, not signed in: Haiku 5.5, Sonnet 5.5 and Opus 5.5 on it are listed, disabled, in Request AI review's menu\n    Run `claude` and sign in to analyze on your Claude plan.",
    ],
    [
      { state: "signed-in", version: "2.0.9", plan: "max", billing: "plan" },
      "✗ Claude Code: 2.0.9, older than 2.1.303, the oldest megareviewer was checked with\n    Run `claude update`.",
    ],
    [
      { state: "signed-in", version: "2.1.303", plan: null, billing: "api" },
      "✓ Claude Code: 2.1.303, signed in, billed to your Anthropic Console account: Request AI review offers Haiku 5.5, Sonnet 5.5 and Opus 5.5 on it",
    ],
    [
      { state: "failed", message: "`claude auth status` gave no status: no output" },
      "✗ Claude Code: `claude auth status` gave no status: no output\n    Run `claude doctor`.",
    ],
  ])("says what Claude Code can do: %j", async (claudeCode, line) => {
    expect((await lines({ claudeCode }))[4]).toBe(line);
  });

  it.each<[DoctorDeps["codex"], string]>([
    [
      { state: "not-installed" },
      "– Codex: not installed: GPT-6 Luna, GPT-6 Sol, GPT-6.1 Sol and GPT-6 Astra on it are listed, disabled, in Request AI review's menu\n    Install the Codex CLI and run `codex login` to analyze on your ChatGPT plan.",
    ],
    [
      { state: "signed-out", version: "0.162.0" },
      "– Codex: 0.162.0, not signed in: GPT-6 Luna, GPT-6 Sol, GPT-6.1 Sol and GPT-6 Astra on it are listed, disabled, in Request AI review's menu\n    Run `codex login` to analyze on your ChatGPT plan.",
    ],
    [
      { state: "signed-in", version: "0.150.0", billing: "plan", models: [] },
      "✗ Codex: 0.150.0, older than 0.162.0, the oldest megareviewer was checked with\n    Run `codex update`.",
    ],
    [
      {
        state: "signed-in",
        version: "0.162.0",
        billing: "api",
        models: [{ slug: "gpt-6-sol", contextWindow: null, efforts: [] }],
      },
      "✓ Codex: 0.162.0, signed in, billed to your OpenAI account: Request AI review offers GPT-6 Sol on it",
    ],
    [
      { state: "signed-in", version: "0.162.0", billing: "plan", models: [] },
      "✗ Codex: 0.162.0, signed in, on your ChatGPT plan, but its catalog has none of GPT-6 Luna, GPT-6 Sol, GPT-6.1 Sol and GPT-6 Astra\n    Run `codex debug models` to see the models your account has.",
    ],
  ])("says what Codex can do: %j", async (codex, line) => {
    expect((await lines({ codex }))[6]).toBe(line);
  });

  it.each<[DoctorDeps["opencode"], string]>([
    [
      { state: "not-installed" },
      "– opencode: not installed: its row in Request AI review's menu is disabled\n    Install opencode (https://opencode.ai) and connect a provider with `opencode auth login` to analyze on the models you connected.",
    ],
    [
      { state: "running", version: "2.3.0", models: [], defaultModel: null },
      "– opencode: 2.3.0, no provider connected\n    Run `opencode auth login` to connect one.",
    ],
    [
      { state: "outdated", version: "1.19.5" },
      "✗ opencode: 1.19.5, older than 2.3.0, the first whose server megareviewer speaks\n    Run `opencode upgrade`.",
    ],
    [
      { state: "failed", message: "`opencode serve` exited (1): boom" },
      "✗ opencode: `opencode serve` exited (1): boom\n    Run `opencode serve` to see why it doesn't start.",
    ],
  ])("says what opencode can do: %j", async (opencode, line) => {
    expect((await lines({ opencode }))[7]).toBe(line);
  });

  it("fails when the home directory or database doesn't open", async () => {
    const output = await lines({ openStore: async () => err("EACCES: permission denied") });
    expect(output.at(-1)).toBe(
      "✗ Home: EACCES: permission denied\n    Set MEGAREVIEWER_HOME to a writable directory.",
    );
  });
});
