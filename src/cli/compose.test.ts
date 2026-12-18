import { mkdir, mkdtemp, stat, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { StatusResponse, TOKEN_HEADER } from "../../contracts/index.ts";
import {
  allFixtures,
  FakeCheckoutDiffs,
  FakeCodeParser,
  FakeCodeSearch,
  FakeGitHost,
  FakeHarnessSource,
  FakeLineHistory,
  FakeLocalCheckouts,
  FakeModelCatalog,
  FakeRepositoryCopies,
  FakeTicketSource,
  FixedClock,
  fakeModelOption,
  InMemoryAnalysisStore,
  InMemoryFeatureFlagStore,
  InMemoryFileCache,
  InMemoryHarnessStore,
  InMemoryKnownCheckouts,
  InMemoryLineHistoryStore,
  InMemoryPreferenceStore,
  InMemoryTranscriptStore,
  RecordingLogger,
  smallFeatureAnalysis,
} from "../application/testing/index.ts";
import {
  assemble,
  type Composition,
  compose,
  createHarnessSources,
  createReviewHistories,
  harnessSourceIn,
  newSessionToken,
} from "./compose.ts";
import type { Config } from "./config.ts";
import { serve } from "./serve.ts";

const GRAMMARS = fileURLToPath(new URL("../adapters/treesitter/grammars", import.meta.url));

/** Plain node:http on loopback, because tests block fetch. Host is 127.0.0.1:<port>. */
const get = (port: number, path: string, headers: Record<string, string> = {}) =>
  new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, headers }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => {
        body += chunk;
      });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject);
    req.end();
  });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const fakeComposition = () => {
  const clock = new FixedClock("2026-10-22T10:00:00Z");
  return assemble(
    {
      hosts: { github: new FakeGitHost({ host: "github", fixtures: allFixtures, clock }) },
      tickets: new FakeTicketSource(),
      models: new FakeModelCatalog(),
      store: new InMemoryAnalysisStore(),
      fileCache: new InMemoryFileCache(),
      lineHistory: new FakeLineHistory(),
      lineHistoryStore: new InMemoryLineHistoryStore(),
      featureFlags: new InMemoryFeatureFlagStore(),
      transcripts: new InMemoryTranscriptStore(),
      preferences: new InMemoryPreferenceStore(),
      history: {},
      checkouts: new FakeLocalCheckouts(),
      harnessSource: () => null,
      harnessStore: new InMemoryHarnessStore(),
      knownCheckouts: new InMemoryKnownCheckouts(),
      copies: new FakeRepositoryCopies(),
      threads: {},
      statuses: {},
      pullRequestHistory: {},
      checkoutDiffs: new FakeCheckoutDiffs(),
      parser: new FakeCodeParser(),
      codeSearch: new FakeCodeSearch(),
      clock,
      logger: new RecordingLogger(),
    },
    { staticDir: null, version: "1.2.3", close: async () => {} },
  );
};

