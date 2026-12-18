import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import {
  ERROR_STATUS,
  ErrorResponse,
  type RouteName,
  routePath,
  routes,
  TOKEN_HEADER,
} from "../../../contracts/index.ts";
import {
  type AnalysisEvent,
  type AnalysisEvents,
  createAnalysisEvents,
  createClarificationEvents,
  createFixCheckEvents,
} from "../../application/events/index.ts";
import type { AnalysisInput, AnalysisStore, PassOptions } from "../../application/ports/index.ts";
import {
  allFixtures,
  FakeAnalysisModel,
  FakeCheckoutDiffs,
  FakeClarifier,
  FakeCodeParser,
  FakeCodeSearch,
  FakeGitHost,
  FakeGuardrailAdvisor,
  FakeLineHistory,
  FakeLocalCheckouts,
  FakeModelCatalog,
  FakePreferenceSuggester,
  FakePullRequestStatusSource,
  FakeRepositoryCopies,
  FakeReviewHistory,
  FakeReviewThreads,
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
  smallFeature,
  smallFeatureAnalysis,
  smallFeatureStatus,
  smallFeatureThreadList,
} from "../../application/testing/index.ts";
import { createUseCases } from "../../application/use-cases/index.ts";
import {
  type Analysis,
  AnalysisId,
  ClarificationId,
  PublicationId,
  SignalKey,
  TranscriptId,
} from "../../domain/review/index.ts";
import { createHttpApp } from "./index.ts";

const TOKEN = "session-token-0123456789abcdef";
const ATTACHMENT = "https://github.com/user-attachments/assets/771a3d24";
const HOST = "127.0.0.1:4823";
const ALLOWED_HOSTS = [HOST, "localhost:4823"];

const setupApp = (
  options: {
    model?: FakeAnalysisModel;
    store?: AnalysisStore;
    events?: AnalysisEvents;
    onlyGithub?: boolean;
    staticDir?: string;
    modelAvailable?: boolean;
    transcripts?: InMemoryTranscriptStore;
    clarifier?: FakeClarifier;
  } = {},
) => {
  const clock = new FixedClock("2026-10-21T10:00:00Z");
  const github = new FakeGitHost({ host: "github", fixtures: allFixtures, clock });
  const bitbucket = new FakeGitHost({ host: "bitbucket", fixtures: allFixtures, clock });
  const threads = new FakeReviewThreads({ host: "github", clock });
  threads.setThreads(smallFeature.pullRequest.ref, smallFeatureThreadList);
  threads.setAttachment(ATTACHMENT, { contentType: "image/png", bytes: new Uint8Array([137, 80]) });
  const statuses = new FakePullRequestStatusSource({ host: "github" });
  statuses.setStatus(smallFeature.pullRequest.ref, smallFeatureStatus);
  const store = options.store ?? new InMemoryAnalysisStore();
  const preferences = new InMemoryPreferenceStore();
  const suggester = new FakePreferenceSuggester({
    drafts: [
      {
        kind: "dont-flag",
        text: "Missing JSDoc on internal helpers",
        scope: "repo",
        evidence: ["Dismissed: Missing JSDoc on `parseConfig`, acme/shop #101"],
      },
    ],
  });
  const advisor = new FakeGuardrailAdvisor();
  const history = new FakeReviewHistory({
    host: "github",
    comments: [
      {
        pullRequest: { repo: smallFeature.pullRequest.ref.repo, number: 90 },
        path: "src/orders.ts",
        body: "This query isn't scoped to the tenant.",
        at: "2026-10-01T10:00:00.000Z",
      },
    ],
  });
  const events = options.events ?? createAnalysisEvents();
  const clarificationEvents = createClarificationEvents();
  const fixCheckEvents = createFixCheckEvents();
  const logger = new RecordingLogger();
  const useCases = createUseCases(
    {
      hosts: options.onlyGithub ? { github } : { github, bitbucket },
      tickets: new FakeTicketSource({ tickets: allFixtures.flatMap((fixture) => fixture.tickets) }),
      models: new FakeModelCatalog({
        model: options.model ?? new FakeAnalysisModel(),
        suggester,
        advisor,
        ...(options.clarifier === undefined ? {} : { clarifier: options.clarifier }),
        ...(options.modelAvailable === false
          ? { options: [fakeModelOption({ available: false, reason: "Not signed in" })] }
          : {}),
      }),
      store,
      fileCache: new InMemoryFileCache(),
      lineHistory: new FakeLineHistory(),
      lineHistoryStore: new InMemoryLineHistoryStore(),
      featureFlags: new InMemoryFeatureFlagStore(),
      transcripts: options.transcripts ?? new InMemoryTranscriptStore(),
      preferences,
      history: { github: history },
      checkouts: new FakeLocalCheckouts(),
      harnessSource: () => null,
      harnessStore: new InMemoryHarnessStore(),
      knownCheckouts: new InMemoryKnownCheckouts(),
      copies: new FakeRepositoryCopies(),
      threads: { github: threads },
      statuses: { github: statuses },
      pullRequestHistory: {},
      checkoutDiffs: new FakeCheckoutDiffs(),
      parser: new FakeCodeParser(),
      codeSearch: new FakeCodeSearch(),
      events,
      clarificationEvents,
      fixCheckEvents,
      clock,
      logger,
    },
    { version: "1.2.3" },
  );
  const app = createHttpApp({
    useCases,
    events,
    clarificationEvents,
    fixCheckEvents,
    sessionToken: TOKEN,
    allowedHosts: ALLOWED_HOSTS,
    staticDir: options.staticDir ?? null,
    logger,
  });

  /** Resolves once the analysis's code stages have ended. */
  const complete = (analysisId: AnalysisId) =>
    new Promise<void>((resolve, reject) => {
      const off = events.subscribe(analysisId, (event) => {
        if (event.type === "done") {
          off();
          resolve();
        }
      });
      // Done before subscribing, too.
      store.getAnalysis(analysisId).then((analysis) => {
        if (analysis !== null && analysis.status !== "running") {
          off();
          resolve();
        }
      }, reject);
    });

  /** A request from the UI's own tab: allowed host and the session token. */
  const request = (path: string, init: RequestInit = {}) =>
    app.request(path, {
      ...init,
      headers: { host: HOST, [TOKEN_HEADER]: TOKEN, ...init.headers },
    });

  /**
   * Calls a contract route and checks the response against the contract: the route's response
   * schema on success, and the error body with its code's status otherwise.
   */
  const call = async <N extends RouteName>(
    name: N,
    input: { params?: Record<string, string>; body?: unknown; rawBody?: string } = {},
  ) => {
    const route = routes[name];
    const response = await request(routePath(route.path, input.params ?? {}), {
      method: route.method,
      ...(input.rawBody !== undefined || input.body !== undefined
        ? {
            body: input.rawBody ?? JSON.stringify(input.body),
            headers: { "content-type": "application/json" },
          }
        : {}),
    });
    const json: unknown = await response.json();
    if (response.ok) {
      expect(response.status).toBe(200);
      // Parsing: the schema of route N gives route N's response type.
      const body = route.response.parse(json) as z.output<(typeof routes)[N]["response"]>;
      return { status: response.status, body, error: null };
    }
    const { error } = ErrorResponse.parse(json);
    expect(response.status).toBe(ERROR_STATUS[error.code]);
    return { status: response.status, body: null, error };
  };

  return {
    app,
    clock,
    github,
    bitbucket,
    threads,
    store,
    preferences,
    suggester,
    advisor,
    events,
    clarificationEvents,
    logger,
    useCases,
    request,
    call,
    complete,
  };
};