describe("assemble and serve", () => {
  it("serves the API on a free port, behind the session token", async () => {
    const composition = await fakeComposition();
    const server = await serve(composition.app, 0);
    cleanups.push(() => server.close());

    const authorized = await get(server.port, "/api/status", {
      [TOKEN_HEADER]: composition.sessionToken,
    });
    expect(authorized.status).toBe(200);
    expect(StatusResponse.parse(JSON.parse(authorized.body)).version).toBe("1.2.3");

    expect((await get(server.port, "/api/status")).status).toBe(401);
  });

  it("answers only the Host of the port it got", async () => {
    const composition = await fakeComposition();
    const server = await serve(composition.app, 0);
    cleanups.push(() => server.close());
    const headers = { [TOKEN_HEADER]: composition.sessionToken };

    const localhost = await get(server.port, "/api/status", {
      ...headers,
      host: `localhost:${server.port}`,
    });
    expect(localhost.status).toBe(200);
    const otherPort = await get(server.port, "/api/status", {
      ...headers,
      host: `127.0.0.1:${server.port + 1}`,
    });
    expect(otherPort.status).toBe(403);
  });

  it("fails analyses interrupted by an earlier exit before serving", async () => {
    const store = new InMemoryAnalysisStore();
    await store.saveAnalysis({ ...smallFeatureAnalysis, status: "running" });
    const logger = new RecordingLogger();
    await assemble(
      {
        hosts: {},
        tickets: new FakeTicketSource(),
        models: new FakeModelCatalog(),
        store,
        fileCache: new InMemoryFileCache(),
        lineHistory: new FakeLineHistory(),
        lineHistoryStore: new InMemoryLineHistoryStore(),
        featureFlags: new InMemoryFeatureFlagStore(),
        transcripts: new InMemoryTranscriptStore(),
        preferences: new InMemoryPreferenceStore(),
        history: {},
        checkouts: new FakeLocalCheckouts(),
        harnessSource: () => null,
        harnessStore: new InMemoryHarnessStore(),
        knownCheckouts: new InMemoryKnownCheckouts(),
        copies: new FakeRepositoryCopies(),
        threads: {},
        statuses: {},
        pullRequestHistory: {},
        checkoutDiffs: new FakeCheckoutDiffs(),
        parser: new FakeCodeParser(),
        codeSearch: new FakeCodeSearch(),
        clock: new FixedClock(),
        logger,
      },
      { staticDir: null, version: "1.2.3", close: async () => {} },
    );
    expect((await store.getAnalysis(smallFeatureAnalysis.id))?.status).toBe("failed");
  });

  it("uses a given session token", async () => {
    const composition = await assemble(
      {
        hosts: {},
        tickets: new FakeTicketSource(),
        models: new FakeModelCatalog(),
        store: new InMemoryAnalysisStore(),
        fileCache: new InMemoryFileCache(),
        lineHistory: new FakeLineHistory(),
        lineHistoryStore: new InMemoryLineHistoryStore(),
        featureFlags: new InMemoryFeatureFlagStore(),
        transcripts: new InMemoryTranscriptStore(),
        preferences: new InMemoryPreferenceStore(),
        history: {},
        checkouts: new FakeLocalCheckouts(),
        harnessSource: () => null,
        harnessStore: new InMemoryHarnessStore(),
        knownCheckouts: new InMemoryKnownCheckouts(),
        copies: new FakeRepositoryCopies(),
        threads: {},
        statuses: {},
        pullRequestHistory: {},
        checkoutDiffs: new FakeCheckoutDiffs(),
        parser: new FakeCodeParser(),
        codeSearch: new FakeCodeSearch(),
        clock: new FixedClock(),
        logger: new RecordingLogger(),
      },
      { staticDir: null, version: "1", sessionToken: "fixed", close: async () => {} },
    );
    expect(composition.sessionToken).toBe("fixed");
    expect(await composition.modelOptions()).toEqual({
      options: [fakeModelOption()],
      defaultId: fakeModelOption().id,
    });
  });
});