const { id } = smallFeatureAnalysis;
const { ref, url } = smallFeature.pullRequest;
const bitbucketUrl = "https://bitbucket.org/acme/payments/pull-requests/42";
const missingId = "a_0000000000000000";
const network = { kind: "network", message: "socket hang up", retryAfterSeconds: null } as const;
const eventsPath = (analysisId: string = id) => `/api/analyses/${analysisId}/events`;

const running: Analysis = { ...smallFeatureAnalysis, status: "running" };
const failed: Analysis = {
  ...smallFeatureAnalysis,
  status: "failed",
  error: { stage: "intent", code: "model-error", message: "refused" },
};

const seeded = async (
  analysis: Analysis = smallFeatureAnalysis,
  options: Parameters<typeof setupApp>[0] = {},
) => {
  const setup = setupApp(options);
  await setup.store.saveAnalysis(analysis);
  return setup;
};

const INDEX = "<!doctype html><title>megareviewer</title>";
const SCRIPT = "console.log('ui');";

/** Holds a built UI; its parent holds a file a traversal would reach. */
let root: string;
let staticDir: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "megareviewer-static-"));
  staticDir = join(root, "ui");
  await mkdir(join(staticDir, "assets"), { recursive: true });
  await writeFile(join(staticDir, "index.html"), INDEX);
  await writeFile(join(staticDir, "assets", "index-abc123.js"), SCRIPT);
  await writeFile(join(staticDir, "favicon.svg"), "<svg/>");
  await writeFile(join(root, "secret.txt"), "secret");
});

afterEach(() => {
  vi.useRealTimers();
});

const getUi = (path: string, init: RequestInit = {}) => {
  const { app } = setupApp({ staticDir });
  return app.request(path, { ...init, headers: { host: HOST } });
};

const expectSecurityHeaders = (response: Response) => {
  expect(response.headers.get("content-security-policy")).toBe(
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
      "img-src 'self' data: https:; connect-src 'self'; frame-ancestors 'none'; " +
      "base-uri 'none'; form-action 'none'",
  );
  expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
};

/** Holds the intent pass until released, so the analysis stays running. */
class GatedModel extends FakeAnalysisModel {
  readonly entered: Promise<void>;
  private enter = () => {};
  private gate = Promise.withResolvers<void>();

  constructor() {
    super();
    this.entered = new Promise((resolve) => {
      this.enter = resolve;
    });
  }

  release(): void {
    this.gate.resolve();
  }

  override async intent(input: AnalysisInput, options?: PassOptions) {
    this.enter();
    await this.gate.promise;
    return super.intent(input, options);
  }
}

/** Counts live subscriptions, to see that a closed stream unsubscribes. */
const countingEvents = () => {
  const inner = createAnalysisEvents();
  let active = 0;
  const events: AnalysisEvents = {
    emit: inner.emit,
    latestProgress: inner.latestProgress,
    subscribe(analysisId, listener) {
      active += 1;
      const unsubscribe = inner.subscribe(analysisId, listener);
      return () => {
        active -= 1;
        unsubscribe();
      };
    },
  };
  return { events, active: () => active };
};

interface SseMessage {
  readonly event: string | null;
  readonly data: string | null;
  readonly comment: string | null;
}

const parseSse = (text: string): SseMessage[] =>
  text
    .split("\n\n")
    .filter((block) => block !== "")
    .map((block) => {
      const lines = block.split("\n");
      const field = (name: string) =>
        lines.find((line) => line.startsWith(`${name}: `))?.slice(name.length + 2) ?? null;
      return { event: field("event"), data: field("data"), comment: field("") };
    });

const readChunk = async (reader: ReadableStreamDefaultReader<Uint8Array>): Promise<string> => {
  const { value } = await reader.read();
  return new TextDecoder().decode(value);
};

describe("GET /api/status", () => {
  it("reports hosts, Jira, the model and the version", async () => {
    const { call } = setupApp({ onlyGithub: true });
    const { body } = await call("getStatus");
    expect(body).toMatchObject({
      version: "1.2.3",
      hosts: { github: { configured: true, error: null }, bitbucket: { configured: false } },
      jira: { configured: true },
      model: { options: [fakeModelOption()], defaultId: fakeModelOption().id },
    });
  });
});

describe("GET /api/review-activity", () => {
  it("answers nothing on an empty store", async () => {
    const { call } = setupApp();
    expect((await call("getReviewActivity")).body).toEqual({ reviews: [], comments: [] });
  });
});

describe("GET /api/pull-requests", () => {
  it("lists every host's PRs and the hosts that failed", async () => {
    const { call, bitbucket } = setupApp();
    bitbucket.failNext("listPullRequests", network);
    const { body } = await call("listPullRequests");
    expect(body?.items.length).toBeGreaterThan(0);
    expect(body?.items.every((item) => item.ref.repo.host === "github")).toBe(true);
    expect(body?.errors).toEqual([{ host: "bitbucket", message: "socket hang up" }]);
  });
});

describe("POST /api/analyses", () => {
  it("starts an analysis that runs to completion", async () => {
    const { call } = setupApp();
    const { body } = await call("startAnalysis", { body: { url } });
    const analysisId = body?.analysisId ?? "";
    await vi.waitFor(async () => {
      const view = await call("getAnalysis", { params: { id: analysisId } });
      expect(view.body?.analysis.status).toBe("complete");
    });
  });

  it("rejects a body that isn't valid", async () => {
    const { call } = setupApp();
    expect((await call("startAnalysis", { body: {} })).error).toEqual({
      code: "bad-request",
      message: "body.url: Invalid input: expected string, received undefined",
    });
    expect((await call("startAnalysis", { rawBody: "{" })).error).toEqual({
      code: "bad-request",
      message: "The body isn't valid JSON",
    });
    expect((await call("startAnalysis")).error?.code).toBe("bad-request");
  });

  it("maps each use-case error to its status", async () => {
    const { call, github } = setupApp({ onlyGithub: true });
    const start = async (prUrl: string) =>
      (await call("startAnalysis", { body: { url: prUrl } })).error;

    expect((await start("https://gitlab.com/acme/shop/-/merge_requests/1"))?.code).toBe(
      "unsupported-url",
    );
    expect(await start(bitbucketUrl)).toEqual({
      code: "host-not-configured",
      message: "Bitbucket Cloud isn't configured",
    });
    expect((await start("https://github.com/acme/none/pull/1"))?.code).toBe("not-found");
    github.failNext("getPullRequest", network);
    expect(await start(url)).toEqual({ code: "host-error", message: "socket hang up" });
  });
});

describe("GET /api/analyses/:id", () => {
  it("returns the analysis view", async () => {
    const { call } = await seeded();
    const { body } = await call("getAnalysis", { params: { id } });
    expect(body).toEqual({
      analysis: smallFeatureAnalysis,
      pointReviews: [],
      clarifications: [],
      publication: null,
      isAuthor: false,
      currentUserId: "lee-park",
      stale: false,
      otherAnalyses: [],
      lineHistory: null,
    });
  });

  it("rejects a malformed ID and reports an unknown one", async () => {
    const { call } = await seeded();
    expect((await call("getAnalysis", { params: { id: "nope" } })).error?.code).toBe("bad-request");
    expect((await call("getAnalysis", { params: { id: missingId } })).error).toEqual({
      code: "not-found",
      message: `No analysis ${missingId}`,
    });
  });
});

describe("GET /api/analyses/:id/files/:side/:path", () => {
  it("serves a changed file, its path one encoded segment", async () => {
    const { call, request } = await seeded();
    const params = { id, side: "head", path: "src/services/receipts.ts" };
    const { body } = await call("getFileContent", { params });
    expect(body).toEqual({ content: smallFeature.headFiles["src/services/receipts.ts"] });
    const unencoded = await request(`/api/analyses/${id}/files/head/src/services/receipts.ts`);
    expect(unencoded.status).toBe(404);
  });

  it("rejects an unknown side", async () => {
    const { call } = await seeded();
    const params = { id, side: "middle", path: "config/app.yaml" };
    expect((await call("getFileContent", { params })).error?.code).toBe("bad-request");
  });
});

describe("POST /api/analyses/:id/retry", () => {
  it("re-runs a failed analysis", async () => {
    const { call } = await seeded(failed);
    const { body } = await call("retryAnalysis", { params: { id } });
    expect(body).toEqual({ analysisId: id });
  });

  it("reports each error", async () => {
    const { call, github } = await seeded(failed);
    expect((await call("retryAnalysis", { params: { id: "nope" } })).error?.code).toBe(
      "bad-request",
    );
    expect((await call("retryAnalysis", { params: { id: missingId } })).error?.code).toBe(
      "not-found",
    );
    github.failNext("getPullRequest", network);
    expect((await call("retryAnalysis", { params: { id } })).error?.code).toBe("host-error");

    const complete = await seeded();
    expect((await complete.call("retryAnalysis", { params: { id } })).error).toEqual({
      code: "bad-request",
      message: "Only a failed analysis can be retried",
    });
  });
});

describe("PUT /api/analyses/:id/points/:pointId", () => {
  it("records the point's state", async () => {
    const { call } = await seeded();
    const { body } = await call("putPointState", {
      params: { id, pointId: "f1" },
      body: { state: "raised" },
    });
    expect(body).toEqual({
      pointId: "f1",
      state: "raised",
      updatedAt: "2026-10-21T10:00:00.000Z",
    });
    const view = await call("getAnalysis", { params: { id } });
    expect(view.body?.pointReviews).toEqual([body]);
  });

  it("validates params and body", async () => {
    const { call } = await seeded();
    const put = async (pointId: string, body: unknown) =>
      (await call("putPointState", { params: { id, pointId }, body })).error?.code;
    expect(await put("x1", { state: "raised" })).toBe("bad-request");
    expect(await put("d1", { state: "approved" })).toBe("bad-request");
    expect(await put("d1", {})).toBe("bad-request");
  });

  it("needs a point of a complete analysis", async () => {
    const complete = await seeded();
    const state = { state: "raised" };
    expect(
      (await complete.call("putPointState", { params: { id, pointId: "f99" }, body: state })).error
        ?.code,
    ).toBe("not-found");
    const notComplete = await seeded(running);
    expect(
      (await notComplete.call("putPointState", { params: { id, pointId: "f1" }, body: state }))
        .error?.code,
    ).toBe("analysis-not-complete");
  });
});

describe("POST /api/analyses/:id/publication/preview", () => {
  it("returns what publishing would post", async () => {
    const { call } = await seeded();
    const { body } = await call("previewPublication", {
      params: { id },
      body: { summary: "Looks good" },
    });
    expect(body?.verdict).toBe("comment");
    expect(body?.summary).toContain("Looks good");
  });

  it("reports each error", async () => {
    const { call } = await seeded(running);
    expect((await call("previewPublication", { params: { id }, body: {} })).error?.code).toBe(
      "bad-request",
    );
    expect(
      (await call("previewPublication", { params: { id }, body: { summary: "" } })).error?.code,
    ).toBe("analysis-not-complete");
    expect(
      (await call("previewPublication", { params: { id: missingId }, body: { summary: "" } })).error
        ?.code,
    ).toBe("not-found");
  });
});

describe("POST /api/analyses/:id/publication", () => {
  const publish = {
    publicationId: PublicationId.parse("00000000-0000-4000-8000-000000000001"),
    summary: "Ship it",
    allowStale: false,
  };

  it("publishes a review once and returns the receipt, and another under another ID", async () => {
    const { call, github } = await seeded();
    const first = await call("publish", { params: { id }, body: publish });
    const repeated = await call("publish", { params: { id }, body: publish });
    expect(first.body?.url).toMatch(/^https:\/\//);
    expect(repeated.body).toEqual(first.body);
    expect(github.publishAttempts).toHaveLength(1);

    const approval = await call("publish", {
      params: { id },
      body: {
        ...publish,
        publicationId: PublicationId.parse("00000000-0000-4000-8000-000000000002"),
        summary: "",
        verdict: "approve",
      },
    });
    expect(approval.error).toBeNull();
    expect(github.publishAttempts.map((attempt) => attempt.publication.verdict)).toEqual([
      "comment",
      "approve",
    ]);
  });

  it("revokes the approval at DELETE /approval", async () => {
    const { call, github } = await seeded();
    await call("publish", { params: { id }, body: { ...publish, verdict: "approve" } });
    expect(github.approves(smallFeature.pullRequest.ref)).toBe(true);

    const revoked = await call("revokeApproval", { params: { id } });
    expect(revoked).toMatchObject({ body: {}, error: null });
    expect(github.approves(smallFeature.pullRequest.ref)).toBe(false);
  });

  it("refuses a stale analysis unless allowed", async () => {
    const { call, github } = await seeded();
    github.setHeadSha(ref, "2".repeat(40));
    expect((await call("publish", { params: { id }, body: publish })).error?.code).toBe(
      "stale-analysis",
    );
    const allowed = await call("publish", {
      params: { id },
      body: { ...publish, allowStale: true },
    });
    expect(allowed.error).toBeNull();
  });

  it("reports each other error", async () => {
    const { call, github } = await seeded();
    expect((await call("publish", { params: { id }, body: { summary: "" } })).error?.code).toBe(
      "bad-request",
    );
    github.failNext("getPullRequest", network);
    expect((await call("publish", { params: { id }, body: publish })).error?.code).toBe(
      "host-error",
    );
    const notComplete = await seeded(running);
    expect((await notComplete.call("publish", { params: { id }, body: publish })).error?.code).toBe(
      "analysis-not-complete",
    );
  });

  it("needs the PR's host", async () => {
    const { call, store } = setupApp({ onlyGithub: true });
    const onBitbucket: Analysis = {
      ...smallFeatureAnalysis,
      key: {
        ...smallFeatureAnalysis.key,
        ref: { ...ref, repo: { ...ref.repo, host: "bitbucket" } },
      },
    };
    await store.saveAnalysis(onBitbucket);
    expect((await call("publish", { params: { id }, body: publish })).error?.code).toBe(
      "host-not-configured",
    );
  });
});

describe("errors outside the use cases", () => {
  it("answers an unknown API route with not-found", async () => {
    const { request } = setupApp();
    const response = await request("/api/nope");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: { code: "not-found", message: "No route GET /api/nope" },
    });
  });

  it("hides an unexpected exception behind a generic 500 and logs its stack", async () => {
    class BrokenStore extends InMemoryAnalysisStore {
      override async getAnalysis(): Promise<Analysis | null> {
        throw new Error("disk on fire");
      }
    }
    const { call, logger } = setupApp({ store: new BrokenStore() });
    expect((await call("getAnalysis", { params: { id } })).error).toEqual({
      code: "internal",
      message: "Something went wrong on the server",
    });
    const logged = logger.entries.find((entry) => entry.message === "request failed");
    expect(logged?.level).toBe("error");
    expect(String(logged?.fields?.error)).toContain("disk on fire");
  });
});