describe("compose", () => {
  const configIn = async (): Promise<Config> => ({
    github: { token: "ghp_test", source: "GITHUB_TOKEN" },
    bitbucket: {
      credential: "api token",
      username: "lee@example.com",
      password: "bb-test",
      workspace: null,
    },
    jira: null,
    home: join(await mkdtemp(join(tmpdir(), "megareviewer-cli-")), "home"),
    logLevel: "info",
  });
  const options = {
    grammarsDir: GRAMMARS,
    staticDir: null,
    checkoutDir: "/nowhere",
    search: null,
    download: true,
    version: "1.2.3",
  };

  const composed = async (config: Config): Promise<Composition> => {
    const result = await compose(config, { ...options, logger: new RecordingLogger() });
    if (!result.ok) throw new Error(result.error);
    cleanups.push(() => result.value.close());
    return result.value;
  };

  it("creates the home directory with mode 0700 and the database in it", async () => {
    const config = await configIn();
    await composed(config);
    expect((await stat(config.home)).mode & 0o777).toBe(0o700);
    expect((await stat(join(config.home, "db.sqlite"))).isFile()).toBe(true);
  });

  it("removes the copies of repositories nothing read for a while", async () => {
    const config = await configIn();
    const copy = join(config.home, "repos", "github", "acme", "shop.git");
    await mkdir(copy, { recursive: true });
    await writeFile(join(copy, "megareviewer-last-read"), "2020-01-01T00:00:00.000Z");
    const kept = join(config.home, "repos", "github", "acme", "web.git");
    await mkdir(kept);
    await writeFile(join(kept, "megareviewer-last-read"), "2999-01-01T00:00:00.000Z");
    await composed(config);
    await expect(stat(copy)).rejects.toThrow("ENOENT");
    expect((await stat(kept)).isDirectory()).toBe(true);
  });

  it("keeps the reviewer's preferences in the database, across a restart", async () => {
    const config = await configIn();
    const first = await composed(config);
    const added = await first.useCases.addPreference({
      kind: "look-for",
      text: "Tenant isolation",
      scope: { kind: "global" },
    });
    await first.close();

    const second = await composed(config);

    expect((await second.useCases.getPreferences()).preferences).toEqual([added.ok && added.value]);
  });

  it("reads past reviews from the configured hosts, and from no other", async () => {
    const config = await configIn();
    const histories = (hosts: Pick<Config, "github" | "bitbucket">) =>
      createReviewHistories(hosts, {
        version: "1.2.3",
        clock: new FixedClock(),
        logger: new RecordingLogger(),
      });

    expect(Object.values(histories(config)).map((history) => history.host)).toEqual([
      "github",
      "bitbucket",
    ]);
    expect(Object.keys(histories({ ...config, github: null }))).toEqual(["bitbucket"]);
    expect(histories({ github: null, bitbucket: null })).toEqual({});
  });

  it("reads harnesses from the configured hosts, and from no other", async () => {
    const config = await configIn();
    const sources = (hosts: Pick<Config, "github" | "bitbucket">) =>
      createHarnessSources(hosts, {
        version: "1.2.3",
        clock: new FixedClock(),
        logger: new RecordingLogger(),
      });

    expect(Object.values(sources(config)).map((source) => source.host)).toEqual([
      "github",
      "bitbucket",
    ]);
    expect(Object.keys(sources({ ...config, github: null }))).toEqual(["bitbucket"]);
    expect(sources({ github: null, bitbucket: null })).toEqual({});
  });

  it("reads a repository's harness from its host's source, or from none", () => {
    const github = new FakeHarnessSource({ host: "github" });
    const harnessSource = harnessSourceIn({ github });

    expect(harnessSource({ host: "github", owner: "acme", repo: "shop" })).toBe(github);
    expect(harnessSource({ host: "bitbucket", owner: "acme", repo: "shop" })).toBeNull();
  });

  it("doesn't mount fake mode's control routes", async () => {
    const composition = await composed(await configIn());
    const response = await composition.app(4823).request("/__fake/publications", {
      headers: { host: "127.0.0.1:4823", [TOKEN_HEADER]: composition.sessionToken },
    });
    expect(response.status).toBe(404);
  });

  it("closes the database on close, and close can be called again", async () => {
    const composition = await composed(await configIn());
    await composition.close();
    await expect(composition.useCases.recoverInterruptedAnalyses()).rejects.toThrow(
      /finalized|not open/,
    );
    await composition.close();
  });

  it("fails with a message when the home directory can't be created", async () => {
    const config = await configIn();
    const file = join(config.home, "..", "a-file");
    await writeFile(file, "");
    const result = await compose(
      { ...config, home: join(file, "home") },
      { ...options, logger: new RecordingLogger() },
    );
    expect(result).toEqual({ ok: false, error: expect.stringContaining("Can't create") });
  });

  it("fails with the store's message for a database from a newer version", async () => {
    const config = await configIn();
    await composed(config).then((composition) => composition.close());
    const db = new DatabaseSync(join(config.home, "db.sqlite"));
    db.exec("PRAGMA user_version = 9999");
    db.close();
    const result = await compose(config, { ...options, logger: new RecordingLogger() });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/^Can't open the database at .*upgrade/i);
  });
});

describe("newSessionToken", () => {
  it("is 32 random bytes in base64url", () => {
    const token = newSessionToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newSessionToken()).not.toBe(token);
  });
});