describe("the session token", () => {
  it("is required on every API route", async () => {
    const { app } = await seeded();
    const missing = await app.request("/api/status", { headers: { host: HOST } });
    expect(missing.status).toBe(401);
    expect(await missing.json()).toEqual({
      error: { code: "unauthorized", message: "Missing or wrong session token" },
    });

    for (const token of ["wrong", `${TOKEN}x`, TOKEN.slice(1)]) {
      const wrong = await app.request("/api/status", {
        headers: { host: HOST, [TOKEN_HEADER]: token },
      });
      expect(wrong.status).toBe(401);
    }

    const right = await app.request("/api/status", {
      headers: { host: HOST, [TOKEN_HEADER]: TOKEN },
    });
    expect(right.status).toBe(200);
  });

  it("is checked before routing, so unknown API routes don't leak", async () => {
    const { app } = setupApp();
    const response = await app.request("/api/nope", { headers: { host: HOST } });
    expect(response.status).toBe(401);
  });

  it("may be a query parameter on the events route only", async () => {
    const { app } = await seeded();
    const events = await app.request(`${eventsPath()}?token=${TOKEN}`, { headers: { host: HOST } });
    expect(events.status).toBe(200);
    expect(await events.text()).toBe("event: done\ndata: {}\n\n");

    const wrongQuery = await app.request(`${eventsPath()}?token=wrong`, {
      headers: { host: HOST },
    });
    expect(wrongQuery.status).toBe(401);
    const otherRoute = await app.request(`/api/analyses/${id}?token=${TOKEN}`, {
      headers: { host: HOST },
    });
    expect(otherRoute.status).toBe(401);
    const otherMethod = await app.request(`${eventsPath()}?token=${TOKEN}`, {
      method: "POST",
      headers: { host: HOST },
    });
    expect(otherMethod.status).toBe(401);
  });

  it("isn't needed for the UI's files", async () => {
    const { app } = setupApp({ staticDir });
    for (const path of ["/review/a_1", "/pr/github/acme/shop/128"]) {
      const response = await app.request(path, { headers: { host: HOST } });
      expect(response.status).toBe(200);
      expectSecurityHeaders(response);
    }
  });

  it("can't be sent or read from another origin: nothing answers CORS", async () => {
    const { app } = await seeded();
    // A page elsewhere can only send the token header after a preflight the server must allow.
    const preflight = await app.request("/api/status", {
      method: "OPTIONS",
      headers: {
        host: HOST,
        origin: "https://evil.example",
        "access-control-request-method": "GET",
        "access-control-request-headers": TOKEN_HEADER,
      },
    });
    // A simple request goes without a preflight, so it can't carry the token, and its answer
    // can't be read.
    const simple = await app.request("/api/analyses", {
      method: "POST",
      headers: { host: HOST, origin: "https://evil.example", "content-type": "text/plain" },
      body: JSON.stringify({ url: "https://github.com/acme/shop/pull/1" }),
    });
    expect(simple.status).toBe(401);
    for (const response of [preflight, simple]) {
      expect(response.status).not.toBe(204);
      expect(
        [...response.headers.keys()].filter((name) => name.startsWith("access-control-")),
      ).toEqual([]);
    }
  });
});

describe("the host check", () => {
  it("answers the allowed hosts, in any case", async () => {
    const { app } = setupApp();
    for (const host of [HOST, "localhost:4823", "LOCALHOST:4823"]) {
      const response = await app.request("/api/status", {
        headers: { host, [TOKEN_HEADER]: TOKEN },
      });
      expect(response.status).toBe(200);
    }
  });

  it("refuses a foreign or missing host, even with the token", async () => {
    const { app } = setupApp();
    for (const host of ["evil.example:4823", "127.0.0.1:4824", "localhost"]) {
      const response = await app.request("/api/status", {
        headers: { host, [TOKEN_HEADER]: TOKEN },
      });
      expect(response.status).toBe(403);
      expect(await response.text()).toBe("Forbidden host");
      expectSecurityHeaders(response);
    }
    const missing = await app.request("/api/status", { headers: { [TOKEN_HEADER]: TOKEN } });
    expect(missing.status).toBe(403);
  });
});

describe("security headers", () => {
  it("are on API responses, errors and static files", async () => {
    const { app, request } = await seeded(smallFeatureAnalysis, { staticDir });

    expectSecurityHeaders(await request("/api/status"));
    expectSecurityHeaders(await request("/api/analyses/nope"));
    expectSecurityHeaders(await request("/api/nope"));
    expectSecurityHeaders(await app.request("/api/status", { headers: { host: HOST } }));
    expectSecurityHeaders(await request(eventsPath()));
    expectSecurityHeaders(await app.request("/", { headers: { host: HOST } }));
  });
});

describe("the request log", () => {
  it("records method, path, status and duration, never the token", async () => {
    const { app, logger } = await seeded();
    await app.request(`${eventsPath()}?token=${TOKEN}`, { headers: { host: HOST } });
    await app.request("/api/status", { headers: { host: HOST, [TOKEN_HEADER]: TOKEN } });
    await app.request("/api/status", { headers: { host: HOST, [TOKEN_HEADER]: "wrong" } });

    const requests = logger.entries.filter((entry) => entry.message === "request");
    expect(requests.map((entry) => entry.fields)).toEqual([
      { method: "GET", path: eventsPath(), status: 200, durationMs: expect.any(Number) },
      { method: "GET", path: "/api/status", status: 200, durationMs: expect.any(Number) },
      { method: "GET", path: "/api/status", status: 401, durationMs: expect.any(Number) },
    ]);
    expect(JSON.stringify(logger.entries)).not.toContain(TOKEN);
  });
});

describe("the pull request status route", () => {
  it("reads where the PR stands from its host", async () => {
    const { call } = await seeded();
    const status = await call("getPullRequestStatus", { params: { id } });
    expect(status.status).toBe(200);
    expect(status.body).toEqual(smallFeatureStatus);
  });
});

describe("the since-your-review route", () => {
  it("answers none for a PR the reviewer hasn't reviewed", async () => {
    const { call } = await seeded();
    const delta = await call("getSinceLastReview", { params: { id } });
    expect(delta.status).toBe(200);
    expect(delta.body).toEqual({ delta: null });
  });
});

describe("the fix check routes", () => {
  it("answer no thread and start nothing for a PR the reviewer hasn't reviewed", async () => {
    const { call } = await seeded();
    const checks = await call("checkFixes", { params: { id } });
    expect(checks.body).toEqual({ lastReviewHead: null, threads: [], unchecked: null });
    const again = await call("recheckFix", { params: { id, threadId: "PRRT_cache" } });
    expect(again.error?.code).toBe("not-found");
  });

  it("stream the stored checks, then idle, with the token in the query", async () => {
    const { app } = await seeded();
    const response = await app.request(`/api/analyses/${id}/fix-checks/events?token=${TOKEN}`, {
      headers: { host: HOST },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    expect(parseSse(await response.text()).map((message) => message.event)).toEqual(["idle"]);
    const missing = await app.request(
      "/api/analyses/a_0000000000000000/fix-checks/events?token=" + TOKEN,
      { headers: { host: HOST } },
    );
    expect(missing.status).toBe(404);
    const bad = await app.request(`/api/analyses/nope/fix-checks/events?token=${TOKEN}`, {
      headers: { host: HOST },
    });
    expect(bad.status).toBe(400);
  });
});

describe("the thread routes", () => {
  it("read, reply and resolve", async () => {
    const { call } = await seeded();
    const list = await call("getThreads", { params: { id } });
    expect(list.body?.threads).toHaveLength(smallFeatureThreadList.threads.length);
    const reply = await call("replyToThread", {
      params: { id, threadId: "PRRT_cache" },
      body: { body: "Capped." },
    });
    expect(reply.body?.body).toBe("Capped.");
    const resolved = await call("resolveThread", {
      params: { id, threadId: "PRRT_cache" },
      body: { resolved: true },
    });
    expect(resolved.body).toEqual({ resolved: true });
  });

  it("posts one comment on a line at once", async () => {
    const { call } = await seeded();
    const hunk = smallFeatureAnalysis.files
      .flatMap((file) => file.hunks)
      .find((one) => one.lines.some((line) => line.kind === "add"));
    const line = hunk?.lines.find((one) => one.kind === "add")?.newLine;
    if (hunk === undefined || line == null) throw new Error("small-feature has an added line");
    const posted = await call("postComment", {
      params: { id },
      body: { hunkId: hunk.id, side: "new", line, body: "Why 600?" },
    });
    expect(posted.body).toEqual({});
    const list = await call("getThreads", { params: { id } });
    expect(list.body?.threads.at(-1)?.comments[0]?.body).toBe("Why 600?");
  });

  it("rejects an empty reply and a malformed thread ID", async () => {
    const { call } = await seeded();
    const bad = [
      await call("replyToThread", { params: { id, threadId: "PRRT_cache" }, body: { body: "  " } }),
      await call("resolveThread", { params: { id, threadId: "a b" }, body: { resolved: true } }),
    ];
    expect(bad.map((one) => one.error?.code)).toEqual(["bad-request", "bad-request"]);
  });
});

describe("the preference routes", () => {
  const repo = ref.repo;
  const dismissed = {
    kind: "dismissed",
    at: "2026-10-21T09:00:00.000Z",
    pullRequest: ref,
    pointKind: "finding",
    title: "Missing JSDoc on `parseConfig`",
    text: "",
    path: "src/config.ts",
  } as const;

  it("lists the feature flags, switches one and answers not-found for an unknown one", async () => {
    const { call } = await seeded();
    expect((await call("getFeatureFlags")).body?.flags).toEqual([
      expect.objectContaining({ name: "line-history", enabled: false }),
      expect.objectContaining({ name: "code-search", enabled: false }),
      expect.objectContaining({ name: "fix-check", enabled: false }),
    ]);
    const switched = await call("setFeatureFlag", {
      params: { name: "line-history" },
      body: { enabled: true },
    });
    expect(switched.body).toMatchObject({ name: "line-history", enabled: true });
    expect((await call("getFeatureFlags")).body?.flags[0]?.enabled).toBe(true);
    const unknown = await call("setFeatureFlag", {
      params: { name: "time-travel" },
      body: { enabled: true },
    });
    expect(unknown.status).toBe(404);
  });

  it("add, list, change and delete a preference", async () => {
    const { call } = await seeded();
    const added = await call("addPreference", {
      body: { kind: "look-for", text: " Tenant isolation ", scope: { kind: "repo", repo } },
    });
    expect(added.body).toMatchObject({
      kind: "look-for",
      text: "Tenant isolation",
      scope: { kind: "repo", repo },
      source: "written",
      enabled: true,
    });
    const preferenceId = added.body?.id ?? "";

    const listed = await call("getPreferences");
    expect(listed.body).toEqual({
      preferences: [added.body],
      proposals: [],
      repositories: [
        {
          repo,
          guidelineFiles: [],
          guidelineNote: null,
          harnessCut: null,
          harnessSkipped: [],
          harnessNote: null,
        },
      ],
    });

    const changed = await call("updatePreference", {
      params: { preferenceId },
      body: { kind: "dont-flag", enabled: false },
    });
    expect(changed.body).toMatchObject({
      kind: "dont-flag",
      text: "Tenant isolation",
      enabled: false,
    });

    expect((await call("deletePreference", { params: { preferenceId } })).body).toEqual({});
    expect((await call("getPreferences")).body?.preferences).toEqual([]);
    expect((await call("deletePreference", { params: { preferenceId } })).error?.code).toBe(
      "not-found",
    );
  });

  it("saves a rule from a point as learned", async () => {
    const { call } = setupApp();
    const added = await call("addPreference", {
      body: { kind: "dont-flag", text: "Naming", scope: { kind: "global" }, source: "learned" },
    });
    expect(added.body?.source).toBe("learned");
  });

  it("refuses the 51st enabled preference of a scope with a message", async () => {
    const { call } = setupApp();
    const body = { kind: "look-for", scope: { kind: "global" } };
    for (let n = 0; n < 50; n += 1)
      await call("addPreference", { body: { ...body, text: `Rule ${n}` } });

    const refused = await call("addPreference", { body: { ...body, text: "One more" } });

    expect(refused.error).toEqual({
      code: "bad-request",
      message:
        "50 preferences are already enabled for every repository: switch one off or delete it first",
    });
  });

  it("suggest a repository's preferences from its signals and the host's comments, then accept one with an edit and reject the next", async () => {
    const { call, preferences, suggester } = setupApp();
    await preferences.recordSignal(SignalKey.parse("point:a:f1"), dismissed);

    const suggested = await call("suggestPreferences", {
      body: { repo, optionId: fakeModelOption().id },
    });
    expect(suggested.body).toMatchObject({
      proposals: [
        {
          text: "Missing JSDoc on internal helpers",
          source: "learned",
          scope: { kind: "repo", repo },
        },
      ],
      signals: 1,
      comments: 1,
      pullRequests: 1,
    });
    expect(suggester.calls.map((input) => [input.signals.length, input.comments.length])).toEqual([
      [1, 1],
    ]);
    const proposalId = suggested.body?.proposals[0]?.id ?? "";
    expect((await call("getPreferences")).body?.proposals).toEqual(suggested.body?.proposals);

    const accepted = await call("decideProposal", {
      params: { proposalId },
      body: { decision: "accept", text: "JSDoc on helpers", scope: { kind: "global" } },
    });
    expect(accepted.body?.preference).toMatchObject({
      kind: "dont-flag",
      text: "JSDoc on helpers",
      scope: { kind: "global" },
      source: "learned",
      enabled: true,
    });
    expect((await call("getPreferences")).body?.proposals).toEqual([]);
    const again = await call("decideProposal", {
      params: { proposalId },
      body: { decision: "reject" },
    });
    expect(again.error?.code).toBe("bad-request");

    suggester.script({
      ok: true,
      value: [{ kind: "look-for", text: "Retries without backoff", scope: "global", evidence: [] }],
    });
    const next = await call("suggestPreferences", { body: { repo } });
    expect(next.body?.proposals[0]?.scope).toEqual({ kind: "global" });
    const rejected = await call("decideProposal", {
      params: { proposalId: next.body?.proposals[0]?.id ?? "" },
      body: { decision: "reject" },
    });
    expect(rejected.body).toEqual({ preference: null });
  });

  it("read the signals alone where the host has no past reviews, and call no model for nothing", async () => {
    const { call, preferences, suggester } = setupApp();
    const payments = { host: "bitbucket", owner: "acme", repo: "payments" } as const;
    await preferences.recordSignal(SignalKey.parse("point:b:f1"), {
      ...dismissed,
      pullRequest: { repo: payments, number: 4 },
    });

    const signalsOnly = await call("suggestPreferences", { body: { repo: payments } });
    const nothing = await call("suggestPreferences", { body: { repo: { ...repo, repo: "api" } } });

    expect(signalsOnly.body).toMatchObject({ signals: 1, comments: 0, pullRequests: 0 });
    expect(nothing.body).toEqual({ proposals: [], signals: 0, comments: 0, pullRequests: 0 });
    expect(suggester.calls).toHaveLength(1);
  });

  it("answer model-unavailable, with why, when the option can't run", async () => {
    const { call } = setupApp({ modelAvailable: false });

    const suggested = await call("suggestPreferences", { body: { repo } });

    expect(suggested.error).toEqual({
      code: "model-unavailable",
      message: "Sonnet 5.5 through Claude Code can't run: Not signed in",
    });
  });

  it("switch a repository's guideline file, which isn't taken for a preference's id", async () => {
    const { call, preferences } = setupApp();

    const switched = await call("setGuidelineSwitch", {
      body: { repo, path: "CLAUDE.md", enabled: true },
    });

    expect(switched.body).toMatchObject({ repo, guidelineFiles: null });
    expect(await preferences.getGuidelineSwitches(repo)).toEqual(new Map([["CLAUDE.md", true]]));
  });

  it("say where the harness of an analysis stands, or that there's no such analysis", async () => {
    const { call } = await seeded();
    const { body } = await call("getHarness", { params: { id: smallFeatureAnalysis.id } });
    expect(body).toEqual({ status: "none", inPrompt: [], onRequest: 0 });
    const unknown = await call("getHarness", { params: { id: "a_0000000000000000" } });
    expect(unknown.error?.code).toBe("not-found");
  });

  it("validate params and bodies", async () => {
    const { call } = setupApp();
    const scope = { kind: "global" };
    const bad = [
      await call("addPreference", { body: { kind: "look-for", text: "  ", scope } }),
      await call("addPreference", { body: { kind: "ignore", text: "Naming", scope } }),
      await call("addPreference", {
        body: { kind: "look-for", text: "Naming", scope, source: "imported" },
      }),
      await call("updatePreference", { params: { preferenceId: "p1" }, body: { enabled: true } }),
      await call("updatePreference", {
        params: { preferenceId: "pref_0123456789abcdef" },
        body: { text: "x".repeat(301) },
      }),
      await call("deletePreference", { params: { preferenceId: "guidelines" } }),
      await call("decideProposal", {
        params: { proposalId: "prop_1" },
        body: { decision: "accept" },
      }),
      await call("decideProposal", {
        params: { proposalId: "prop_0123456789abcdef" },
        body: { decision: "maybe" },
      }),
      await call("suggestPreferences", { body: {} }),
      await call("suggestPreferences", { body: { repo, optionId: "not an option" } }),
      await call("setGuidelineSwitch", { body: { repo, path: "docs/STYLE.md", enabled: true } }),
    ];
    expect(bad.map((one) => one.error?.code)).toEqual(bad.map(() => "bad-request"));

    const unknown = [
      await call("updatePreference", {
        params: { preferenceId: "pref_0123456789abcdef" },
        body: { enabled: false },
      }),
      await call("decideProposal", {
        params: { proposalId: "prop_0123456789abcdef" },
        body: { decision: "reject" },
      }),
    ];
    expect(unknown.map((one) => one.error?.code)).toEqual(["not-found", "not-found"]);
  });
});

describe("GET /api/analyses/:id/attachment", () => {
  const path = (url: string, token?: string) =>
    `/api/analyses/${id}/attachment?${new URLSearchParams({ url, ...(token === undefined ? {} : { token }) })}`;

  it("serves the host's attachment with its type, taking the token in the query", async () => {
    const { app } = await seeded();
    const response = await app.request(path(ATTACHMENT, TOKEN), { headers: { host: HOST } });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("cache-control")).toBe("private, max-age=3600");
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([137, 80]);
  });

  it("serves a byte range, so a video can seek", async () => {
    const { app } = await seeded();
    const ranged = await app.request(path(ATTACHMENT, TOKEN), {
      headers: { host: HOST, range: "bytes=1-" },
    });
    expect(ranged.status).toBe(206);
    expect(ranged.headers.get("content-range")).toBe("bytes 1-1/2");
    expect(ranged.headers.get("accept-ranges")).toBe("bytes");
    expect([...new Uint8Array(await ranged.arrayBuffer())]).toEqual([80]);
    const past = await app.request(path(ATTACHMENT, TOKEN), {
      headers: { host: HOST, range: "bytes=5-" },
    });
    expect(past.status).toBe(416);
    expect(past.headers.get("content-range")).toBe("bytes */2");
  });

  it("refuses a missing token, a URL that isn't the host's, and one that isn't https", async () => {
    const { app, request } = await seeded();
    expect((await app.request(path(ATTACHMENT), { headers: { host: HOST } })).status).toBe(401);
    expect((await request(path("https://evil.test/pixel.png"))).status).toBe(404);
    expect((await request(path("http://github.com/user-attachments/assets/1"))).status).toBe(400);
    expect((await request(`/api/analyses/${id}/attachment`)).status).toBe(400);
    expect((await request(path(ATTACHMENT).replace(id, "nope"))).status).toBe(400);
  });
});

describe("GET /api/analyses/:id/transcripts/:transcript", () => {
  const transcript = TranscriptId.parse("intent-1-1792573200000");
  const path = (name: string, token?: string) =>
    `/api/analyses/${id}/transcripts/${name}${token === undefined ? "" : `?token=${token}`}`;

  it("serves a call's transcript as plain text, taking the token in the query", async () => {
    const transcripts = new InMemoryTranscriptStore();
    await transcripts.save(id, transcript, "intent, attempt 1\n\n━━ System ━━\n<b>PR</b>\n");
    const { app } = await seeded(smallFeatureAnalysis, { transcripts });
    const response = await app.request(path(transcript, TOKEN), { headers: { host: HOST } });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await response.text()).toBe("intent, attempt 1\n\n━━ System ━━\n<b>PR</b>\n");
  });

  it("refuses a missing token and a name that isn't a transcript's, and has none it wasn't given", async () => {
    const { app, request } = await seeded();
    expect((await app.request(path(transcript), { headers: { host: HOST } })).status).toBe(401);
    expect((await request(path("..%2Fdb.sqlite"))).status).toBe(400);
    expect((await request(path(transcript))).status).toBe(404);
  });
});

describe("POST /api/analyses/:id/model", () => {
  it("runs the steps pass only when the body asks for the tour", async () => {
    for (const tour of [undefined, true]) {
      const model = new GatedModel();
      const { call, complete, events } = setupApp({ model });
      const started = await call("startAnalysis", { body: { url: smallFeature.pullRequest.url } });
      const analysisId = AnalysisId.parse(started.body?.analysisId ?? "");
      await complete(analysisId);
      const ended = new Promise<void>((resolve) => {
        events.subscribe(analysisId, (event) => {
          if (event.type === "done") resolve();
        });
      });
      await call("runModel", {
        params: { id: analysisId },
        ...(tour === undefined ? {} : { body: { tour } }),
      });
      model.release();
      await ended;
      expect(model.callsTo("steps")).toHaveLength(tour === true ? 1 : 0);
    }
  });

  it("runs the findings pass at the effort the body asks for, high without one", async () => {
    for (const findingsEffort of [undefined, "medium"] as const) {
      const model = new GatedModel();
      const { call, complete, events, store } = setupApp({ model });
      const started = await call("startAnalysis", { body: { url: smallFeature.pullRequest.url } });
      const analysisId = AnalysisId.parse(started.body?.analysisId ?? "");
      await complete(analysisId);
      const ended = new Promise<void>((resolve) => {
        events.subscribe(analysisId, (event) => {
          if (event.type === "done") resolve();
        });
      });
      await call("runModel", {
        params: { id: analysisId },
        ...(findingsEffort === undefined ? {} : { body: { findingsEffort } }),
      });
      model.release();
      await ended;
      expect(model.callsTo("findings").map((one) => one.options?.effort)).toEqual([
        findingsEffort ?? "high",
      ]);
      expect((await store.getAnalysis(analysisId))?.findingsEffort).toBe(findingsEffort ?? "high");
    }
  });
});

/** The fixture's run, on the option the fake catalog serves. */
const asked: Analysis = {
  ...smallFeatureAnalysis,
  modelOption: {
    provider: "claude-code",
    providerName: "Claude Code",
    model: "claude-sonnet-5-5",
    modelName: "Sonnet 5.5",
    family: "Claude",
  },
};

describe("POST /api/analyses/:id/points/:pointId/clarifications", () => {
  it("answers with the question, answering, and refuses a second on the point meanwhile", async () => {
    const clarifier = new FakeClarifier();
    const release = clarifier.hold();
    const { call } = await seeded(asked, { clarifier });
    const params = { id, pointId: "f1" };
    const first = await call("askAboutPoint", { params, body: { question: "  Why?  " } });
    expect(first.body).toMatchObject({ pointId: "f1", question: "Why?", state: "answering" });
    const second = await call("askAboutPoint", { params, body: { question: "And?" } });
    expect(second.status).toBe(409);
    expect(second.error?.code).toBe("conflict");
    release();
  });

  it("rejects an empty or too long question", async () => {
    const { call } = await seeded(asked);
    const params = { id, pointId: "f1" };
    expect((await call("askAboutPoint", { params, body: { question: " " } })).status).toBe(400);
    const long = "x".repeat(2_001);
    expect((await call("askAboutPoint", { params, body: { question: long } })).status).toBe(400);
  });
});

describe("GET /api/analyses/:id/clarifications/:clarificationId/events", () => {
  const eventsOf = (clarificationId: string) =>
    `/api/analyses/${id}/clarifications/${clarificationId}/events`;

  it("streams the answer so far, then answered with the clarification, the token in the query", async () => {
    const clarifier = new FakeClarifier();
    const release = clarifier.hold();
    const { call, app } = await seeded(asked, { clarifier });
    const posted = await call("askAboutPoint", {
      params: { id, pointId: "f1" },
      body: { question: "Why an hour?" },
    });
    const clarificationId = posted.body?.id ?? "";
    const response = await app.request(`${eventsOf(clarificationId)}?token=${TOKEN}`, {
      headers: { host: HOST },
    });
    expect(response.status).toBe(200);
    release();
    const messages = parseSse(await response.text());
    const answer = "Answer to: Why an hour?";
    expect(messages.map((message) => message.event)).toEqual(["text", "text", "text", "answered"]);
    expect(messages[0]?.data).toBe(JSON.stringify({ text: answer.slice(0, 8) }));
    const end = JSON.parse(messages.at(-1)?.data ?? "{}");
    expect(end.clarification).toMatchObject({ state: "answered", answer });
  });

  it("sends an ended clarification's end alone, and not-found for an unknown one", async () => {
    const clarifier = new FakeClarifier();
    clarifier.script({ ok: false, error: { kind: "overloaded", message: "Overloaded" } });
    const { call, request, clarificationEvents } = await seeded(asked, { clarifier });
    const posted = await call("askAboutPoint", {
      params: { id, pointId: "f1" },
      body: { question: "Why?" },
    });
    const clarificationId = ClarificationId.parse(posted.body?.id);
    await new Promise<void>((resolve) => {
      const leave = clarificationEvents.subscribe(clarificationId, (event) => {
        if (event.type === "ended") {
          leave();
          resolve();
        }
      });
    });
    const messages = parseSse(await (await request(eventsOf(clarificationId))).text());
    expect(messages.map((message) => message.event)).toEqual(["failed"]);
    expect((await request(eventsOf("c_0000000000000000"))).status).toBe(404);
    expect((await request(eventsOf("nope"))).status).toBe(400);
  });
});

describe("GET /api/analyses/:id/events", () => {
  it("forwards a running analysis's events in order, then done", async () => {
    const model = new GatedModel();
    const { call, request, events, complete } = setupApp({ model });
    const started = await call("startAnalysis", { body: { url: smallFeature.pullRequest.url } });
    const analysisId = started.body?.analysisId ?? "";
    await complete(AnalysisId.parse(analysisId));
    await call("runModel", { params: { id: analysisId } });
    await model.entered;

    const response = await request(eventsPath(analysisId));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    const seen: AnalysisEvent[] = [];
    events.subscribe(AnalysisId.parse(analysisId), (event) => seen.push(event));
    model.release();

    const messages = parseSse(await response.text());
    expect(seen.length).toBeGreaterThan(2);
    expect(messages).toEqual(
      seen.map((event) =>
        event.type === "done"
          ? { event: "done", data: "{}", comment: null }
          : event.type === "progress"
            ? {
                event: "progress",
                data: JSON.stringify({ findings: event.findings }),
                comment: null,
              }
            : {
                event: "updated",
                data: JSON.stringify({ stage: event.stage, status: event.status }),
                comment: null,
              },
      ),
    );
    expect(messages.at(-1)?.event).toBe("done");
  });

  it("starts a stream opened while findings are written with the list so far", async () => {
    const model = new GatedModel();
    const { call, request, events, complete } = setupApp({ model });
    const started = await call("startAnalysis", { body: { url: smallFeature.pullRequest.url } });
    const analysisId = AnalysisId.parse(started.body?.analysisId ?? "");
    await complete(analysisId);
    await call("runModel", { params: { id: analysisId } });
    await model.entered;
    const written = [{ title: "Drops a promise", type: "logic", severity: "major" }] as const;
    events.emit(analysisId, { type: "progress", findings: written });

    const response = await request(eventsPath(analysisId));
    model.release();
    const messages = parseSse(await response.text());
    expect(messages[0]).toEqual({
      event: "progress",
      data: JSON.stringify({ findings: written }),
      comment: null,
    });
    expect(messages.at(-1)?.event).toBe("done");
  });

  it("sends done right away for a complete or failed analysis", async () => {
    for (const analysis of [
      smallFeatureAnalysis,
      { ...smallFeatureAnalysis, status: "failed" as const },
      // As the pipeline leaves one whose code failed: the model's stages never left pending.
      {
        ...smallFeatureAnalysis,
        status: "failed" as const,
        stages: {
          ...smallFeatureAnalysis.stages,
          prep: "failed" as const,
          intent: "pending" as const,
          findings: "pending" as const,
        },
      },
    ]) {
      const counting = countingEvents();
      const { request, store } = setupApp({ events: counting.events });
      await store.saveAnalysis(analysis);
      const response = await request(eventsPath(id));
      expect(await response.text()).toBe("event: done\ndata: {}\n\n");
      expect(counting.active()).toBe(0);
    }
  });

  it("stays open while a run's guardrail call runs after its passes, and ends with it", async () => {
    const counting = countingEvents();
    const { request, store, events } = setupApp({ events: counting.events });
    await store.saveAnalysis({ ...smallFeatureAnalysis, guardrails: "running" });

    const response = request(eventsPath(id));
    await vi.waitFor(() => expect(counting.active()).toBe(1));
    events.emit(id, { type: "done" });

    expect(await (await response).text()).toBe("event: done\ndata: {}\n\n");
    expect(counting.active()).toBe(0);
  });

  it("rejects a malformed ID and reports an unknown one, without staying subscribed", async () => {
    const counting = countingEvents();
    const { request } = setupApp({ events: counting.events });
    const malformed = await request(eventsPath("nope"));
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toMatchObject({ error: { code: "bad-request" } });
    const unknown = await request(eventsPath("a_0000000000000000"));
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toEqual({
      error: { code: "not-found", message: "No analysis a_0000000000000000" },
    });
    expect(counting.active()).toBe(0);
  });

  it("sends a heartbeat every 15 seconds and unsubscribes when the client goes away", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const counting = countingEvents();
    const { request, store, events } = setupApp({ events: counting.events });
    await store.saveAnalysis(running);
    const response = await request(eventsPath(id));
    const reader = response.body?.getReader();
    if (reader === undefined) throw new Error("no body");
    expect(counting.active()).toBe(1);

    vi.advanceTimersByTime(15_000);
    expect(await readChunk(reader)).toBe(": heartbeat\n\n");
    events.emit(id, { type: "updated", stage: "intent", status: "running" });
    expect(parseSse(await readChunk(reader))).toEqual([
      { event: "updated", data: '{"stage":"intent","status":"running"}', comment: null },
    ]);

    await reader.cancel();
    await vi.waitFor(() => expect(counting.active()).toBe(0));
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("the built UI", () => {
  it("serves index.html at the root without caching", async () => {
    for (const path of ["/", "/index.html"]) {
      const response = await getUi(path);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.text()).toBe(INDEX);
    }
  });

  it("caches hashed assets forever", async () => {
    const response = await getUi("/assets/index-abc123.js");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(await response.text()).toBe(SCRIPT);
  });

  it("serves other files without a cache policy", async () => {
    const response = await getUi("/favicon.svg");
    expect(response.headers.get("content-type")).toBe("image/svg+xml; charset=utf-8");
    expect(response.headers.get("cache-control")).toBeNull();
  });

  it("falls back to index.html for client-side routes and folders", async () => {
    for (const path of ["/review/a_0123456789abcdef", "/assets", "/missing.js"]) {
      const response = await getUi(path);
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.text()).toBe(INDEX);
    }
  });

  it("rejects path traversal, encoded or not", async () => {
    for (const path of [
      "/..%2fsecret.txt",
      "/assets/..%2f..%2fsecret.txt",
      "/%2e%2e%2fsecret.txt",
      "/..%5csecret.txt",
      "/%00",
      "/%E0%A4%A",
    ]) {
      const response = await getUi(path);
      expect(response.status, path).toBe(404);
      expect(await response.text()).not.toContain("secret");
    }
    // The URL parser resolves these before routing, so they stay inside the folder.
    for (const path of ["/../secret.txt", "/%2e%2e/secret.txt", "/assets/../../secret.txt"]) {
      expect(await (await getUi(path)).text(), path).toBe(INDEX);
    }
  });

  it("leaves API paths and other methods to the API", async () => {
    const { app } = setupApp({ staticDir });
    const api = await app.request("/api/nope", { headers: { host: HOST } });
    expect(api.status).toBe(401);
    expect((await getUi("/", { method: "POST" })).status).toBe(404);
  });

  it("answers 404 when the folder has no index.html", async () => {
    const { app } = setupApp({ staticDir: join(root, "missing") });
    const response = await app.request("/", { headers: { host: HOST } });
    expect(response.status).toBe(404);
  });

  it("isn't served without a folder", async () => {
    const { app } = setupApp();
    const response = await app.request("/", { headers: { host: HOST } });
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("Not found");
  });
});
