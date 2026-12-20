import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { AnalysisView } from "../../../../contracts/index.ts";
import type { PartId } from "../../../../src/domain/diff/index.ts";
import {
  type Analysis,
  AnalysisId,
  type Clarification,
  clarificationId,
  type HunkComment,
  type IntentMismatch,
  PointId,
  type PublicationReceipt,
  type PullRequestStatus,
  pointsOf,
} from "../../../../src/domain/review/index.ts";
import {
  fixtureAnalysisView,
  fixtureHunks,
  fixtureParts,
  fixturePullRequestStatus,
  fixtureStatus,
  fixtureThreads,
  largeAnalysisView,
  lockedModelOptions,
  NO_API_CREDENTIALS,
  tourAnalysisView,
} from "../../../dev/fixtures/index.ts";
import { mockFetch } from "../../../dev/mock-fetch.ts";
import { createMockApi } from "../../../dev/mock-routes.ts";
import { analysisFailed, analysisInProgress } from "../../../dev/progress.ts";
import { FeatureFlagsMenu } from "../../app/Header.tsx";
import { PageFlagsProvider } from "../../lib/page-flags.tsx";
import { type Highlighter, HighlighterContext } from "../../review/index.ts";
import { testApi } from "../../testing/api.tsx";
import { pressInField, selectInField, typeInField } from "../../testing/editor.ts";
import { fakeFetch, jsonResponse, type RecordedRequest } from "../../testing/fetch.ts";
import { Toaster } from "../../ui/sonner.tsx";
import { firstSentence } from "./IntentLine.tsx";
import { ReviewPage } from "./ReviewPage.tsx";
import { tourOf } from "./tour.ts";

const fixture = fixtureAnalysisView;
const analysis = fixture.analysis;
const id = analysis.id;
const h = fixtureHunks;
const p = fixtureParts;
/** The analysis with the retry and cache hunk whole, for tours that place hunks. */
const otherId = AnalysisId.parse("a_00000000000000ff");
const viewPath = `/api/analyses/${id}`;
const statusPath = `/api/analyses/${id}/pull-request-status`;

/** Never finishes, so cards stay plain text and Shiki never loads. */
const pendingHighlighter: Highlighter = { highlight: () => new Promise(() => {}) };

const failure = (status: number, code: string, message: string) =>
  jsonResponse(status, { error: { code, message } });

/**
 * The review page over the mock API. `respond` answers requests first; `view` replaces the
 * analysis view the mock would serve, and `setView` changes it later.
 */
const renderReview = (
  options: {
    readonly view?: AnalysisView;
    readonly respond?: (request: RecordedRequest) => Response | Promise<Response> | undefined;
  } = {},
) => {
  const mock = createMockApi();
  const forward = mockFetch(mock);
  let view = options.view;
  const { fetch, requests } = fakeFetch((request) => {
    const answer = options.respond?.(request);
    if (answer !== undefined) return answer;
    if (view !== undefined && request.method === "GET" && request.url === viewPath) {
      return jsonResponse(200, view);
    }
    return forward(request.url, {
      method: request.method,
      headers: request.headers,
      ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
    });
  });
  const api = testApi({ fetch, mock });
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <api.wrapper>
      <HighlighterContext.Provider value={pendingHighlighter}>
        <PageFlagsProvider>
          <FeatureFlagsMenu />
          {children}
          <Toaster />
        </PageFlagsProvider>
      </HighlighterContext.Provider>
    </api.wrapper>
  );
  const result = render(<ReviewPage analysisId={id} />, { wrapper });
  const setView = (next: AnalysisView) => {
    view = next;
    api.emit(id, { type: "changed" });
  };
  return { ...result, ...api, requests, setView };
};

/** The code's analysis, before anyone asked for the model. */
const codeOnly: AnalysisView = {
  ...fixture,
  analysis: {
    ...analysisFailed(analysis, "intent", "unused"),
    stages: {
      ...analysis.stages,
      intent: "skipped",
      steps: "skipped",
    },
    modelError: null,
    modelOption: null,
  },
};

/** The text an element's aria-describedby points to. */
const description = (element: Element): string =>
  (element.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ")
    .trim();

const loaded = () =>
  screen.findByRole("heading", { level: 1, name: "Add order receipts endpoint" });
const mainArea = () => {
  const main = document.querySelector<HTMLElement>('[aria-label="Changes"]');
  if (main === null) throw new Error("no main area");
  return main;
};
/** The step headings in the map, in order. */
/** The map's file cards, by path, in page order. */
const fileCards = () =>
  [...mainArea().querySelectorAll("[data-slot=file-card]")].map((card) =>
    card.getAttribute("aria-label"),
  );
/** A hunk's place in the map: its card, or its collapsed row. */
const placeOf = (hunkId: PartId) => {
  const place = document.getElementById(`hunk-${hunkId}`);
  if (place === null) throw new Error(`no hunk ${hunkId} in the map`);
  return place;
};
/** The card of a step's parts from one file, named by its path. */
const fileCardOf = (path: string) => screen.getByRole("region", { name: path });
const cardOf = (hunkId: PartId) => {
  const card = placeOf(hunkId).querySelector<HTMLElement>("[data-slot=hunk-card]");
  if (card === null) throw new Error(`no card for ${hunkId}`);
  return card;
};
/** The rail's bar for a part, which says whether it's reviewed. */
const railBar = (lines: string) =>
  within(rail()).getByRole("button", { name: new RegExp(`, lines ${lines}, `), hidden: true });
const _isReviewed = (lines: string) =>
  railBar(lines).getAttribute("aria-label")?.endsWith(", reviewed") === true;
const focusedLabel = () => document.activeElement?.getAttribute("aria-label");
const _storedReviewed = (): unknown =>
  JSON.parse(window.localStorage.getItem("megareviewer:reviewed-hunks") ?? "[]");
const rail = () => screen.getByRole("complementary", { name: "Files" });
/** The row under the header that stays at the top of the window. */
/** The AI review's control and the Tour button, in every state: the AI's tint and a primary border. */
const AI_HIGHLIGHT = /(?=.*\bbg-ai-soft\b)(?=.*\bborder-primary\b)/;

const reviewBar = () => {
  const bar = document.querySelector<HTMLElement>("[data-slot=review-bar]");
  if (bar === null) throw new Error("no review bar");
  return bar;
};
const overviewBox = () => screen.getByRole("region", { name: "Overview of the changed files" });
const dataFlowRegion = () =>
  screen.getByRole("region", { name: "How data moves through this change" });
const noDataFlow = () => document.querySelector('[data-slot="no-data-flow"]');
const pointCard = (title: RegExp) => screen.getByRole("article", { name: title });
const pointButton = (action: string, title: RegExp) =>
  screen.getByRole("button", { name: new RegExp(`^${action}: ${title.source}`) });
const addToReview = (title: RegExp) => pointButton("Add to review", title);
/** A part's row for a line, by its number on the new side, or the old for a removed line. */
const lineRow = (card: HTMLElement, label: string) => {
  const row = [...card.querySelectorAll<HTMLElement>("[data-line]")].find((one) =>
    one.textContent?.includes(`${label}: `),
  );
  if (row === undefined) throw new Error(`no row for ${label}`);
  return row;
};
/** Opens the dialog from the bar: Submit review… while comments wait, else the menu's Comment…. */
const openSubmit = async (item?: string) => {
  const bar = within(reviewBar());
  const submit = bar.queryByRole("button", { name: /^Submit review…/ });
  if (item === undefined && submit !== null) {
    await userEvent.click(submit);
  } else {
    await userEvent.click(bar.getByRole("button", { name: "Other verdicts" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: item ?? "Comment…" }));
  }
  return screen.findByRole("dialog", { name: "Submit review" });
};
const comesBefore = (a: Element, b: Element) =>
  (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
/** The toast that says what a review just sent, once it shows `text`. */
const announced = (text: string) =>
  waitFor(() => {
    const toast = [...document.querySelectorAll<HTMLElement>("[data-sonner-toast]")].find((one) =>
      one.textContent?.includes(text),
    );
    expect(toast).toBeTruthy();
    return toast as HTMLElement;
  });
/** As if the reviewer had gone to every finding, so Approve is filled as it would be after. */
const seeEveryFinding = () =>
  window.localStorage.setItem(
    `megareviewer:seen-points:${id}`,
    JSON.stringify(pointsOf(analysis).map((point) => point.id)),
  );
const RETRIES = /Retries the tax service back to back/;
const FINDING = /Any signed-in user can read/;
const putRequests = (requests: readonly RecordedRequest[]) =>
  requests.filter((request) => request.method === "PUT");
const scrolledTo = () =>
  vi
    .mocked(Element.prototype.scrollIntoView)
    .mock.contexts.map((element) => (element as Element).id);

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  // Here rather than after each test: until cleanup unmounts the last test's page, a render of it
  // writes its layout back into the address, and the next page would open on that layout.
  window.history.replaceState(null, "", "/");
  window.localStorage.clear();
  // Off by default, which the layouts' own tests cover; the rest are written with it on.
  window.localStorage.setItem("megareviewer:overview", "true");
});

afterEach(() => {
  // Sonner keeps its toasts in a module, which would show them on the next test's page.
  toast.dismiss();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ReviewPage states", () => {
  it("shows a skeleton while loading, then the review", async () => {
    renderReview();
    expect(screen.getByLabelText("Loading the analysis")).toBeTruthy();
    await loaded();
    expect(screen.queryByLabelText("Loading the analysis")).toBeNull();
    expect(fileCards()[0]).toBe("src/routes/orders.ts");
  });

  it("says how many files Collect has while it runs", async () => {
    const { setView } = renderReview({
      view: {
        ...fixture,
        analysis: {
          ...analysisInProgress(analysis, 0),
          pullRequest: analysis.pullRequest,
          filesFetched: { done: 12, total: 42 },
        },
      },
    });
    await loaded();
    const progress = screen.getByRole("list", { name: "Analysis progress" });
    expect(progress.textContent).toContain("Collect: running · 12 of 42 files");

    setView({ ...fixture, analysis: analysisInProgress(analysis, 1) });
    await waitFor(() => expect(progress.textContent).toContain("Collect: done"));
    expect(progress.textContent).not.toContain("files");
  });

  it("counts the findings written so far in the bar, lists them as written, and lands as before", async () => {
    const { setView, emit } = renderReview({
      view: { ...fixture, analysis: analysisInProgress(analysis, 3) },
    });
    await loaded();
    expect(within(reviewBar()).getByRole("button", { name: "Reviewing…" }).className).toMatch(
      AI_HIGHLIGHT,
    );
    const written = [
      {
        title: "Any signed-in user can read every customer's receipt",
        type: "contract",
        severity: "blocking",
      },
      { title: "Retries a charge after it succeeded", type: "logic", severity: "minor" },
    ] as const;
    act(() => emit(id, { type: "progress", findings: written }));
    const label = await within(reviewBar()).findByRole("button", {
      name: "Reviewing · 2 findings so far, show them",
    });
    // Nothing is announced per finding: the run's status says what it did.
    expect(
      within(reviewBar())
        .getAllByRole("status")
        .map((status) => status.textContent)
        .filter((text) => text !== ""),
    ).toEqual(["Claude is reading this PR"]);
    await userEvent.click(label);
    const list = await screen.findByRole("list", { name: "Findings written so far" });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((row) => row.textContent),
    ).toEqual([
      "■blockingAny signed-in user can read every customer's receipt",
      "●minorRetries a charge after it succeeded",
    ]);
    expect(within(list).queryByRole("button")).toBeNull();
    expect(screen.getByText(/not checked yet/)).toBeTruthy();
    await userEvent.keyboard("{Escape}");

    // A retry starts the list again: the label is the first one.
    act(() => emit(id, { type: "progress", findings: [] }));
    expect(await within(reviewBar()).findByRole("button", { name: "Reviewing…" })).toBeTruthy();
    // The code doesn't change until the run ends, and then lands.
    expect(screen.queryByRole("article", { name: FINDING })).toBeNull();
    setView(fixture);
    await waitFor(() => expect(addToReview(FINDING).hasAttribute("disabled")).toBe(false));
    expect(within(reviewBar()).queryByRole("button", { name: /findings so far/ })).toBeNull();
  });

  it("follows Claude's run in the bar, and changes the code only once it ends", async () => {
    const { setView } = renderReview({
      view: { ...fixture, analysis: analysisInProgress(analysis, 2) },
    });
    await loaded();
    // The code's stages are done, so the strip is gone; Claude's run says so in the bar.
    expect(screen.queryByRole("list", { name: "Analysis progress" })).toBeNull();
    const reviewing = within(reviewBar()).getByRole("button", { name: "Reviewing…" });
    expect(reviewing.getAttribute("aria-disabled")).toBe("true");
    expect(within(reviewBar()).getByRole("status").textContent).toBe("Claude is reading this PR");
    expect(
      reviewBar().querySelector("[data-slot=model-hairline]")?.getAttribute("data-state"),
    ).toBe("running");
    // The description stays until the intent arrives.
    const description = firstSentence(analysis.pullRequest?.description ?? "");
    expect(screen.getByText(description)).toBeTruthy();
    expect(fileCards()).toContain("src/routes/orders.ts");
    expect(within(mainArea()).getAllByRole("region", { name: /, lines / })).toHaveLength(6);
    expect(within(mainArea()).getByRole("heading", { name: "Mechanical changes 5" })).toBeTruthy();

    // The intent is the first result: Claude's sentence swaps in where the description was,
    // which keeps its room, hidden from readers, until the run ends.
    setView({ ...fixture, analysis: analysisInProgress(analysis, 3) });
    expect(await screen.findByText(analysis.intent?.inferred.summary ?? "")).toBeTruthy();
    const swap = document.querySelector("[data-slot=intent-swap]");
    expect(swap?.querySelector("[data-leaving]")?.getAttribute("aria-hidden")).toBe("true");
    // The code doesn't change until everything has arrived.
    expect(document.querySelector("[data-slot=point]")).toBeNull();
    expect(document.querySelector("[data-slot=point-stepper]")).toBeNull();

    setView(fixture);
    await waitFor(() => expect(addToReview(FINDING).hasAttribute("disabled")).toBe(false));
    expect(document.querySelector("[data-slot=intent-swap]")).toBeNull();
    expect(screen.queryByText(description)).toBeNull();
  });

  it("shows where a failed analysis stopped, what it has, and retries it", async () => {
    const { requests } = renderReview({
      view: { ...fixture, analysis: analysisFailed(analysis, "prep", "The parser crashed") },
      respond: (request) =>
        request.url === `${viewPath}/retry`
          ? jsonResponse(200, { analysisId: otherId })
          : undefined,
    });
    await loaded();
    expect(screen.getByRole("alert").textContent).toContain(
      "The analysis failed at the prepare stage: The parser crashed",
    );
    expect(
      screen.getByText("The diff couldn't be read, so there are no changes to show."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Request AI review/ })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(requests.some((request) => request.url === `${viewPath}/retry`)).toBe(true);
    expect(window.location.pathname).toBe(`/review/${otherId}`);
  });

  it("starts afresh when a retry runs again under the same ID", async () => {
    let view: AnalysisView = {
      ...fixture,
      analysis: analysisFailed(analysis, "prep", "The parser crashed"),
    };
    const { subscribers } = renderReview({
      respond: (request) => {
        if (request.url === `${viewPath}/retry`) {
          view = { ...fixture, analysis: analysisInProgress(analysis, 0) };
          return jsonResponse(200, { analysisId: id });
        }
        return request.url === viewPath ? jsonResponse(200, view) : undefined;
      },
    });
    await loaded();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Collecting the pull request…")).toBeTruthy();
    expect(subscribers(id)).toBe(1);
  });

  it("asks Claude on the open analysis, and follows its run", async () => {
    const { requests, setView } = renderReview({
      view: codeOnly,
      respond: (request) =>
        request.url === `${viewPath}/model` ? jsonResponse(200, { analysisId: id }) : undefined,
    });
    await loaded();
    const button = within(reviewBar()).getByRole("button", { name: "Request AI review" });
    // The model and who pays, once the status has loaded.
    await waitFor(() =>
      expect(description(button)).toBe("Runs Sonnet 5.5 through Claude Code, on your Pro plan"),
    );
    expect(button.getAttribute("data-slot")).toBe("request-review");
    expect(button.className).not.toContain("border-border");
    const loads = () => requests.filter((request) => request.url === viewPath).length;
    const before = loads();

    await userEvent.click(button);
    expect(requests.find((request) => request.url === `${viewPath}/model`)?.body).toEqual({
      optionId: "claude-code/claude-sonnet-5-5",
      tour: true,
      findingsEffort: "high",
    });
    // Following the analysis again loads it again, without leaving the page.
    await waitFor(() => expect(loads()).toBe(before + 1));
    expect(screen.getByRole("heading", { level: 1 })).toBeTruthy();

    setView({ ...fixture, analysis: analysisInProgress(analysis, 2) });
    expect(await screen.findByRole("button", { name: "Reviewing…" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Request AI review" })).toBeNull();
  });

  it("takes Claude's run off from what the removal answers, without loading the page again", async () => {
    const { requests } = renderReview();
    await loaded();
    const loads = () => requests.filter((request) => request.url === viewPath).length;
    const before = loads();

    await userEvent.click(await screen.findByRole("button", { name: "Remove AI review…" }));
    await userEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Remove" }),
    );
    expect(
      await within(reviewBar()).findByRole("button", { name: "Request AI review" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove AI review…" })).toBeNull();
    expect(screen.queryByRole("status", { name: "Loading the analysis" })).toBeNull();
    expect(loads()).toBe(before);
    expect(requests.filter((request) => request.method === "DELETE")).toHaveLength(1);
  });

  it("disables the button when no model can run, and says why for each provider", async () => {
    const { requests } = renderReview({
      view: codeOnly,
      respond: (request) =>
        request.url === "/api/status"
          ? jsonResponse(200, { ...fixtureStatus, model: lockedModelOptions })
          : undefined,
    });
    await loaded();
    const button = within(reviewBar()).getByRole("button", { name: "Request AI review" });
    // Disabled before the status is read too, so the reason is what's waited for.
    await waitFor(() =>
      expect(description(button)).toBe(
        "Claude Code isn't signed in: run `claude` and sign in; or No Anthropic API credentials: set ANTHROPIC_API_KEY or run `ant auth login` to use the Anthropic API",
      ),
    );
    expect(button.getAttribute("aria-disabled")).toBe("true");
    // Still focusable, so the keyboard reaches the reason too.
    expect(button.hasAttribute("disabled")).toBe(false);

    await userEvent.click(button);
    expect(requests.some((request) => request.url === `${viewPath}/model`)).toBe(false);
  });

  it("lists every model by provider, a disabled one with why, and keeps the choice", async () => {
    const first = renderReview({
      view: codeOnly,
      respond: (request) =>
        request.url === `${viewPath}/model` ? jsonResponse(200, { analysisId: id }) : undefined,
    });
    await loaded();
    const arrow = await within(reviewBar()).findByRole("button", { name: "Model: Sonnet 5.5" });
    await userEvent.click(arrow);
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByText("Claude Code, on your Pro plan")).toBeTruthy();
    expect(within(menu).getByText(NO_API_CREDENTIALS)).toBeTruthy();
    const items = within(menu).getAllByRole("menuitemradio");
    expect(items.map((item) => item.textContent)).toEqual([
      "Haiku 5.5",
      "Sonnet 5.5",
      "Opus 5.5",
      "Haiku 5.5",
      "Sonnet 5.5",
      "Opus 5.5",
    ]);
    const apiOpus = items[5];
    if (apiOpus === undefined) throw new Error("no API option");
    expect(apiOpus.getAttribute("aria-disabled")).toBe("true");
    expect(description(apiOpus)).toBe(NO_API_CREDENTIALS);

    await userEvent.click(
      within(menu).getAllByRole("menuitemradio", { name: "Opus 5.5" })[0] as HTMLElement,
    );
    const button = within(reviewBar()).getByRole("button", { name: "Request AI review" });
    await waitFor(() =>
      expect(description(button)).toBe("Runs Opus 5.5 through Claude Code, on your Pro plan"),
    );
    await userEvent.click(button);
    expect(first.requests.find((request) => request.url === `${viewPath}/model`)?.body).toEqual({
      optionId: "claude-code/claude-opus-5-5",
      tour: true,
      findingsEffort: "high",
    });
    first.unmount();

    // Kept per browser, so a reload runs it again.
    renderReview({ view: codeOnly });
    await loaded();
    expect(
      await within(reviewBar()).findByRole("button", { name: "Model: Opus 5.5" }),
    ).toBeTruthy();
  });

  it("falls back to the default when the stored choice can no longer run", async () => {
    window.localStorage.setItem(
      "megareviewer:model-option",
      JSON.stringify("anthropic-api/claude-opus-5-5"),
    );
    renderReview({ view: codeOnly });
    await loaded();
    expect(
      await within(reviewBar()).findByRole("button", { name: "Model: Sonnet 5.5" }),
    ).toBeTruthy();
  });

  it("offers Try again in outline when Claude found nothing before failing", async () => {
    renderReview({
      view: { ...fixture, analysis: analysisFailed(analysis, "intent", "Overloaded") },
    });
    await loaded();
    // Highlighted as the AI review is in every state: the tint and the primary border.
    const again = within(reviewBar()).getByRole("button", { name: "Try again" });
    expect(again.getAttribute("data-slot")).toBe("request-review");
    expect(again.className).toMatch(AI_HIGHLIGHT);
    expect(within(reviewBar()).getByRole("alert").textContent).toBe(
      "Claude couldn't finish: Overloaded",
    );
  });

  it("says the intent is missing when only its pass failed, the others side by side", async () => {
    renderReview({
      view: {
        ...fixture,
        analysis: {
          ...analysis,
          intent: null,
          stages: { ...analysis.stages, intent: "failed" },
          modelError: { stage: "intent", code: "model-error", message: "Overloaded" },
        },
      },
    });
    await loaded();
    expect(within(reviewBar()).getByRole("alert").textContent).toBe("intent missing: Overloaded");
  });

  it("says why Claude couldn't finish, and tries again", async () => {
    const { requests } = renderReview({
      view: { ...fixture, analysis: analysisFailed(analysis, "findings", "Overloaded") },
      respond: (request) =>
        request.url === `${viewPath}/model`
          ? failure(
              503,
              "model-unavailable",
              "Sonnet 5.5 through Claude Code can't run: Claude Code isn't signed in",
            )
          : undefined,
    });
    await loaded();
    // What landed stays; the receipt says what's missing and why.
    expect(within(reviewBar()).getByRole("alert").textContent).toBe("findings missing: Overloaded");
    // The code's review is all there.
    expect(fileCards()).toContain("src/routes/orders.ts");

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(requests.some((request) => request.url === `${viewPath}/model`)).toBe(true);
    expect(
      await screen.findByText(
        "Sonnet 5.5 through Claude Code can't run: Claude Code isn't signed in.",
      ),
    ).toBeTruthy();
  });

  it("says when the analysis doesn't exist, with a way back to the picker", async () => {
    renderReview({
      respond: (request) =>
        request.url === viewPath ? failure(404, "not-found", `No analysis ${id}`) : undefined,
    });
    expect(await screen.findByRole("heading", { name: "Analysis not found" })).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Pick a pull request to review" }).getAttribute("href"),
    ).toBe("/");
  });

  it("offers to try again when the analysis can't be loaded", async () => {
    let calls = 0;
    renderReview({
      respond: (request) => {
        if (request.url !== viewPath) return undefined;
        calls += 1;
        return calls === 1 ? failure(500, "internal", "Database locked") : undefined;
      },
    });
    expect((await screen.findByRole("alert")).textContent).toContain("Database locked.");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await loaded();
  });
});

describe("the PR's standing in the header", () => {
  /** The page with the status the host answers with, read anew on every request. */
  const withStatus = (status: () => PullRequestStatus | Response) =>
    renderReview({
      respond: (request) => {
        if (request.method !== "GET" || request.url !== statusPath) return undefined;
        const answer = status();
        return answer instanceof Response ? answer : jsonResponse(200, answer);
      },
    });
  const statusReads = (requests: readonly RecordedRequest[]) =>
    requests.filter((request) => request.url === statusPath).length;
  const standing = () => document.querySelector<HTMLElement>("[data-slot=pr-standing]");

  it("shows the state and review status after the title, and CI and reviewers at the row's end", async () => {
    renderReview();
    await loaded();
    expect(await screen.findByText("Open")).toBeTruthy();
    expect(document.querySelector("[data-slot=review-status]")?.textContent).toBe(
      "✕Changes requested",
    );
    const ci = await screen.findByRole("button", {
      name: "CI: 12 of 12 checks passed, show checks",
    });
    expect(ci.textContent).toBe("✓CI 12/12 passed");
    expect(
      screen.getByRole("button", {
        name: "3 reviewers: 1 requested changes, 1 approved, 1 not reviewed yet, show reviewers",
      }),
    ).toBeTruthy();
    // The threads are counted in the bar, not here.
    expect(standing()?.textContent).not.toContain("threads");
  });

  it("always shows the state, Open included, and the review status only when it says something", async () => {
    let status: PullRequestStatus = { ...fixturePullRequestStatus, reviewStatus: null };
    withStatus(() => status);
    await loaded();
    expect(await screen.findByText("Open")).toBeTruthy();
    expect(document.querySelector("[data-slot=review-status]")).toBeNull();

    status = { ...status, state: "merged", reviewStatus: "approved" };
    act(() => window.dispatchEvent(new Event("focus")));
    expect(await screen.findByText("Merged")).toBeTruthy();
    expect(document.querySelector("[data-slot=review-status]")?.textContent).toBe("✓Approved");
  });

  it("lists the checks in order, failed first, with links to their details", async () => {
    withStatus(() => ({
      ...fixturePullRequestStatus,
      checks: [
        { name: "lint", state: "passed", url: "https://ci.example.com/lint" },
        { name: "unit", state: "failed", url: "https://ci.example.com/unit" },
        { name: "deploy", state: "skipped", url: null },
      ],
    }));
    await loaded();
    await userEvent.click(
      await screen.findByRole("button", { name: "CI: 1 of 2 checks failed, show checks" }),
    );
    const list = await screen.findByRole("list", { name: "Checks" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "✕unitFailedDetails",
      "✓lintPassedDetails",
      "–deploySkipped",
    ]);
    const details = within(list).getByRole("link", { name: "Details of unit" });
    expect(details.getAttribute("href")).toBe("https://ci.example.com/unit");
    expect(details.getAttribute("rel")).toBe("noreferrer noopener");
  });

  it("shows nothing for CI on a commit without checks, and says when it can't read them", async () => {
    let status: PullRequestStatus = { ...fixturePullRequestStatus, checks: [] };
    withStatus(() => status);
    await loaded();
    await screen.findByRole("button", { name: /^3 reviewers/ });
    expect(document.querySelector("[data-slot=ci-summary]")).toBeNull();

    status = { ...status, checks: null, checksUnreadable: "Add read access to Checks." };
    act(() => window.dispatchEvent(new Event("focus")));
    await userEvent.click(await screen.findByRole("button", { name: "CI not readable" }));
    expect(await screen.findByText("Add read access to Checks.")).toBeTruthy();
  });

  it("says the status is unavailable when it can't be read, and tries again", async () => {
    let fail = true;
    withStatus(() =>
      fail ? failure(502, "host-error", "GitHub is down") : fixturePullRequestStatus,
    );
    await loaded();
    await userEvent.click(await screen.findByRole("button", { name: "Status unavailable" }));
    expect(await screen.findByText(/GitHub is down/)).toBeTruthy();
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: /^CI: 12 of 12/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Status unavailable" })).toBeNull();
  });

  it("reads the status again every minute only while a check is running", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let status: PullRequestStatus = {
        ...fixturePullRequestStatus,
        checks: [{ name: "unit", state: "running", url: null }],
      };
      const { requests } = withStatus(() => status);
      await loaded();
      await screen.findByRole("button", { name: "CI: 1 of 1 check running, show checks" });
      const before = statusReads(requests);
      status = { ...status, checks: [{ name: "unit", state: "failed", url: null }] };
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      await screen.findByRole("button", { name: "CI: 1 of 1 check failed, show checks" });
      expect(statusReads(requests)).toBe(before + 1);
      // The change is announced; the first read wasn't.
      expect(
        within(standing() ?? document.body)
          .getAllByRole("status")
          .map((one) => one.textContent),
      ).toContain("CI: 1 of 1 check failed");

      await act(() => vi.advanceTimersByTimeAsync(120_000));
      expect(statusReads(requests)).toBe(before + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("names a reviewer past three as +N, and lists them all in order", async () => {
    withStatus(() => ({
      ...fixturePullRequestStatus,
      reviewers: [
        { id: "a", name: "Ada Byron", team: false, verdict: null },
        { id: "b", name: "Bo Chen", team: false, verdict: "approved" },
        { id: "c", name: "Cy Dee", team: false, verdict: "commented" },
        { id: "d", name: "Platform", team: true, verdict: null },
        { id: "e", name: "Eve Fox", team: false, verdict: "changes-requested" },
      ],
    }));
    await loaded();
    const button = await screen.findByRole("button", { name: /^5 reviewers/ });
    // The verdicts' marks are icons, named in the button's label.
    expect(button.textContent).toBe("EFBC+3");
    await userEvent.click(button);
    const list = await screen.findByRole("list", { name: "Reviewers" });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((row) => row.textContent),
    ).toEqual([
      "EFEve FoxRequested changes",
      "BCBo ChenApproved",
      "CDCy DeeCommented",
      "ABAda ByronNot reviewed yet",
      "PLPlatform (team)Not reviewed yet",
    ]);
  });

  it("reads the status again once the review is published", async () => {
    const { requests } = renderReview();
    await loaded();
    await screen.findByRole("button", { name: /^CI: 12 of 12/ });
    const before = statusReads(requests);
    const dialog = await openSubmit();
    await userEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Submit and approve" }));
    await waitFor(() => expect(statusReads(requests)).toBe(before + 1));
  });
});

describe("header", () => {
  it("names the PR once: its number linked after the title, where it is, how much of it was read, who wants to merge what and how much it changes", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-10-21T10:21:00Z"));
    renderReview();
    await loaded();
    const link = screen.getByRole("link", { name: "#128" });
    expect(link.getAttribute("href")).toBe("https://github.com/acme/shop/pull/128");
    expect(link.getAttribute("title")).toBe("Open on GitHub");
    const byline = document.querySelector<HTMLElement>("[data-slot=pr-byline]");
    // No count of files, which the tree has, nor of threads, which the bar has.
    expect(byline?.textContent?.replace(/\s+/g, " ")).toBe(
      "shop · Whole repository · Sam Rivera wants to merge shop-142-order-receipts → into main · updated 40m ago · +58 −1358 lines added, 13 removed",
    );
    expect(screen.queryByText(/\d threads/)).toBeNull();
  });

  it("leaves out who, what and how much while the pull request is being collected", async () => {
    const { setView } = renderReview({
      view: { ...fixture, analysis: analysisInProgress(analysis, 0) },
    });
    await screen.findByRole("heading", { level: 1, name: "Collecting the pull request…" });
    expect(document.querySelector("[data-slot=pr-byline]")?.textContent).toBe("shop");

    // Collected, but the diff isn't read yet: who and what, but no count of lines.
    setView({ ...fixture, analysis: analysisInProgress(analysis, 1) });
    await loaded();
    const byline = document.querySelector("[data-slot=pr-byline]");
    expect(byline?.textContent).toContain("Sam Rivera wants to merge");
    expect(byline?.textContent).not.toContain("lines added");
  });

  it("shows up to two warnings in full and collapses more to a count", async () => {
    const { setView } = renderReview();
    await loaded();
    expect(screen.getByRole("list", { name: "Warnings" }).children).toHaveLength(2);
    setView({
      ...fixture,
      analysis: { ...analysis, warnings: [...analysis.warnings, "A third warning"] },
    });
    expect(await screen.findByText("3 warnings")).toBeTruthy();
  });

  it("re-analyzes the PR from the bar when it has new commits", async () => {
    const { requests } = renderReview({
      view: { ...fixture, stale: true },
      respond: (request) =>
        request.method === "POST" && request.url === "/api/analyses"
          ? jsonResponse(200, { analysisId: otherId })
          : undefined,
    });
    await loaded();
    const reanalyze = within(reviewBar()).getByRole("button", { name: "Re-analyze · new commits" });
    expect(reanalyze.className).toMatch(AI_HIGHLIGHT);
    await userEvent.click(reanalyze);
    expect(requests.find((request) => request.url === "/api/analyses")?.body).toEqual({
      url: "https://github.com/acme/shop/pull/128",
    });
    expect(window.location.pathname).toBe(`/review/${otherId}`);
  });

  it("shows the usage totals with a breakdown by pass", async () => {
    renderReview();
    await loaded();
    const usage = screen.getByRole("button", { name: /Usage:/ });
    expect(usage.textContent).toBe(
      "Sonnet 5.5 through Claude Code · Usage: 84k tokens in · 38k cache read · 6k out · $0.57",
    );
    const breakdown = document.getElementById(usage.getAttribute("aria-describedby") ?? "");
    if (breakdown === null) throw new Error("no breakdown");
    expect(within(breakdown).getAllByRole("row")).toHaveLength(3);
    expect(within(breakdown).getByRole("row", { name: /Intent/ }).textContent).toBe(
      "Intent80k01k$0.36",
    );
  });
});

const withIntent = (change: Partial<NonNullable<typeof analysis.intent>>): AnalysisView => {
  if (analysis.intent === null) throw new Error("the fixture has no intent");
  return { ...fixture, analysis: { ...analysis, intent: { ...analysis.intent, ...change } } };
};
const firstMismatch = analysis.intent?.mismatches[0];
if (firstMismatch === undefined) throw new Error("the fixture has no mismatch");
const openDetails = async () => {
  await userEvent.click(screen.getByRole("button", { name: "Details" }));
  return screen.getByRole("dialog", { name: "Intent" });
};

describe("intent", () => {
  it("is one line in the header, with the first mismatch named in a chip", async () => {
    renderReview();
    await loaded();
    expect(screen.getByText("From the code:")).toBeTruthy();
    expect(screen.getByText(analysis.intent?.inferred.summary ?? "")).toBeTruthy();
    // A mismatch is one of Claude's points on the code, not a chip in the header.
    expect(document.querySelector("[data-slot=mismatch-chip]")).toBeNull();

    expect(screen.queryByRole("heading", { name: "Inferred from the code" })).toBeNull();
  });

  it("goes from the details to a mismatch's card on the code", async () => {
    const second = {
      ...firstMismatch,
      description: "Caches receipts forever.",
      hunkIds: [h.retryAndCache],
    };
    renderReview({ view: withIntent({ mismatches: [firstMismatch, second] }) });
    await loaded();
    const intent = await openDetails();
    await userEvent.click(
      within(intent).getByRole("button", { name: /Caches receipts forever\./ }),
    );
    expect(scrolledTo().at(-1)).toBe("point-m2");
    expect(pointCard(/Caches receipts forever/).dataset.current).toBe("true");
  });

  it("shows stated and inferred intent side by side in the details when they disagree", async () => {
    renderReview();
    await loaded();
    const intent = await openDetails();
    const sources = within(intent).getByRole("list", { name: "Sources" });
    expect(
      within(sources)
        .getAllByRole("listitem")
        .map((chip) => chip.textContent),
    ).toEqual(["Description", "SHOP-142 · In Review"]);
    expect(within(sources).getByRole("link").getAttribute("href")).toBe(
      "https://acme.atlassian.net/browse/SHOP-142",
    );
    expect(
      within(intent).getByRole("list", { name: "Tickets mentioned but not fetched" }).textContent,
    ).toBe("SHOP-139 · not fetched");
    expect(within(intent).getByRole("heading", { name: "Inferred from the code" })).toBeTruthy();
    expect(within(intent).getByText(/^Details/).textContent).toBe(
      `Details (${analysis.intent?.inferred.behaviorChanges.length})`,
    );

    await userEvent.click(within(intent).getByRole("button", { name: /Contradicts/ }));
    expect(screen.queryByRole("dialog")).toBeNull();
    // The finding that shows the mismatch holds it.
    expect(scrolledTo().at(-1)).toBe("point-f1");
  });

  it("says the code does what was asked when they agree, with what was asked in the details", async () => {
    renderReview({ view: withIntent({ mismatches: [] }) });
    await loaded();
    expect(screen.getByText("Does what was asked:")).toBeTruthy();
    expect(document.querySelector("[data-slot=mismatch-chip]")).toBeNull();
    const intent = await openDetails();
    expect(within(intent).queryByRole("heading", { name: "Inferred from the code" })).toBeNull();
    await userEvent.click(within(intent).getByText(/^Details/));
    expect(within(intent).getByRole("heading", { name: "Asked" })).toBeTruthy();
    expect(within(intent).getByText(analysis.intent?.stated?.summary ?? "")).toBeTruthy();
  });

  it("is from the code when nothing was stated, and the details say so", async () => {
    renderReview({ view: withIntent({ stated: null, mismatches: [] }) });
    await loaded();
    expect(screen.getByText("From the code:")).toBeTruthy();
    const intent = await openDetails();
    expect(
      within(intent).getByText("No stated intent: the PR has no description or linked tickets."),
    ).toBeTruthy();
    expect(within(intent).queryByRole("heading", { name: "Asked" })).toBeNull();
  });

  const brief = () => {
    const found = document.querySelector<HTMLElement>("[data-slot=intent-brief]");
    if (found === null) throw new Error("no brief");
    return found;
  };
  const lines = () => [...brief().querySelectorAll("p")].map((line) => line.textContent);

  it("is one line of what the change does, with Claude's code names set as code", async () => {
    if (analysis.intent === null) throw new Error("the fixture has no intent");
    renderReview({
      view: withIntent({
        inferred: {
          ...analysis.intent.inferred,
          summary: "`GET /orders/:id/receipt` calls `renderReceipt`.",
        },
      }),
    });
    await loaded();
    expect(lines()).toEqual(["From the code: GET /orders/:id/receipt calls renderReceipt."]);
    // From the model's backticks, never as HTML.
    expect([...brief().querySelectorAll("code")].map((code) => code.textContent)).toEqual([
      "GET /orders/:id/receipt",
      "renderReceipt",
    ]);
  });

  it("before Claude, is the description's first sentence alone", async () => {
    renderReview({ view: { ...fixture, analysis: { ...analysis, intent: null } } });
    await loaded();
    expect(lines()).toEqual([firstSentence(analysis.pullRequest?.description ?? "")]);
  });

  it("leaves the details' toggle out when there's nothing behind it", async () => {
    renderReview({
      view: withIntent({
        stated: null,
        mismatches: [],
        inferred: { summary: "Renames a variable.", behaviorChanges: [] },
      }),
    });
    await loaded();
    expect((await openDetails()).querySelector("details")).toBeNull();
  });
});

describe("map", () => {
  it("shows each file once, in path order, then the mechanical changes", async () => {
    renderReview();
    await loaded();
    // Directories come before files, so package.json is last.
    expect(fileCards()).toEqual([
      "src/routes/orders.ts",
      "src/services/receipts.ts",
      "package.json",
    ]);
    // Beside the code, only the tree of its files, in the same order; nothing above it.
    const rail = screen.getByRole("navigation", { name: "Changed files" });
    expect(
      within(rail)
        .getAllByRole("treeitem")
        .flatMap((row) => (row.hasAttribute("aria-selected") ? [row.dataset.key] : [])),
    ).toEqual(["src/routes/orders.ts", "src/services/receipts.ts", "package.json"]);
    expect(screen.queryByRole("button", { name: /Jump to/ })).toBeNull();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(document.querySelector("[data-layout=map] > div:last-of-type")?.children).toHaveLength(
      2,
    );
    expect(within(mainArea()).getByRole("heading", { name: "Mechanical changes 5" })).toBeTruthy();
    expect(
      within(mainArea())
        .getAllByRole("region", { name: /, lines / })
        .map((card) => card.getAttribute("aria-label")),
    ).toEqual([
      // A file's parts are together, in the file's order.
      "src/routes/orders.ts, lines 1–8",
      "src/routes/orders.ts, lines 10–24",
      expect.stringMatching(/^src\/services\/receipts\.ts, lines 1–/),
      "src/services/receipts.ts, lines 26–39",
      "src/services/receipts.ts, lines 40–50",
      expect.stringMatching(/^package\.json/),
    ]);
  });

  it("shows a mechanical hunk collapsed in its file, expanding to its card", async () => {
    renderReview();
    await loaded();
    const row = within(placeOf(h.formatMoneyRemoved)).getByRole("button", { name: /moved/ });
    expect(row.getAttribute("aria-expanded")).toBe("false");
    await userEvent.click(row);
    expect(row.getAttribute("aria-expanded")).toBe("true");
    expect(within(placeOf(h.formatMoneyRemoved)).getByRole("region")).toBeTruthy();
  });

  it("marks the calls into code the PR changes, on their parts' lines", async () => {
    renderReview();
    await loaded();
    const calls = (id: PartId) =>
      [...placeOf(id).querySelectorAll("[data-slot=call]")].map((call) => call.textContent);
    expect(calls(h.receiptRoute)).toEqual(["cachedReceipt"]);
    expect(calls(h.receiptFormatting)).toEqual(["formatMoney"]);
  });

  it("still works when storage throws", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    renderReview();
    await loaded();
    await userEvent.click(screen.getByRole("button", { name: "Feature flags" }));
    await userEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Overview" }));
    await userEvent.keyboard("{Escape}");
    await userEvent.click(layoutSwitch().getByRole("button", { name: "Overview" }));
    expect(layoutIs("overview")).toBe(true);
    await userEvent.click(layoutSwitch().getByRole("button", { name: "Code" }));
    expect(fileCards()).toHaveLength(3);
  });
});

describe("points", () => {
  const position = () => within(reviewBar()).getByRole("button", { name: /, show all$/ });
  const step = (name: "Start" | "Next finding" | "Previous finding") =>
    userEvent.click(within(reviewBar()).getByRole("button", { name }));
  /** Opens the list under the pager's position. */
  const openList = async () => {
    await userEvent.click(position());
    return screen.findByRole("dialog", { name: "3 findings from Claude" });
  };
  const rows = (list: HTMLElement) =>
    within(within(list).getByRole("list", { name: "Findings" })).getAllByRole("button");

  it("sit under the last of their lines, with the mismatch they show", async () => {
    renderReview();
    await loaded();
    const card = cardOf(h.receiptRoute);
    const finding = within(card).getByRole("article", { name: FINDING });
    expect(comesBefore(lineRow(card, "added line 15"), finding)).toBe(true);
    expect(comesBefore(finding, lineRow(card, "added line 16"))).toBe(true);
    // The card says where the point is; its lines keep the point for the landing, with no rail.
    expect(lineRow(card, "added line 15").getAttribute("data-point")).toBe("blocking");
    expect(card.querySelector("[data-point-mark]")).toBeNull();
    // The card under the line names the severity, so the line carries no glyph of its own.
    expect(card.querySelector("[data-slot=finding-flag]")).toBeNull();
    expect(lineRow(card, "added line 15").textContent).not.toMatch(/[■▲●]/);
    // The SHOP-142 mismatch is a line of the finding that shows it, not a card of its own.
    expect(finding.textContent).toContain("Contradicts what was asked:");
    expect(screen.queryByRole("article", { name: /^SHOP-142 says/ })).toBeNull();
    expect(finding.querySelector("[data-slot=severity]")?.textContent).toBe("■blocking");
    expect(within(finding).getByText("Suggested change")).toBeTruthy();
  });

  it("link a mismatch's other hunk back to its card", async () => {
    const mismatch: IntentMismatch = {
      kind: "unrequested",
      description: "Adds dayjs, which nobody asked for.",
      hunkIds: [h.receiptFormatting, h.dependency],
    };
    const intent = analysis.intent;
    renderReview({
      view: {
        ...fixture,
        analysis: {
          ...analysis,
          intent: intent && { ...intent, mismatches: [...intent.mismatches, mismatch] },
        },
      },
    });
    await loaded();
    const back = within(cardOf(h.dependency)).getByRole("button", { name: mismatch.description });
    await userEvent.click(back);
    expect(scrolledTo().at(-1)).toBe("point-m2");
    expect(pointCard(/Adds dayjs/).dataset.current).toBe("true");
  });

  it("leave a finding's lines and card unmarked, current or not", async () => {
    renderReview();
    await loaded();
    const card = cardOf(h.receiptRoute);
    const row = lineRow(card, "added line 15");
    const unmarked = () => {
      expect(document.querySelector("[data-point-mark]")).toBeNull();
      expect(row.className).not.toMatch(/after:|finding/);
      expect(pointCard(FINDING).className).not.toMatch(/var\(--ring\)/);
      expect(card.className).not.toMatch(/var\(--ring\)/);
    };
    unmarked();
    await step("Start");
    // The pager's title says which one is current; the card only carries it for the page.
    expect(pointCard(FINDING).dataset.current).toBe("true");
    unmarked();
    await step("Next finding");
    expect(pointCard(FINDING).dataset.current).toBeUndefined();
    unmarked();
    // Its lines keep the point for the landing's wash.
    expect(row.getAttribute("data-point")).toBe("blocking");
  });

  it("add a finding to the review as a draft with its suggestion", async () => {
    const { requests } = renderReview();
    await loaded();
    await userEvent.click(addToReview(FINDING));
    await waitFor(() => expect(putRequests(requests)).toHaveLength(1));
    expect(putRequests(requests)[0]).toMatchObject({
      url: `${viewPath}/points/f1`,
      body: { state: "raised" },
    });
    expect(within(mainArea()).queryByRole("textbox", { name: /^Comment on/ })).toBeNull();
    const [draft] = JSON.parse(
      window.localStorage.getItem(`megareviewer:hunk-comments:${id}`) ?? "[]",
    );
    expect(draft).toMatchObject({
      hunkId: h.receiptRoute,
      side: "new",
      line: 15,
      suggestion: ["  const order = await findOrder(req.user.id, req.params.id);"],
    });
    expect(draft.body).toMatch(/^Any signed-in user can read every customer's receipt\n\n/);
    // The severity was Claude's: the reviewer's comment carries none.
    expect(draft.severity).toBeUndefined();
    // The card folds above the draft that holds it now.
    expect(pointCard(FINDING).textContent).toContain("In your review, below");
    expect(within(mainArea()).getByText("Draft · posts when you submit the review")).toBeTruthy();
  });

  it("come back as a card when the draft that held them is discarded", async () => {
    renderReview();
    await loaded();
    await userEvent.click(addToReview(FINDING));
    await userEvent.click(within(mainArea()).getByRole("button", { name: "Discard" }));
    expect(addToReview(FINDING)).toBeTruthy();
  });

  describe("once the comment made from them is on the host", () => {
    /** The reviewer's thread on the finding's line, as the host has it after posting. */
    const posted = (authorId: string) => ({
      threads: [
        ...fixtureThreads.threads,
        {
          ...fixtureThreads.threads[1],
          id: "PRRT_receipt",
          path: "src/routes/orders.ts",
          line: 15,
          originalLine: 15,
          comments: [
            {
              id: "PRRC_receipt1",
              author: { id: authorId, name: "Someone" },
              body: "Any signed-in user can read every customer's receipt.",
              createdAt: "2026-10-22T10:00:00Z",
              originalCommit: null,
            },
          ],
        },
      ],
    });
    const raisedView: AnalysisView = {
      ...fixture,
      pointReviews: [
        { pointId: PointId.parse("f1"), state: "raised", updatedAt: "2026-10-22T09:59:00Z" },
      ],
    };

    it("fold to a line above the thread on their line", async () => {
      renderReview({
        view: raisedView,
        respond: (request) =>
          request.url.endsWith("/threads") ? jsonResponse(200, posted("lee-park")) : undefined,
      });
      await loaded();
      await waitFor(() => expect(pointCard(FINDING).textContent).toContain("Commented, below"));
      const thread = document.getElementById("thread-PRRT_receipt");
      if (thread === null) throw new Error("no thread");
      expect(comesBefore(pointCard(FINDING), thread)).toBe(true);
      expect(screen.queryByRole("button", { name: /^Add to review: Any signed-in/ })).toBeNull();
    });

    it("stay when the thread on their line is someone else's", async () => {
      renderReview({
        view: raisedView,
        respond: (request) =>
          request.url.endsWith("/threads") ? jsonResponse(200, posted("sam-rivera")) : undefined,
      });
      await loaded();
      await waitFor(() => expect(document.getElementById("thread-PRRT_receipt")).not.toBeNull());
      expect(addToReview(FINDING)).toBeTruthy();
    });
  });

  it("edit in the comment box first, after what the reviewer already wrote there", async () => {
    window.localStorage.setItem(
      `megareviewer:hunk-comments:${id}`,
      JSON.stringify([{ hunkId: h.receiptRoute, side: "new", line: 15, body: "My words." }]),
    );
    renderReview();
    await loaded();
    await userEvent.click(pointButton("Edit", FINDING));
    const field = await within(mainArea()).findByRole("textbox", { name: /^Comment on line 15/ });
    const [mine, point] = [...field.querySelectorAll("p")].map(
      (paragraph) => paragraph.textContent,
    );
    expect(mine).toBe("My words.");
    expect(point).toMatch(/^Any signed-in user can read every customer's receipt/);
  });

  it("leave no draft and go back to open when the comment box is cancelled", async () => {
    const { requests } = renderReview();
    await loaded();
    await userEvent.click(pointButton("Edit", RETRIES));
    await userEvent.click(within(mainArea()).getByRole("button", { name: "Cancel" }));
    expect(window.localStorage.getItem(`megareviewer:hunk-comments:${id}`)).toBe("[]");
    expect(within(mainArea()).queryByText("Draft · posts when you submit the review")).toBeNull();
    expect(addToReview(RETRIES)).toBeTruthy();
    await waitFor(() =>
      expect(putRequests(requests).at(-1)).toMatchObject({
        url: `${viewPath}/points/f3`,
        body: { state: "open" },
      }),
    );
  });

  it("put back what the reviewer wrote when the box a finding opened is cancelled", async () => {
    window.localStorage.setItem(
      `megareviewer:hunk-comments:${id}`,
      JSON.stringify([{ hunkId: h.receiptRoute, side: "new", line: 15, body: "My words." }]),
    );
    renderReview();
    await loaded();
    await userEvent.click(pointButton("Edit", FINDING));
    await userEvent.click(within(mainArea()).getByRole("button", { name: "Cancel" }));
    const [draft] = JSON.parse(
      window.localStorage.getItem(`megareviewer:hunk-comments:${id}`) ?? "[]",
    );
    expect(draft).toMatchObject({ body: "My words." });
    expect(addToReview(FINDING)).toBeTruthy();
  });

  it("fold to one line when dismissed, and come back", async () => {
    const { requests } = renderReview();
    await loaded();
    await userEvent.click(pointButton("Dismiss", RETRIES));
    await waitFor(() =>
      expect(putRequests(requests).at(-1)).toMatchObject({
        url: `${viewPath}/points/f3`,
        body: { state: "dismissed" },
      }),
    );
    const folded = screen.getByText("Dismissed").closest("[data-slot=point]");
    expect(folded?.getAttribute("data-state")).toBe("dismissed");
    await userEvent.click(within(folded as HTMLElement).getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(putRequests(requests).at(-1)?.body).toMatchObject({ state: "open" }),
    );
  });

  it("roll a state back and say why when saving fails", async () => {
    let fail = () => {};
    renderReview({
      respond: (request) =>
        request.method === "PUT"
          ? new Promise((resolve) => {
              fail = () => resolve(failure(500, "internal", "Database locked"));
            })
          : undefined,
    });
    await loaded();
    await userEvent.click(pointButton("Dismiss", RETRIES));
    expect(screen.getByText("Dismissed")).toBeTruthy();
    fail();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      "Couldn't save what you did with “Retries the tax service back to back”. Database locked.",
    );
    expect(screen.queryByText("Dismissed")).toBeNull();
    await userEvent.click(within(alert).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("are counted in the pager, started, and stepped through both ways, round", async () => {
    renderReview();
    await loaded();
    // Before the first step, the count, how many of each severity, and Start, which goes to the
    // first.
    await waitFor(() =>
      expect(position().textContent).toBe("3 findings■1 blocking▲1 major●1 minor"),
    );
    expect(within(reviewBar()).getByRole("group", { name: "Findings" })).toBeTruthy();
    expect(position().getAttribute("aria-label")).toBe("3 findings, show all");
    // The severities are drawn for the eye, and a screen reader hears them as the description.
    const described = position().getAttribute("aria-describedby") ?? "";
    expect(document.getElementById(described)?.textContent).toBe("1 blocking, 1 major, 1 minor");
    expect(within(reviewBar()).queryByRole("button", { name: "Previous finding" })).toBeNull();
    // A type is no chip on the bar: it's picked in the list.
    expect(within(reviewBar()).queryByRole("button", { name: /logic finding/ })).toBeNull();
    await step("Start");
    expect(scrolledTo().at(-1)).toBe("point-f1");
    expect(position().textContent).toBe("1 of 3");
    expect(position().getAttribute("aria-label")).toBe("Finding 1 of 3, show all");
    expect(within(reviewBar()).queryByRole("button", { name: "Start" })).toBeNull();
    expect(within(reviewBar()).getByRole("status").textContent).toMatch(
      /^Finding 1 of 3: Any signed-in user can read/,
    );
    const title = within(reviewBar()).getByRole("button", {
      name: /^Go to finding: Any signed-in user/,
    });
    // The severity's glyph before the title, in its color.
    expect(title.textContent).toMatch(/^■Any signed-in user/);

    await step("Previous finding");
    expect(position().textContent).toBe("3 of 3");
    expect(scrolledTo().at(-1)).toBe("point-f3");
    await step("Next finding");
    expect(position().textContent).toBe("1 of 3");
    await step("Next finding");
    expect(scrolledTo().at(-1)).toBe("point-f2");

    // The title goes back to the finding's card.
    await userEvent.click(within(reviewBar()).getByRole("button", { name: /^Go to finding/ }));
    expect(scrolledTo().slice(-2)).toEqual(["point-f2", "point-f2"]);
  });

  it("are narrowed to a type in the list, which narrows the arrows and goes nowhere", async () => {
    renderReview();
    await loaded();
    await step("Start");
    await step("Next finding");
    expect(scrolledTo().at(-1)).toBe("point-f2");
    const scrolls = scrolledTo().length;
    let list = await openList();
    expect(
      within(within(list).getByRole("group", { name: "Show and step through" }))
        .getAllByRole("button")
        .map((one) => [one.textContent, one.getAttribute("aria-pressed")]),
    ).toEqual([
      ["All 3", "true"],
      ["ƒ logic 2", "false"],
      ["◆ contract 1", "false"],
    ]);
    await userEvent.click(within(list).getByRole("button", { name: "ƒ logic 2" }));
    expect(rows(list).map((row) => row.getAttribute("aria-current"))).toEqual(["true", null]);
    // Picking a type doesn't move the page.
    expect(scrolledTo()).toHaveLength(scrolls);
    expect(position().textContent).toBe("1 of 2 logic");
    expect(position().getAttribute("aria-label")).toBe("Logic finding 1 of 2, show all");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await step("Next finding");
    expect(scrolledTo().at(-1)).toBe("point-f3");
    expect(position().textContent).toBe("2 of 2 logic");
    // Round the two of them, never the contract finding.
    await step("Next finding");
    expect(scrolledTo().at(-1)).toBe("point-f2");

    // All of them again, from where the pager is.
    list = await openList();
    await userEvent.click(within(list).getByRole("button", { name: "All 3" }));
    expect(rows(list)).toHaveLength(3);
    expect(position().textContent).toBe("2 of 3");
  });

  it("stop being narrowed when the reviewer goes to one of another type", async () => {
    renderReview();
    await loaded();
    const list = await openList();
    await userEvent.click(within(list).getByRole("button", { name: "ƒ logic 2" }));
    expect(position().textContent).toBe("2 logic findings▲1 major●1 minor");
    await userEvent.keyboard("{Escape}");
    // The SHOP-142 mismatch, from the details, goes to the contract finding that shows it.
    const intent = await openDetails();
    await userEvent.click(within(intent).getByRole("button", { name: /Contradicts/ }));
    expect(scrolledTo().at(-1)).toBe("point-f1");
    expect(position().textContent).toBe("1 of 3");
  });

  it("are listed by severity, each led by its severity's glyph, with its type and severity in words", async () => {
    renderReview();
    await loaded();
    const list = await openList();
    expect(
      rows(list).map((row) => [
        row.querySelector("[data-slot=point-glyph]")?.textContent,
        row.querySelector("[data-slot=finding-type]")?.textContent,
        row.querySelector("[data-slot=severity]")?.textContent,
      ]),
    ).toEqual([
      ["■", "◆contract", "blocking"],
      ["▲", "ƒlogic", "major"],
      ["●", "ƒlogic", "minor"],
    ]);
  });

  it("are listed in full from the position, and a row there is where the pager goes on", async () => {
    renderReview();
    await loaded();
    const list = await openList();
    expect(rows(list)).toHaveLength(3);
    await userEvent.click(rows(list)[1] as HTMLElement);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(scrolledTo().at(-1)).toBe("point-f2");
    expect(position().textContent).toBe("2 of 3");
    // The card has the focus; closing the list doesn't take it back to the pager.
    await waitFor(() => expect(document.activeElement?.id).toBe("point-f2"));

    await step("Next finding");
    expect(scrolledTo().at(-1)).toBe("point-f3");
  });

  it("keep a dismissed point as a step, struck through", async () => {
    renderReview();
    await loaded();
    await userEvent.click(pointButton("Dismiss", RETRIES));
    const list = await openList();
    await userEvent.click(within(list).getByRole("button", { name: RETRIES }));
    const title = within(reviewBar()).getByRole("button", { name: /^Go to finding:/ });
    expect(title.querySelector(".line-through")?.textContent).toMatch(RETRIES);
    expect(within(reviewBar()).getByRole("status").textContent).toMatch(/\(dismissed\)$/);
    await step("Next finding");
    await step("Previous finding");
    expect(scrolledTo().at(-1)).toBe("point-f3");
  });

  it("keep a finding's lines in view when going to its card, at rest once landed", async () => {
    renderReview();
    await loaded();
    const card = await screen.findByRole("article", { name: FINDING });
    const fold = card.closest("[data-slot=point-fold]");
    // The row before the card's is the last line it rests on, marked.
    expect(fold?.previousElementSibling?.getAttribute("data-point")).toBe("blocking");
    expect(Number(card.style.getPropertyValue("--lines-above"))).toBeGreaterThan(0);
    // Opened with its results, the page is at rest: nothing lands.
    expect(document.querySelector("[data-landing]")?.getAttribute("data-landing")).toBe("done");
    expect(fold?.hasAttribute("data-fresh")).toBe(false);
  });

  it("count each file's findings in the tree", async () => {
    renderReview();
    await loaded();
    const row = within(rail())
      .getAllByRole("treeitem")
      .find((item) => item.dataset.key === "src/routes/orders.ts");
    expect(row?.querySelector("[data-slot=finding-count]")).not.toBeNull();
    expect(row?.getAttribute("aria-label")).toContain("1 finding, in src/routes");
  });

  it("can't be acted on once a review is published, which can be followed by another", async () => {
    const receipt: PublicationReceipt = {
      url: "https://github.com/acme/shop/pull/128#pullrequestreview-9",
      publishedAt: "2026-10-22T10:00:00Z",
      postedCommentIds: {},
    };
    renderReview({
      view: {
        ...fixture,
        publication: receipt,
        pointReviews: [
          { pointId: PointId.parse("f1"), state: "raised", updatedAt: "2026-10-22T09:59:00Z" },
        ],
      },
    });
    await loaded();
    expect(within(reviewBar()).getByRole("button", { name: "Other verdicts" })).toBeTruthy();
    expect(pointCard(FINDING).dataset.state).toBe("raised");
    expect(addToReview(FINDING).hasAttribute("disabled")).toBe(true);
  });

  it("keeps line comments open after publishing: for the next review, or now", async () => {
    const published: PublicationReceipt = {
      url: "https://github.com/acme/shop/pull/128#pullrequestreview-9",
      publishedAt: "2026-10-22T10:00:00Z",
      postedCommentIds: {},
    };
    const { requests } = renderReview({ view: { ...fixture, publication: published } });
    await loaded();
    const [number] = within(mainArea()).getAllByRole("button", { name: /^Comment on line \d+$/ });
    if (number === undefined) throw new Error("no commentable line");
    const line = Number(number.textContent);
    await userEvent.click(number);
    const box = within(mainArea());
    await typeInField(
      await box.findByRole("textbox", { name: `Comment on line ${line}` }),
      "Also this.",
    );
    expect(box.getByRole("button", { name: "Add to review" })).toBeTruthy();
    await userEvent.click(box.getByRole("button", { name: "Comment now" }));
    await vi.waitFor(() =>
      expect(
        requests.find((request) => request.url === `${viewPath}/comments`)?.body,
      ).toMatchObject({ line, body: "Also this." }),
    );
  });
});

/** The bar's switch between the code and the overview. */
const layoutSwitch = () => within(screen.getByRole("group", { name: "Layout" }));
const openOverview = async () => {
  await userEvent.click(layoutSwitch().getByRole("button", { name: "Overview" }));
  return overviewBox();
};
/** The diagram's file nodes by row, as their labels. */
const overviewRows = () => {
  const rows = new Map<string, string[]>();
  for (const box of overviewBox().querySelectorAll<HTMLElement>(
    "[data-slot=overview-diagram] [data-slot=overview-node-box]",
  )) {
    const label = box.querySelector("[data-slot=overview-label]")?.textContent ?? "";
    rows.set(box.style.top, [...(rows.get(box.style.top) ?? []), label]);
  }
  return [...rows.values()];
};
const nodeOf = (path: string) => {
  const node = overviewBox().querySelector<HTMLElement>(`[data-key="${path}"]`);
  if (node === null) throw new Error(`no node for ${path}`);
  return node;
};
const focusedKey = () => (document.activeElement as HTMLElement | null)?.dataset.key;
const layoutIs = (layout: "map" | "overview" | "tour") =>
  document.querySelector("[data-slot=review-page]")?.getAttribute("data-layout") === layout;

describe("overview", () => {
  it("draws the changed directories from the entry down, and leaves out unlinked ones", async () => {
    renderReview();
    await loaded();
    await openOverview();
    expect(overviewRows()).toEqual([["src/routes/"], ["src/services/"]]);
    expect(nodeOf("group:src/routes").getAttribute("aria-label")).toMatch(
      /^src\/routes\/, 1 file, /,
    );
    expect(overviewBox().querySelector('[data-key="group:"]')).toBeNull();
    // Proved-mechanical files aren't in it: the map lists them with their proofs.
    expect(overviewBox().querySelector('[data-key="pnpm-lock.yaml"]')).toBeNull();
  });

  it("opens a directory's first file in the map on a click, and Esc goes back to it", async () => {
    renderReview();
    await loaded();
    await openOverview();
    await userEvent.click(nodeOf("group:src/services"));
    expect(layoutIs("map")).toBe(true);
    expect(scrolledTo().at(-1)).toBe("file-src/services/receipts.ts");
    await userEvent.keyboard("{Escape}");
    expect(layoutIs("overview")).toBe(true);
    expect(focusedKey()).toBe("group:src/services");
  });

  it("moves between files with the arrows, and Enter opens one", async () => {
    renderReview();
    await loaded();
    await openOverview();
    nodeOf("group:src/routes").focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(focusedKey()).toBe("group:src/services");
    await userEvent.keyboard("{ArrowDown}");
    expect(focusedKey()).toBe("group:src/services");
    await userEvent.keyboard("{ArrowUp}");
    expect(focusedKey()).toBe("group:src/routes");
    await userEvent.keyboard("{Enter}");
    expect(layoutIs("map")).toBe(true);
    expect(scrolledTo().at(-1)).toBe("file-src/routes/orders.ts");
  });

  it("names what an edge carries", async () => {
    renderReview();
    await loaded();
    await openOverview();
    const edge = overviewBox().querySelector("[data-slot=overview-edge]");
    expect(edge?.getAttribute("data-style") === "call").toBe(true);
    expect(edge?.querySelector("title")?.textContent).toBe(
      "src/routes/ imports, calls src/services/: cachedReceipt",
    );
  });
  it("lights the hovered directory's edges, and says nothing under the diagram", async () => {
    renderReview();
    await loaded();
    await openOverview();
    const edge = overviewBox().querySelector("[data-slot=overview-edge]");
    if (edge === null) throw new Error("no edge");
    await userEvent.hover(nodeOf("group:src/services"));
    expect(edge.hasAttribute("data-lit")).toBe(true);
    await userEvent.unhover(nodeOf("group:src/services"));
    expect(edge.hasAttribute("data-lit")).toBe(false);
    expect(overviewBox().querySelector("[data-slot=overview-detail]")).toBeNull();
    expect(overviewBox().querySelector("[data-slot=overview-legend]")).toBeNull();
  });

  // It renders the large fixture's map first, which takes about 9 s on CI's runners.
  it("draws a large PR by directory, and opens a directory in place", async () => {
    renderReview({ view: largeAnalysisView });
    await screen.findByRole("heading", {
      level: 1,
      name: largeAnalysisView.analysis.pullRequest?.title,
    });
    await openOverview();
    expect(overviewRows()).toEqual([
      ["src/module0/"],
      ["src/module1/"],
      ["src/module2/"],
      ["src/module3/"],
      ["src/module4/"],
      ["src/module5/"],
    ]);
    await userEvent.click(screen.getByRole("button", { name: "Show the files of src/module1/" }));
    expect(overviewBox().querySelector('[data-key="group:src/module1"]')).toBeNull();
    expect(nodeOf("src/module1/part7.ts")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Collapse src/module1/" }));
    expect(nodeOf("group:src/module1")).toBeTruthy();
  }, 30_000);

  it("takes the form chosen in the Feature flags menu, and keeps it", async () => {
    renderReview();
    await loaded();
    await openOverview();
    await userEvent.click(screen.getByRole("button", { name: "Feature flags" }));
    const forms = within(await screen.findByRole("group", { name: "Overview (preview)" }));
    expect(
      forms.getAllByRole("menuitemradio").map((item) => [item.textContent, item.ariaChecked]),
    ).toEqual([
      ["Data flow", "true"],
      ["Directories", "false"],
      ["Lanes", "false"],
      ["Bow tie", "false"],
      ["Flow rows", "false"],
    ]);
    await userEvent.click(forms.getByRole("menuitemradio", { name: "Flow rows" }));
    await userEvent.keyboard("{Escape}");
    expect(window.localStorage.getItem("megareviewer:overview-form")).toBe('"rows"');
    expect(screen.queryByRole("region", { name: "Overview of the changed files" })).toBeNull();
    const rows = within(screen.getByRole("region", { name: "Flow paths of the pull request" }));
    // A file outside the pull request starts no path: the file it uses says so.
    expect(rows.queryByText(/email-receipts/)).toBeNull();
    expect(
      rows.getAllByRole("button", { name: /^receipts, .*used in 1 place outside the PR$/ }).length,
    ).toBeGreaterThan(0);
    // Proved-mechanical files are listed apart, never a stop on a path.
    const also = within(rows.getByRole("region", { name: "Also changed" }));
    expect(also.getByRole("button", { name: "pnpm-lock.yaml" })).toBeTruthy();
    expect(rows.queryByRole("button", { name: /^pnpm-lock, / })).toBeNull();

    const [stop] = rows.getAllByRole("button", { name: /, (changed|new file)/ });
    if (stop === undefined) throw new Error("the fixture has a flow path");
    const path = stop.dataset.path;
    await userEvent.click(stop);
    expect(layoutIs("map")).toBe(true);
    await userEvent.keyboard("{Escape}");
    expect(layoutIs("overview")).toBe(true);
    expect((document.activeElement as HTMLElement | null)?.dataset.path).toBe(path);
  });

  it("is the data flow once an AI review has written one, and says why it's the directories until then", async () => {
    const first = renderReview();
    await loaded();
    const box = await openOverview();
    expect(box).toBeTruthy();
    expect(noDataFlow()?.textContent).toBe(
      "This AI review didn't write a data flow. Re-run it to get one. Until then, this is the changed directories and the calls between them.",
    );
    first.unmount();

    renderReview({ view: tourAnalysisView });
    await loaded();
    await userEvent.click(layoutSwitch().getByRole("button", { name: "Overview" }));
    const flow = within(dataFlowRegion());
    expect(screen.queryByRole("region", { name: "Overview of the changed files" })).toBeNull();
    expect(flow.getAllByRole("heading", { level: 3 }).map((one) => one.textContent)).toEqual([
      "Find the order",
      "Render the receipt, kept in memory",
      "Not in the picture",
    ]);
    expect(flow.getByText("keeps data")).toBeTruthy();

    const receipts = flow.getByRole("button", { name: /^receipts, existing file/ });
    await userEvent.click(receipts);
    expect(layoutIs("map")).toBe(true);
    await userEvent.keyboard("{Escape}");
    expect(layoutIs("overview")).toBe(true);
    expect((document.activeElement as HTMLElement | null)?.dataset.path).toBe(
      "src/services/receipts.ts",
    );
  });

  it("is the directories when that form is chosen, whatever the review wrote", async () => {
    window.localStorage.setItem("megareviewer:overview-form", '"directories"');
    renderReview({ view: tourAnalysisView });
    await loaded();
    expect(await openOverview()).toBeTruthy();
    expect(screen.queryByRole("region", { name: "How data moves through this change" })).toBeNull();
    expect(noDataFlow()).toBeNull();
  });

  it.each([
    ["lanes", "Flow paths of the pull request, by directory"],
    ["bow-tie", "Where the change is reached, what it runs through and what it ends in"],
  ])("draws the stored form %s", async (form, name) => {
    window.localStorage.setItem("megareviewer:overview-form", JSON.stringify(form));
    renderReview();
    await loaded();
    await userEvent.click(layoutSwitch().getByRole("button", { name: "Overview" }));
    expect(screen.getByRole("region", { name })).toBeTruthy();
  });
});

describe("the tour", () => {
  const withTour = () => {
    window.localStorage.setItem("megareviewer:review-layout", '"tour"');
  };
  const tourRegion = () => screen.getByRole("region", { name: "Tour steps" });

  it("is a layout beside the overview, which stays the overview, unless the Tour switch is off", async () => {
    withTour();
    const first = renderReview({ view: tourAnalysisView });
    await loaded();
    expect(await screen.findByRole("region", { name: "Tour steps" })).toBeTruthy();
    expect(layoutSwitch().getByRole("button", { name: "Tour" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    await waitFor(() => expect(window.location.search).toBe("?view=tour"));
    await userEvent.click(layoutSwitch().getByRole("button", { name: "Overview" }));
    expect(dataFlowRegion()).toBeTruthy();
    expect(() => tourRegion()).toThrow();
    await userEvent.click(layoutSwitch().getByRole("button", { name: "Tour" }));
    expect(await screen.findByRole("region", { name: "Tour steps" })).toBeTruthy();
    first.unmount();

    window.localStorage.setItem("megareviewer:tour", "false");
    renderReview({ view: tourAnalysisView });
    await loaded();
    expect(dataFlowRegion()).toBeTruthy();
    expect(() => tourRegion()).toThrow();
    expect(layoutSwitch().queryByRole("button", { name: "Tour" })).toBeNull();
  });

  it("shows the steps in order and their points", async () => {
    withTour();
    renderReview({ view: tourAnalysisView });
    await loaded();
    const steps = within(await screen.findByRole("region", { name: "Tour steps" }));
    expect(steps.getAllByRole("heading", { level: 2 }).map((one) => one.textContent)).toEqual([
      "Step 1: GET /orders/:id/receipt sends an order's receipt as plain text, or a 404",
      "Step 2: cachedReceipt keeps each order's receipt in memory once it's rendered",
      "Step 3: Tax lines are fetched up to 3 times before the receipt fails",
      "Step 4: Receipt lines show prices through formatMoney and dates through dayjs",
    ]);
    expect(steps.getByText("lines 14–21")).toBeTruthy();
    const [firstChip] = steps.getAllByRole("button", { name: /^Finding/ });
    expect(firstChip?.textContent).toContain(
      "Any signed-in user can read every customer's receipt",
    );
    expect(steps.queryByText("Suggested depth")).toBeNull();
    const list = within(screen.getByRole("navigation", { name: "Steps" }));
    expect(list.getAllByRole("link").map((one) => one.textContent)).toEqual([
      "1Receipt download■1, 1 blocking finding",
      "2Receipt cache▲1, 1 major finding",
      "3Tax line retries●1, 1 minor finding",
      "4Price and date formatting",
    ]);
    await userEvent.click(list.getByRole("link", { name: /^3Tax line retries/ }));
    expect(document.activeElement?.textContent).toContain("Step 3:");
    expect(screen.queryByRole("region", { name: "Overview of the changed files" })).toBeNull();
  });

  it("opens a chip's card in the map", async () => {
    withTour();
    renderReview({ view: tourAnalysisView });
    await loaded();
    const [chip] = within(await screen.findByRole("region", { name: "Tour steps" })).getAllByRole(
      "button",
      { name: /^Finding/ },
    );
    if (chip === undefined) throw new Error("no chip");
    await userEvent.click(chip);
    await waitFor(() => expect(layoutIs("map")).toBe(true));
  });

  it("keeps a comment on a step's line as a draft of the review, which the map shows", async () => {
    withTour();
    renderReview({ view: tourAnalysisView });
    await loaded();
    const region = await screen.findByRole("region", { name: "Tour steps" });
    const [number] = within(region).getAllByRole("button", { name: /^Comment on line \d+$/ });
    if (number === undefined) throw new Error("no commentable line");
    const line = Number(number.textContent);
    await userEvent.click(number);
    await typeInField(
      await within(region).findByRole("textbox", { name: `Comment on line ${line}` }),
      "Why here?",
    );
    await userEvent.click(within(region).getByRole("button", { name: "Add to review" }));
    const stored = z
      .array(z.object({ line: z.number(), body: z.string() }).passthrough())
      .parse(JSON.parse(window.localStorage.getItem(`megareviewer:hunk-comments:${id}`) ?? "[]"));
    expect(stored).toMatchObject([{ line, body: "Why here?" }]);

    await userEvent.click(layoutSwitch().getByRole("button", { name: "Code" }));
    await waitFor(() => expect(layoutIs("map")).toBe(true));
    expect(within(mainArea()).getByText("Why here?")).toBeTruthy();
  });

  it("opens a step in the map, marked and labelled, and comes back to it with Esc", async () => {
    withTour();
    renderReview({ view: tourAnalysisView });
    await loaded();
    const region = await screen.findByRole("region", { name: "Tour steps" });
    await userEvent.click(
      within(region).getByRole("button", {
        name: "Open src/services/receipts.ts lines 41–50 in code",
      }),
    );
    await waitFor(() => expect(layoutIs("map")).toBe(true));
    // The bar's switch goes back; there's no row of its own for it.
    expect(screen.queryByRole("button", { name: /^Back to/ })).toBeNull();
    const label = document.querySelector("[data-slot=tour-landing]");
    expect(label?.textContent).toContain("Tour step 2");
    // The label is what the map scrolls to, not the top of the part it's in.
    expect(scrolledTo().at(-1)).toBe(label?.id);
    // Every line of the step shows its rail, those the cache finding rests on too.
    expect(document.querySelectorAll("[data-point-mark=step]")).toHaveLength(10);
    // The "Tour step 2" label names the step, so its lines carry no number.
    expect(document.querySelector("[data-slot=step-number]")).toBeNull();

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(layoutIs("tour")).toBe(true));
    expect(document.activeElement?.textContent).toContain("Step 2:");
    // The step it came back to is the current one.
    const current = document.querySelector("[data-slot=tour-step][aria-current=step]");
    expect(current?.textContent).toContain("cachedReceipt keeps each order's receipt");
    const list = screen.getByRole("navigation", { name: "Steps" });
    expect(list.querySelector("[aria-current=step]")?.textContent).toContain("Receipt cache");
  });

  it("switches with the bar between the tour's current step and its lines in the map", async () => {
    withTour();
    window.sessionStorage.clear();
    renderReview({ view: tourAnalysisView });
    await loaded();
    await screen.findByRole("region", { name: "Tour steps" });
    window.sessionStorage.setItem(`megareviewer:tour-step:${id}`, "3");
    await userEvent.click(layoutSwitch().getByRole("button", { name: "Code" }));
    await waitFor(() => expect(layoutIs("map")).toBe(true));
    expect(document.querySelector("[data-slot=tour-landing]")?.textContent).toContain(
      "Tour step 3",
    );
    await userEvent.click(layoutSwitch().getByRole("button", { name: "Tour" }));
    await waitFor(() => expect(layoutIs("tour")).toBe(true));
    expect(document.activeElement?.textContent).toContain("Step 3:");
  });

  it("is opened from the layout switch, which shows only with a tour", async () => {
    renderReview({ view: tourAnalysisView });
    await loaded();
    expect(layoutIs("map")).toBe(true);
    const tour = layoutSwitch().getByRole("button", { name: "Tour" });
    // It says how long the tour is, beside its name and to a screen reader.
    expect(tour.textContent).toContain("4");
    expect(description(tour)).toBe("4 steps");
    await userEvent.click(tour);
    await waitFor(() => expect(layoutIs("tour")).toBe(true));
    expect(screen.getByRole("region", { name: "Tour steps" })).toBeTruthy();
  });

  it("lands the review before the tour, keeping the tour's place until it arrives", async () => {
    const ran = tourAnalysisView.analysis;
    const writing = (from: Analysis): Analysis => ({
      ...from,
      stages: { ...from.stages, steps: "running" },
      steps: null,
      dataFlow: null,
    });
    const { setView } = renderReview({
      view: { ...fixture, analysis: writing(analysisInProgress(ran, 2)) },
    });
    await loaded();
    expect(within(reviewBar()).getByRole("button", { name: "Reviewing…" })).toBeTruthy();
    // The tour's button has its place from the run's start.
    expect(layoutSwitch().getByRole("button", { name: "Tour" }).getAttribute("aria-disabled")).toBe(
      "true",
    );
    const landings: string[] = [];
    const page = document.querySelector("[data-slot=review-page]");
    if (page === null) throw new Error("no page");
    // The phases the landing leaves: with no motion in tests, "measure" goes straight to "done".
    const watch = new MutationObserver((records) => {
      for (const record of records) landings.push(record.oldValue ?? "");
    });
    watch.observe(page, {
      attributes: true,
      attributeFilter: ["data-landing"],
      attributeOldValue: true,
    });

    // The review lands while the tour is still being written.
    setView({ ...fixture, analysis: writing(ran) });
    await waitFor(() => expect(addToReview(FINDING).hasAttribute("disabled")).toBe(false));
    const tour = layoutSwitch().getByRole("button", { name: "Tour" });
    expect(tour.getAttribute("aria-disabled")).toBe("true");
    expect(description(tour)).toBe("Claude is still writing the tour");
    expect(tour.className).toMatch(AI_HIGHLIGHT);
    const rerun = screen.getByRole("button", { name: "Re-run" });
    expect(rerun.className).toMatch(AI_HIGHLIGHT);
    expect(rerun.getAttribute("aria-disabled")).toBe("true");
    expect(description(rerun)).toBe("Claude is still writing the tour");
    const remove = screen.getByRole("button", { name: "Remove AI review…" });
    expect(remove.getAttribute("aria-disabled")).toBe("true");
    expect(description(remove)).toBe("Claude is still writing the tour");
    await userEvent.click(remove);
    expect(screen.queryByRole("dialog", { name: "Remove AI review" })).toBeNull();
    expect(screen.queryByText("The tour is ready")).toBeNull();

    // It arrives in place, enabled, said once; the review doesn't land again.
    setView(tourAnalysisView);
    await waitFor(() =>
      expect(
        layoutSwitch().getByRole("button", { name: "Tour" }).hasAttribute("aria-disabled"),
      ).toBe(false),
    );
    expect(screen.getByText("The tour is ready").closest("[role=status]")).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "Remove AI review…" }).getAttribute("aria-disabled"),
    ).not.toBe("true");
    await act(async () => {});
    watch.disconnect();
    expect(landings.filter((phase) => phase === "measure")).toHaveLength(1);
  });

  it("says in the Overview that the flow is being written, and draws it in place when it comes", async () => {
    const ran = tourAnalysisView.analysis;
    const { setView } = renderReview({
      view: {
        ...fixture,
        analysis: {
          ...ran,
          stages: { ...ran.stages, steps: "running" },
          steps: null,
          dataFlow: null,
        },
      },
    });
    await loaded();
    await userEvent.click(layoutSwitch().getByRole("button", { name: "Overview" }));
    expect(noDataFlow()?.textContent).toBe("How data moves through this change is being written.");
    expect(overviewBox()).toBeTruthy();

    setView(tourAnalysisView);
    await waitFor(() => expect(dataFlowRegion()).toBeTruthy());
    expect(noDataFlow()).toBeNull();
    expect(layoutIs("overview")).toBe(true);
  });

  it.each([
    ["fails", { stage: "steps" as const, code: "model-error", message: "Overloaded" }, "failed"],
    ["leaves too few steps", null, "done"],
  ] as const)("goes from the switch when the tour %s", async (_, stepsError, status) => {
    const ran = tourAnalysisView.analysis;
    const { setView } = renderReview({
      view: {
        ...fixture,
        analysis: { ...ran, stages: { ...ran.stages, steps: "running" }, steps: null },
      },
    });
    await loaded();
    expect(layoutSwitch().getByRole("button", { name: "Tour" })).toBeTruthy();
    setView({
      ...fixture,
      analysis: { ...ran, stages: { ...ran.stages, steps: status }, steps: [], stepsError },
    });
    await waitFor(() => expect(layoutSwitch().queryByRole("button", { name: "Tour" })).toBeNull());
    expect(screen.queryByText("The tour is ready")).toBeNull();
  });

  it("isn't a layout without a tour, where the overview is shown in its place", async () => {
    withTour();
    renderReview();
    await loaded();
    expect(overviewBox()).toBeTruthy();
    expect(() => tourRegion()).toThrow();
    expect(screen.queryByText(/the tour/i)).toBeNull();
    expect(layoutSwitch().queryByRole("button", { name: "Tour" })).toBeNull();
    await waitFor(() => expect(window.location.search).toBe("?view=overview"));
  });
});

describe("the tour while the findings are written", () => {
  const ran = tourAnalysisView.analysis;
  const tourRegion = () => screen.getByRole("region", { name: "Tour steps" });
  const tourButton = () => layoutSwitch().getByRole("button", { name: "Tour" });
  const ready = () => waitFor(() => expect(tourButton().hasAttribute("aria-disabled")).toBe(false));
  /** The tour's PR before anyone asked for the model. */
  const unasked: AnalysisView = {
    ...tourAnalysisView,
    analysis: {
      ...analysisFailed(ran, "intent", "unused"),
      stages: { ...ran.stages, intent: "skipped", findings: "skipped", steps: "skipped" },
      modelError: null,
      modelOption: null,
      steps: null,
      dataFlow: null,
    },
  };
  /** Its run with the review still running, and the steps pass in `steps`. */
  const reviewing = (
    steps: "running" | "done" | "failed" | "skipped",
    written = ran.steps,
  ): AnalysisView => {
    const running = analysisInProgress(ran, 2);
    return {
      ...tourAnalysisView,
      analysis: {
        ...running,
        modelOption: ran.modelOption,
        stages: { ...running.stages, steps },
        steps: steps === "done" ? written : null,
        dataFlow: steps === "done" ? ran.dataFlow : null,
        stepsError:
          steps === "failed"
            ? { stage: "steps", code: "model-error", message: "Overloaded" }
            : null,
      },
    };
  };
  /** The page on the tour's PR, where the reviewer does `first`, asks for a review and it starts. */
  const askHere = async (first: () => Promise<void> = async () => {}) => {
    const page = renderReview({
      view: unasked,
      respond: (request) =>
        request.url === `${viewPath}/model` ? jsonResponse(200, { analysisId: id }) : undefined,
    });
    await loaded();
    await first();
    const button = within(reviewBar()).getByRole("button", { name: "Request AI review" });
    await waitFor(() => expect(button.getAttribute("aria-disabled")).not.toBe("true"));
    await userEvent.click(button);
    page.setView(reviewing("running"));
    await within(reviewBar()).findByRole("button", { name: "Reviewing…" });
    return page;
  };

  it("has the Tour button as written from the run's start, when the run asked for a tour", async () => {
    await askHere();
    expect(tourButton().getAttribute("aria-disabled")).toBe("true");
    expect(description(tourButton())).toBe("Claude is still writing the tour");
    cleanup();

    // A run that asked for none, and the Tour switch off: the switch is what it was.
    renderReview({ view: reviewing("skipped") });
    await loaded();
    expect(layoutSwitch().queryByRole("button", { name: "Tour" })).toBeNull();
    cleanup();
    window.localStorage.setItem("megareviewer:tour", "false");
    renderReview({ view: reviewing("running") });
    await loaded();
    expect(layoutSwitch().queryByRole("button", { name: "Tour" })).toBeNull();
  });

  it("shows the tour once its pass has ended, without points, and the code as before the run", async () => {
    // The page saw the run start on an analysis with points: the last run's, still on show.
    const { setView } = renderReview({ view: fixture });
    await loaded();
    setView(reviewing("done"));
    await ready();
    expect(description(tourButton())).toBe("4 steps");
    expect(tourButton().textContent).toContain("4");
    // The review is still running, and the code is as it was, with its points.
    expect(within(reviewBar()).getByRole("button", { name: "Reviewing…" })).toBeTruthy();
    expect(pointCard(FINDING)).toBeTruthy();

    await userEvent.click(tourButton());
    await waitFor(() => expect(layoutIs("tour")).toBe(true));
    const steps = within(tourRegion());
    expect(steps.getAllByRole("heading", { level: 2, name: /^Step \d/ })).toHaveLength(4);
    expect(steps.queryAllByRole("button", { name: /^Finding/ })).toHaveLength(0);
    expect(steps.queryByRole("region", { name: "After the tour" })).toBeNull();
    const list = within(screen.getByRole("navigation", { name: "Steps" }));
    expect(list.getAllByRole("link").map((one) => one.textContent)).not.toContainEqual(
      expect.stringContaining("finding"),
    );
    // The data flow came with it, drawn in place.
    await userEvent.click(layoutSwitch().getByRole("button", { name: "Overview" }));
    expect(dataFlowRegion()).toBeTruthy();
  });

  /** The review lands: the run is over, the tour's pass too. */
  const end = async (setView: (view: AnalysisView) => void) => {
    setView(tourAnalysisView);
    await waitFor(() => expect(addToReview(FINDING).hasAttribute("disabled")).toBe(false));
  };
  const chipsOnSteps = () => within(tourRegion()).getAllByRole("button", { name: /^Finding/ });

  it("opens the tour by itself once the review has ended, on the page it was asked from, left untouched since", async () => {
    window.localStorage.setItem("megareviewer:review-layout", '"map"');
    const { setView } = await askHere();
    const writing = tourButton();
    setView(reviewing("done"));
    await ready();
    expect(tourButton()).not.toBe(writing);
    expect(tourButton().getAttribute("data-arrived")).toBe("true");
    expect(screen.getByText("The tour is ready").closest("[role=status]")).not.toBeNull();
    // While the findings are written, the page stays where it is.
    expect(layoutIs("map")).toBe(true);
    expect(tourButton().getAttribute("aria-pressed")).toBe("false");

    const arrived = tourButton();
    setView(tourAnalysisView);
    await waitFor(() => expect(layoutIs("tour")).toBe(true));
    expect(window.location.search).toBe("?view=tour");
    expect(tourButton().getAttribute("aria-pressed")).toBe("true");
    expect(tourButton()).toBe(arrived);
    // It comes in as the page's doing, and isn't the reviewer's choice of layout.
    expect(document.querySelector("[data-slot=understand]")?.getAttribute("data-opened")).toBe(
      "by-itself",
    );
    expect(window.localStorage.getItem("megareviewer:review-layout")).toBe('"map"');
    // With the review in it: the chips on the steps.
    expect(chipsOnSteps().length).toBe(
      tourOf(ran, pointsOf(ran))?.steps.flatMap((step) => step.points).length,
    );

    // Back is the code, at rest with its points.
    act(() => window.history.back());
    await waitFor(() => expect(layoutIs("map")).toBe(true));
    expect(pointCard(FINDING)).toBeTruthy();
    expect(document.querySelector("[data-slot=review-page]")?.getAttribute("data-landing")).toBe(
      "done",
    );
  });

  it.each([
    ["a scroll", () => fireEvent.wheel(window)],
    ["a key", () => fireEvent.keyDown(document.body, { key: "Shift" })],
    ["a click", () => fireEvent.pointerDown(document.body)],
    ["a touch", () => fireEvent.touchStart(document.body)],
  ])("leaves the layout as it is after %s since the request", async (_, touch) => {
    const { setView } = await askHere();
    touch();
    setView(reviewing("done"));
    await ready();
    expect(screen.getByText("The tour is ready")).toBeTruthy();
    await end(setView);
    expect(layoutIs("map")).toBe(true);
  });

  it("opens the tour when it arrives in the same render as the review", async () => {
    const { setView } = await askHere();
    setView(tourAnalysisView);
    await waitFor(() => expect(layoutIs("tour")).toBe(true));
    expect(chipsOnSteps().length).toBeGreaterThan(0);
  });

  it("opens the tour when it arrives after the review has landed", async () => {
    const { setView } = await askHere();
    setView({
      ...tourAnalysisView,
      analysis: { ...ran, stages: { ...ran.stages, steps: "running" }, steps: null },
    });
    await waitFor(() => expect(pointCard(FINDING)).toBeTruthy());
    expect(layoutIs("map")).toBe(true);
    setView(tourAnalysisView);
    await waitFor(() => expect(layoutIs("tour")).toBe(true));
    expect(chipsOnSteps().length).toBeGreaterThan(0);
  });

  it("stays where the reviewer can see what failed when the findings pass fails", async () => {
    const { setView } = await askHere();
    setView(reviewing("done"));
    await ready();
    const failed = analysisFailed(ran, "findings", "Overloaded");
    setView({
      ...tourAnalysisView,
      analysis: {
        ...failed,
        stages: { ...failed.stages, steps: "done" },
        steps: ran.steps,
        dataFlow: ran.dataFlow,
      },
    });
    await within(reviewBar()).findByRole("button", { name: "Try again" });
    expect(tourButton().hasAttribute("aria-disabled")).toBe(false);
    expect(layoutIs("map")).toBe(true);
  });

  it("opens the tour after a review that landed above the line being read, moving the window", async () => {
    // The reviewer asked from further down the code: the cards landing above the line at the top
    // of the window push it down 40px, and the landing scrolls 40px to put it back.
    let y = 400;
    vi.spyOn(window, "scrollY", "get").mockImplementation(() => y);
    const scrollBy = vi.fn((options?: ScrollToOptions | number, _y?: number) => {
      if (typeof options === "object") y += options.top ?? 0;
    });
    const { scrollBy: original } = window;
    window.scrollBy = scrollBy;
    const { setView } = await askHere(async () => {
      const changes = screen.getByRole("region", { name: "Changes" });
      vi.spyOn(changes, "getBoundingClientRect").mockReturnValue(
        DOMRect.fromRect({ y: -400, width: 800, height: 4000 }),
      );
      const row = changes.querySelector("[role=row][data-line]");
      if (row === null) throw new Error("no line");
      vi.spyOn(row, "getBoundingClientRect").mockImplementation(() => {
        const phase = document.querySelector("[data-landing]")?.getAttribute("data-landing");
        return DOMRect.fromRect({ y: phase === "measure" ? 80 : 120, height: 20 });
      });
      document.elementFromPoint = () => row;
    });

    setView({
      ...tourAnalysisView,
      analysis: { ...ran, stages: { ...ran.stages, steps: "running" }, steps: null },
    });
    await waitFor(() => expect(pointCard(FINDING)).toBeTruthy());
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 40, behavior: "instant" });
    expect(layoutIs("map")).toBe(true);
    setView(tourAnalysisView);
    await waitFor(() => expect(layoutIs("tour")).toBe(true));
    Reflect.deleteProperty(document, "elementFromPoint");
    window.scrollBy = original;
  });

  /** Clicks the first of the buttons named `name`, once there's one. */
  const clickFirst = async (name: string | RegExp) => {
    const [button] = await screen.findAllByRole("button", { name });
    if (button === undefined) throw new Error(`no ${name}`);
    await userEvent.click(button);
  };

  it.each([
    ["a line comment's box", () => clickFirst(/^Comment on line \d+$/)],
    ["a thread's reply", () => clickFirst("Reply…")],
  ])("leaves the layout as it is with %s open since before the request", async (_, open) => {
    const { setView } = await askHere(async () => {
      await open();
      await typeInField(
        await screen.findByRole("textbox", { name: /^(Comment on|Reply to)/ }),
        "Half",
      );
    });
    expect(document.querySelector("[data-slot=comment-field]")).not.toBeNull();
    setView(reviewing("done"));
    await ready();
    await end(setView);
    expect(layoutIs("map")).toBe(true);
    expect(screen.getByRole("textbox", { name: /^(Comment on|Reply to)/ }).textContent).toContain(
      "Half",
    );
  });

  it("leaves the layout as it is when the window isn't where it was at the request", async () => {
    const { setView } = await askHere();
    vi.spyOn(window, "scrollY", "get").mockReturnValue(320);
    setView(reviewing("done"));
    await ready();
    await end(setView);
    expect(layoutIs("map")).toBe(true);
  });

  /** The tour's PR after a run, where the reviewer runs it again from the dialog. */
  const rerunHere = async () => {
    let running: AnalysisView | null = null;
    const page = renderReview({
      view: tourAnalysisView,
      respond: (request) => {
        if (request.url === `${viewPath}/model` && request.method === "POST") {
          running = reviewing("running");
          return jsonResponse(200, { analysisId: id });
        }
        return request.url === viewPath && request.method === "GET" && running !== null
          ? jsonResponse(200, running)
          : undefined;
      },
    });
    await loaded();
    await userEvent.click(screen.getByRole("button", { name: "Re-run" }));
    const dialog = await screen.findByRole("dialog", { name: "Re-run AI review" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Re-run" }));
    // The old run is gone at once, its tour with it: the page starts afresh on the new one.
    await within(reviewBar()).findByRole("button", { name: "Reviewing…" });
    expect(tourButton().getAttribute("aria-disabled")).toBe("true");
    return {
      setView: (next: AnalysisView) => {
        running = next;
        page.setView(next);
      },
    };
  };

  it("opens a Re-run's tour by itself on a page left untouched since the dialog's Re-run", async () => {
    const { setView } = await rerunHere();
    setView(reviewing("done"));
    await ready();
    expect(layoutIs("map")).toBe(true);
    setView(tourAnalysisView);
    await waitFor(() => expect(layoutIs("tour")).toBe(true));
  });

  it("leaves the layout as it is after a key pressed since the dialog's Re-run", async () => {
    const { setView } = await rerunHere();
    fireEvent.keyDown(document.body, { key: "Shift" });
    setView(reviewing("done"));
    await ready();
    await end(setView);
    expect(layoutIs("map")).toBe(true);
  });

  it("opens the tour of a run tried again by itself, as one asked for", async () => {
    const failed = analysisFailed(ran, "findings", "Overloaded");
    const { setView } = renderReview({
      view: { ...tourAnalysisView, analysis: { ...failed, steps: null, dataFlow: null } },
      respond: (request) =>
        request.url === `${viewPath}/model` ? jsonResponse(200, { analysisId: id }) : undefined,
    });
    await loaded();
    await userEvent.click(within(reviewBar()).getByRole("button", { name: "Try again" }));
    setView(reviewing("running"));
    await within(reviewBar()).findByRole("button", { name: "Reviewing…" });
    setView(reviewing("done"));
    await ready();
    expect(layoutIs("map")).toBe(true);
    setView(tourAnalysisView);
    await waitFor(() => expect(layoutIs("tour")).toBe(true));
  });

  it("never opens the tour by itself on a page opened while the review runs", async () => {
    const { setView } = renderReview({ view: reviewing("running") });
    await loaded();
    setView(reviewing("done"));
    await ready();
    await end(setView);
    expect(layoutIs("map")).toBe(true);
  });

  it("leaves a tour the reviewer took mid-run as it is when the review lands in it", async () => {
    const { setView } = await askHere();
    setView(reviewing("done"));
    await ready();
    await userEvent.click(tourButton());
    await waitFor(() => expect(layoutIs("tour")).toBe(true));
    setView(tourAnalysisView);
    await waitFor(() => expect(chipsOnSteps().length).toBeGreaterThan(0));
    expect(document.querySelector("[data-slot=understand]")?.hasAttribute("data-opened")).toBe(
      false,
    );
  });

  it.each([
    ["fails", "failed" as const, "The data flow couldn't be written: Overloaded"],
    ["leaves too few steps", "done" as const, null],
  ])("takes the button off when the tour %s while the review runs", async (_, status, line) => {
    const { setView } = await askHere();
    setView(reviewing(status, []));
    await waitFor(() => expect(layoutSwitch().queryByRole("button", { name: "Tour" })).toBeNull());
    expect(screen.queryByText("The tour is ready")).toBeNull();
    expect(layoutIs("map")).toBe(true);
    await userEvent.click(layoutSwitch().getByRole("button", { name: "Overview" }));
    expect(noDataFlow()?.textContent ?? null).toBe(line);
  });
});

describe("layouts", () => {
  it("have no overview until the Feature flags menu's Overview switch turns it on", async () => {
    window.localStorage.removeItem("megareviewer:overview");
    window.history.replaceState(null, "", "/?view=overview");
    renderReview();
    await loaded();
    expect(screen.queryByRole("group", { name: "Layout" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Overview of the changed files" })).toBeNull();
    await waitFor(() => expect(window.location.search).toBe("?view=code"));

    await userEvent.click(screen.getByRole("button", { name: "Feature flags" }));
    const overview = await screen.findByRole("menuitemcheckbox", { name: "Overview" });
    expect(overview.getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByRole("group", { name: "Overview (preview)" })).toBeNull();
    await userEvent.click(overview);
    expect(window.localStorage.getItem("megareviewer:overview")).toBe("true");
    expect(await screen.findByRole("group", { name: "Overview (preview)" })).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    await openOverview();
    expect(window.location.search).toBe("?view=overview");
  });

  it("are switched in the bar, which shows the one in use, and not in the Feature flags menu", async () => {
    renderReview();
    await loaded();
    const code = layoutSwitch().getByRole("button", { name: "Code" });
    const overview = layoutSwitch().getByRole("button", { name: "Overview" });
    expect(code.getAttribute("aria-pressed")).toBe("true");
    await userEvent.click(overview);
    expect(overviewBox()).toBeTruthy();
    expect(overview.getAttribute("aria-pressed")).toBe("true");
    expect(window.location.search).toBe("?view=overview");
    await userEvent.click(screen.getByRole("button", { name: "Feature flags" }));
    await screen.findByRole("menuitemcheckbox", { name: "Tour (preview)" });
    expect(screen.queryByRole("menuitemradio", { name: "Overview" })).toBeNull();
  });

  it("are entries of the browser's history, so Back goes from the code to the overview", async () => {
    renderReview();
    await loaded();
    await waitFor(() => expect(window.location.search).toBe("?view=code"));
    await openOverview();
    await userEvent.click(nodeOf("group:src/routes"));
    expect(layoutIs("map")).toBe(true);
    expect(window.location.search).toBe("?view=code");
    act(() => window.history.back());
    await waitFor(() => expect(layoutIs("overview")).toBe(true));
    act(() => window.history.back());
    await waitFor(() => expect(layoutIs("map")).toBe(true));
  });

  it("go back to where the reader was when nothing moved in the overview", async () => {
    renderReview();
    await loaded();
    await userEvent.click(cardOf(h.routeImports));
    await userEvent.click(layoutSwitch().getByRole("button", { name: "Overview" }));
    expect(layoutIs("overview")).toBe(true);
    const back = vi.spyOn(window.history, "back");
    await userEvent.click(layoutSwitch().getByRole("button", { name: "Code" }));
    expect(back).toHaveBeenCalledOnce();
    await waitFor(() => expect(layoutIs("map")).toBe(true));
  });

  it("remember the choice for every PR, and read a stored call tree as the overview", async () => {
    const first = renderReview();
    await loaded();
    await openOverview();
    expect(window.localStorage.getItem("megareviewer:review-layout")).toBe('"overview"');
    first.unmount();
    window.history.replaceState(null, "", "/");

    window.localStorage.setItem("megareviewer:review-layout", '"tree"');
    renderReview();
    await loaded();
    expect(overviewBox()).toBeTruthy();
    expect(layoutIs("overview")).toBe(true);
  });
});

describe("parts of a split hunk", () => {
  it("sit next to each other on their file's card, which names no definitions", async () => {
    renderReview();
    await loaded();
    const cache = cardOf(p.cache);
    // The code names what the part defines.
    expect(cache.querySelector("[data-slot=hunk-part]")).toBeNull();
    expect(within(cache).queryByText("Related parts")).toBeNull();
    // No lines lie between the two parts of one hunk, so no fold either.
    expect(placeOf(p.retry).nextElementSibling).toBe(placeOf(p.cache));
    // Nor a divider: the lines run on as in the diff.
    expect(placeOf(p.cache).classList.contains("border-t")).toBe(false);
  });

  it("put a point on the part showing its lines, with no link from the rest of its hunk", async () => {
    renderReview();
    await loaded();
    expect(within(cardOf(p.retry)).getByRole("article", { name: RETRIES })).toBeTruthy();
    expect(within(cardOf(p.cache)).queryByRole("article", { name: RETRIES })).toBeNull();
    expect(cardOf(p.cache).querySelector("[data-slot=point-mention]")).toBeNull();
  });

  it("show a comment in the part that holds its line", async () => {
    window.localStorage.setItem(
      `megareviewer:hunk-comments:${id}`,
      JSON.stringify([{ hunkId: h.retryAndCache, side: "new", line: 45, body: "Evict these." }]),
    );
    renderReview();
    await loaded();
    expect(cardOf(p.cache).querySelector("[data-slot=line-comment]")?.textContent).toContain(
      "Evict these.",
    );
    expect(cardOf(p.retry).querySelector("[data-slot=line-comment]")).toBeNull();
  });
});

describe("navigation", () => {
  it("never show contract, on a file's card or its parts", async () => {
    renderReview();
    await loaded();
    const orders = fileCardOf("src/routes/orders.ts");
    expect(orders.querySelector("[data-slot=file-card-header]")?.textContent).not.toMatch(
      /contract/,
    );
    expect(orders.querySelector("[data-slot=hunk-contract-reason]")).toBeNull();
    expect(cardOf(h.receiptRoute).querySelector("[data-slot=hunk-header]")).toBeNull();
    expect(cardOf(h.routeImports).querySelector("[data-slot=hunk-header]")).toBeNull();
    expect(within(cardOf(h.receiptRoute)).queryByRole("button", { name: "contract" })).toBeNull();
    expect(cardOf(h.receiptRoute).querySelector("[data-slot=part-risk]")).toBeNull();
  });

  it("name a file on its card without a status for modified, a part count or a Reviewed mark", async () => {
    renderReview();
    await loaded();
    const orders = fileCardOf("src/routes/orders.ts");
    expect(orders.querySelector("[data-slot=file-status]")).toBeNull();
    expect(orders.querySelector("[data-slot=file-card-header]")?.textContent).not.toMatch(/part/);
    expect(within(orders).queryByRole("checkbox")).toBeNull();
    // The line between the imports and the route is a fold.
    const gap = orders.querySelector("[data-slot=file-gap]");
    expect(gap?.textContent).toBe("1 line unchanged");
    expect(gap?.querySelector("[data-slot=unfold-icon]")).not.toBeNull();
  });

  it("open a card's folds whole on a click, fetching the file once", async () => {
    const user = userEvent.setup();
    const { requests } = renderReview();
    await loaded();
    const orders = fileCardOf("src/routes/orders.ts");
    const folds = () =>
      [...orders.querySelectorAll("[data-slot=file-gap]")].map((gap) => gap.textContent);
    const fileRequests = () => requests.filter((request) => request.url.includes("/files/"));
    expect(folds()).toEqual(["1 line unchanged", "4 lines unchanged", "Unchanged lines below"]);
    expect(fileRequests()).toEqual([]);

    // Below the last part the file's length isn't known until it's fetched.
    await user.click(within(orders).getByRole("button", { name: "Unchanged lines below" }));
    await waitFor(() => expect(within(orders).getByText("// unchanged line 64")).toBeTruthy());
    expect(folds()).toEqual(["1 line unchanged", "4 lines unchanged"]);
    // Both numbers: the PR removed 6 lines above it.
    const row = within(orders).getByText("// unchanged line 35").closest("[role=row]");
    expect(row?.textContent).toMatch(/^2935/);

    await user.click(within(orders).getByRole("button", { name: "4 lines unchanged" }));
    expect(folds()).toEqual(["1 line unchanged"]);
    expect(within(orders).getByText("// unchanged line 25")).toBeTruthy();
    expect(fileRequests().map((request) => request.url)).toEqual([
      `/api/analyses/${id}/files/head/src%2Froutes%2Forders.ts`,
    ]);
  });

  it("scroll a card's lines sideways as one, its parts and opened folds together", async () => {
    const user = userEvent.setup();
    renderReview();
    await loaded();
    const orders = fileCardOf("src/routes/orders.ts");
    await user.click(within(orders).getByRole("button", { name: "4 lines unchanged" }));
    await within(orders).findByText("// unchanged line 25");
    // A suggestion in a finding's card scrolls on its own, as a thread's does.
    const scrollers = [...orders.querySelectorAll(".overflow-x-auto")].filter(
      (one) => one.closest("[data-slot=point-fold], [data-slot=line-row]") === null,
    );
    expect(scrollers.map((one) => one.getAttribute("data-slot"))).toEqual(["file-lines"]);
    // What isn't a line stays at the visible width while the lines scroll under it.
    expect(orders.querySelector("[data-slot=file-gap]")?.className).toMatch(/sticky left-0/);
  });

  it("say on the fold when its file can't be fetched", async () => {
    const user = userEvent.setup();
    renderReview({
      respond: (request) =>
        request.url.includes("/files/")
          ? failure(502, "host-error", "GitHub returned 500")
          : undefined,
    });
    await loaded();
    const orders = fileCardOf("src/routes/orders.ts");
    await user.click(within(orders).getByRole("button", { name: "4 lines unchanged" }));
    expect((await within(orders).findByRole("alert")).textContent).toMatch(/GitHub returned 500/);
    // Clicking again tries again.
    expect(within(orders).getByRole("button", { name: "4 lines unchanged" })).toBeTruthy();
  });
});

describe("without the model", () => {
  const withoutModel: AnalysisView = {
    ...fixture,
    analysis: {
      ...analysis,
      intent: null,
      findings: [],
      stages: {
        ...analysis.stages,
        intent: "skipped",
        findings: "skipped",
        steps: "skipped",
      },
      pullRequest:
        analysis.pullRequest === null
          ? null
          : {
              ...analysis.pullRequest,
              description: "\nAdds receipts. <b>Not bold</b>\n\nMoves formatMoney too.",
            },
    },
  };

  it("shows the title and the description's first sentence, rule marks only, and no points", async () => {
    renderReview({ view: withoutModel });
    await loaded();
    // Markup is text, and doesn't start a sentence.
    expect(screen.getByText("Adds receipts. <b>Not bold</b>")).toBeTruthy();
    expect(screen.queryByText(/Moves formatMoney too/)).toBeNull();
    expect(document.querySelector("[data-slot=point-stepper]")).toBeNull();
    expect(screen.queryByRole("article")).toBeNull();
  });

  it("offers a review, since the reviewer's own verdict is a review in itself", async () => {
    renderReview({ view: { ...withoutModel, isAuthor: true } });
    await loaded();
    // It's in the bar, in reach wherever the page is scrolled, and counts what will post.
    expect(within(reviewBar()).queryByRole("button", { name: /^Submit review…/ })).toBeNull();
    expect(await openSubmit()).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    window.localStorage.setItem(
      `megareviewer:hunk-comments:${id}`,
      JSON.stringify([{ hunkId: h.receiptRoute, side: "new", line: 12, body: "Check the owner." }]),
    );
    renderReview({ view: { ...withoutModel, isAuthor: true } });
    await loaded();
    expect(
      screen.getAllByRole("button", { name: /^Submit review…/ }).at(-1)?.textContent,
    ).toContain("1 to post");
  });

  it("shows what was asked in full, as text, in the details", async () => {
    renderReview({ view: withoutModel });
    await loaded();
    await userEvent.click(screen.getByRole("button", { name: "Details" }));
    const asked = screen.getByRole("dialog", { name: "What was asked" });
    expect(
      within(asked).getByText(/^Adds receipts\. <b>Not bold<\/b>\s+Moves formatMoney too\.$/),
    ).toBeTruthy();
    expect(within(asked).getByText(/^SHOP-142 · /)).toBeTruthy();
    expect(within(asked).getByText("Commits (3)")).toBeTruthy();
  });
});

describe("drafts when the pull request has new commits", () => {
  const storedOn = (analysisId: AnalysisId) =>
    window.localStorage.getItem(`megareviewer:hunk-comments:${analysisId}`);
  const keep = (analysisId: AnalysisId, drafts: readonly HunkComment[]) =>
    window.localStorage.setItem(`megareviewer:hunk-comments:${analysisId}`, JSON.stringify(drafts));
  const draft = (line: number, body: string): HunkComment => ({
    hunkId: h.receiptRoute,
    side: "new",
    line,
    body,
  });
  const displaced = {
    path: "src/routes/orders.ts",
    side: "new",
    line: 9,
    lines: ["const ttl = 60;"],
    body: "Too long.",
  };
  const after = { ...fixture, otherAnalyses: [otherId] };
  const draftsPath = `${viewPath}/drafts`;

  it("brings the drafts left on the PR's earlier analysis, and shows the ones without lines", async () => {
    const left = [draft(3, "Why this?"), draft(9, "Too long.")];
    keep(otherId, left);
    const { requests } = renderReview({
      view: after,
      respond: (request) =>
        request.url === draftsPath
          ? jsonResponse(200, { hunkComments: [draft(14, "Why this?")], displaced: [displaced] })
          : undefined,
    });
    await loaded();
    expect(await within(mainArea()).findByText("Why this?")).toBeTruthy();
    expect(requests.find((request) => request.url === draftsPath)?.body).toEqual({
      from: otherId,
      hunkComments: left,
    });
    const region = screen.getByRole("region", { name: "Drafts on code that changed" });
    expect(region.textContent).toContain("const ttl = 60;");
    expect(region.textContent).toContain("Too long.");
    // They moved: nothing is left to bring again, or to post twice.
    await waitFor(() => expect(storedOn(otherId)).toBeNull());
    expect(JSON.parse(storedOn(id) ?? "")).toEqual([draft(14, "Why this?")]);

    await userEvent.click(within(region).getByRole("button", { name: "Discard" }));
    expect(screen.queryByRole("region", { name: "Drafts on code that changed" })).toBeNull();
  });

  it("leaves the drafts where they were when they can't be brought, and tries again", async () => {
    keep(otherId, [draft(3, "Why this?")]);
    let attempts = 0;
    renderReview({
      view: after,
      respond: (request) => {
        if (request.url !== draftsPath) return undefined;
        attempts += 1;
        return attempts === 1
          ? failure(500, "internal", "Out of luck")
          : jsonResponse(200, { hunkComments: [draft(14, "Why this?")], displaced: [] });
      },
    });
    await loaded();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Couldn't bring your drafts from the earlier analysis.");
    expect(JSON.parse(storedOn(otherId) ?? "")).toHaveLength(1);
    await userEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await within(mainArea()).findByText("Why this?")).toBeTruthy();
    await waitFor(() => expect(storedOn(otherId)).toBeNull());
  });

  it("says which comment the new commits left out before submitting, and keeps it a draft", async () => {
    const [posts, stays] = [draft(14, "Why this?"), draft(15, "Too long.")];
    keep(id, [posts, stays]);
    const keyOf = ({ hunkId, line }: HunkComment) => `hunk:${hunkId}:new:${line}`;
    renderReview({
      respond: ({ url, body }) => {
        const { allowStale } = z.object({ allowStale: z.boolean().optional() }).parse(body ?? {});
        if (url === `${viewPath}/publication/preview` && allowStale === true) {
          const comment = { key: keyOf(posts), path: "src/moved.ts", line: 40, side: "new" };
          return jsonResponse(200, {
            verdict: "comment",
            summary: "",
            comments: [{ ...comment, body: posts.body }],
          });
        }
        if (url !== `${viewPath}/publication`) return undefined;
        return allowStale === true
          ? jsonResponse(200, {
              url: null,
              publishedAt: "2026-10-21T10:00:00Z",
              postedCommentIds: { summary: "1", [keyOf(posts)]: "2" },
            })
          : failure(409, "stale-analysis", "The PR has new commits");
      },
    });
    await loaded();
    const dialog = await openSubmit();
    await userEvent.click(await within(dialog).findByRole("button", { name: "Submit 2 comments" }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert.textContent).toContain("won't post and stays a draft");
    expect(alert.textContent).toContain(":15");
    // What's listed to post is where it posts now.
    expect(within(dialog).getByText("src/moved.ts:40")).toBeTruthy();

    await userEvent.click(within(dialog).getByRole("button", { name: "Submit anyway" }));
    await announced("1 comment posted");
    expect(JSON.parse(storedOn(id) ?? "")).toEqual([stays]);
  });
});

describe("comments on hunks", () => {
  it("posts a comment now, as a thread of its own, without keeping a draft", async () => {
    const { requests } = renderReview();
    await loaded();
    const [number] = within(mainArea()).getAllByRole("button", { name: /^Comment on line \d+$/ });
    if (number === undefined) throw new Error("no commentable line");
    const line = Number(number.textContent);
    await userEvent.click(number);
    await typeInField(
      await within(mainArea()).findByRole("textbox", { name: `Comment on line ${line}` }),
      "Why this?",
    );
    await userEvent.click(within(mainArea()).getByRole("button", { name: "Comment now" }));
    await vi.waitFor(() =>
      expect(
        within(mainArea()).queryByRole("textbox", { name: `Comment on line ${line}` }),
      ).toBeNull(),
    );
    const posted = requests.find((request) => request.url === `${viewPath}/comments`);
    expect(posted?.body).toMatchObject({ side: "new", line, body: "Why this?" });
    expect(window.localStorage.getItem(`megareviewer:hunk-comments:${id}`)).toBe("[]");
  });

  it("writes a comment from a line number, keeps it, and publishes it", async () => {
    const { requests, unmount } = renderReview();
    await loaded();
    const [number] = within(mainArea()).getAllByRole("button", { name: /^Comment on line \d+$/ });
    if (number === undefined) throw new Error("no commentable line");
    const line = Number(number.textContent);
    await userEvent.click(number);
    await typeInField(
      await within(mainArea()).findByRole("textbox", { name: `Comment on line ${line}` }),
      "Why this?",
    );
    expect(window.localStorage.getItem(`megareviewer:hunk-comments:${id}`)).toContain("Why this?");

    unmount();
    const again = renderReview();
    await loaded();
    // It's back as the comment it will be, until it's edited.
    const saved = mainArea().querySelector<HTMLElement>("[data-slot=line-comment]");
    if (saved === null) throw new Error("no draft");
    expect(within(saved).getByText("Why this?")).toBeTruthy();
    await userEvent.click(within(saved).getByRole("button", { name: "Edit" }));
    const field = await within(mainArea()).findByRole("textbox", {
      name: `Comment on line ${line}`,
    });
    expect(field.textContent).toBe("Why this?");

    const dialog = await openSubmit();
    expect(await within(dialog).findByText("Why this?")).toBeTruthy();
    expect(within(dialog).queryByRole("radio")).toBeNull();
    await userEvent.click(within(dialog).getByRole("button", { name: "Submit 1 comment" }));
    // The view here is fixed, so it never turns published; the request is what matters.
    await waitFor(() =>
      expect(
        again.requests.find((request) => request.url === `${viewPath}/publication`)?.body,
      ).toMatchObject({ hunkComments: [{ side: "new", line, body: "Why this?" }] }),
    );
    expect(requests.some((request) => request.url === `${viewPath}/publication`)).toBe(false);
  });

  const numbers = () =>
    within(mainArea()).getAllByRole("button", { name: /^Comment on line \d+$/ });

  it("draws the box's range again when only its first line changes", async () => {
    renderReview();
    await loaded();
    const [first, second] = numbers();
    if (first === undefined || second === undefined) throw new Error("no commentable lines");
    const user = userEvent.setup();
    await user.click(second);
    await user.keyboard("{Shift>}");
    await user.click(first);
    await user.keyboard("{/Shift}");
    expect(
      within(mainArea()).getByRole("textbox", {
        name: `Comment on lines ${first.textContent}–${second.textContent}`,
      }),
    ).toBeTruthy();
  });

  it("opens the box on the lines a selection of code covers", async () => {
    const { getClientRects } = Range.prototype;
    const { elementFromPoint } = document;
    Range.prototype.getClientRects = () =>
      Object.assign([new DOMRect(0, 0, 10, 10)], { item: () => null });
    document.elementFromPoint = () => numbers()[0]?.closest("[data-line]") ?? null;
    renderReview();
    await loaded();
    const row = numbers()[0]?.closest<HTMLElement>("[data-line]");
    const code = row?.querySelector("[data-slot=line-code]");
    if (row == null || code == null) throw new Error("no line");
    const comment = await waitFor(() => {
      window.getSelection()?.selectAllChildren(code);
      fireEvent(document, new Event("selectionchange"));
      const shown = document.querySelector("[data-slot=selection-comment]");
      if (shown === null) throw new Error("no Comment button");
      return shown;
    });
    await userEvent.click(comment);
    const line = row.dataset.place?.split(":")[1];
    expect(document.activeElement).toBe(
      within(mainArea()).getByRole("textbox", { name: `Comment on line ${line}` }),
    );
    Range.prototype.getClientRects = getClientRects;
    document.elementFromPoint = elementFromPoint;
  });

  it("removes a comment that's emptied", async () => {
    renderReview();
    await loaded();
    const [number] = within(cardOf(h.routeImports)).getAllByRole("button", {
      name: /^Comment on (old )?line \d+$/,
    });
    if (number === undefined) throw new Error("no commentable line");
    await userEvent.click(number);
    const field = await within(mainArea()).findByRole("textbox", {
      name: /^Comment on (old )?line \d+$/,
    });
    expect(document.activeElement).toBe(field);
    await typeInField(field, "x");
    await selectInField(field, "x");
    await pressInField(field, { key: "Backspace" });
    // Esc leaves the box.
    await userEvent.keyboard("{Escape}");
    expect(within(mainArea()).queryByRole("textbox", { name: /^Comment on/ })).toBeNull();
    expect(window.localStorage.getItem(`megareviewer:hunk-comments:${id}`)).toBe("[]");
  });
});

describe("publishing", () => {
  const openDialog = async () => {
    const dialog = await openSubmit();
    await waitFor(() => expect(within(dialog).queryByText("Reading the comments…")).toBeNull());
    return dialog;
  };

  it("shows a finding added to the review as it'll post, the verdict, and nothing else", async () => {
    renderReview();
    await loaded();
    await userEvent.click(addToReview(FINDING));
    const dialog = await openDialog();
    const comments = within(dialog).getAllByRole("listitem");
    expect(comments).toHaveLength(1);
    expect(comments[0]?.textContent).toContain(
      "Any signed-in user can read every customer's receipt",
    );
    expect(comments[0]?.textContent).toContain("src/routes/orders.ts:15");
    expect(
      within(within(dialog).getByRole("group", { name: "Verdict" })).getAllByRole("button").length,
    ).toBe(3);
    expect(within(dialog).queryByText(/Reviewed with megareviewer|on the code/)).toBeNull();
    expect((await within(dialog).findByLabelText("Summary")).getAttribute("aria-placeholder")).toBe(
      "Summary (optional)",
    );
  });

  it("posts the verdict the reviewer picks", async () => {
    const { requests } = renderReview();
    await loaded();
    const dialog = await openDialog();
    await userEvent.click(within(dialog).getByRole("button", { name: "Request changes" }));
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Submit and request changes" }),
    );
    await announced("Changes requested");
    expect(
      requests.find((request) => request.url === `${viewPath}/publication`)?.body,
    ).toMatchObject({ verdict: "request_changes" });
  });

  /** Picks Approve and publishes: with nothing to say, an approval is the review. */
  const approve = async (dialog: HTMLElement) => {
    await userEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Submit and approve" }));
  };

  it("publishes, closes and shows the link to the review", async () => {
    const { requests } = renderReview();
    await loaded();
    await approve(await openDialog());
    const toast = await announced("Approved");
    expect(within(toast).getByRole("link", { name: "Open review" }).getAttribute("href")).toMatch(
      /^https:\/\//,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    // The drafts posted with it are threads on the host now.
    expect(window.localStorage.getItem(`megareviewer:hunk-comments:${id}`)).toBe("[]");
    expect(requests.find((request) => request.url === `${viewPath}/publication`)?.body).toEqual({
      publicationId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      summary: "",
      allowStale: false,
      hunkComments: [],
      verdict: "approve",
    });
    expect(addToReview(RETRIES).hasAttribute("disabled")).toBe(true);
  });

  it("publishes another review after one, under a new ID", async () => {
    const { requests } = renderReview();
    await loaded();
    const first = await openDialog();
    await typeInField(await within(first).findByLabelText("Summary"), "One question first.");
    await userEvent.click(within(first).getByRole("button", { name: "Submit the summary" }));
    await announced("Commented");

    const second = await openDialog();
    expect(within(second).getByText(/^Your earlier review is on the pull request\./)).toBeTruthy();
    await approve(second);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const [one, two] = requests
      .filter((request) => request.url === `${viewPath}/publication`)
      .map((request) =>
        z.object({ publicationId: z.string(), verdict: z.string() }).parse(request.body),
      );
    expect([one?.verdict, two?.verdict]).toEqual(["comment", "approve"]);
    expect(two?.publicationId).not.toBe(one?.publicationId);
  });

  it("can't publish a comment with nothing in it, and says what would", async () => {
    renderReview();
    await loaded();
    const dialog = await openDialog();
    const publish = within(dialog).getByRole("button", { name: "Submit the summary" });
    expect(publish.hasAttribute("disabled")).toBe(true);
    expect(publish.getAttribute("aria-describedby")).not.toBeNull();
    expect(
      within(dialog).getByText(
        "Nothing to post yet: write a summary, or approve or request changes.",
      ),
    ).toBeTruthy();
    await userEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
    expect(
      within(dialog).getByRole("button", { name: "Submit and approve" }).hasAttribute("disabled"),
    ).toBe(false);
    expect(within(dialog).queryByText(/^Nothing to post yet/)).toBeNull();
  });

  it("on the reviewer's own PR, shows the verdict and why it can only comment", async () => {
    const { requests } = renderReview({ view: { ...fixture, isAuthor: true } });
    await loaded();
    const dialog = await openDialog();
    const verdicts = within(within(dialog).getByRole("group", { name: "Verdict" }));
    expect(verdicts.getByRole("button", { name: "Comment" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    for (const name of ["Approve", "Request changes"]) {
      expect(verdicts.getByRole("button", { name }).hasAttribute("disabled")).toBe(true);
    }
    expect(within(dialog).getByText(/^You opened this pull request/)).toBeTruthy();
    await typeInField(await within(dialog).findByLabelText("Summary"), "Notes for reviewers.");
    await userEvent.click(within(dialog).getByRole("button", { name: "Submit the summary" }));
    await waitFor(() =>
      expect(
        requests.find((request) => request.url === `${viewPath}/publication`)?.body,
      ).toMatchObject({ verdict: "comment", summary: "Notes for reviewers." }),
    );
  });

  it("asks before publishing on a PR that changed since the analysis", async () => {
    const { requests } = renderReview({
      respond: (request) =>
        request.url === `${viewPath}/publication` &&
        typeof request.body === "object" &&
        request.body !== null &&
        "allowStale" in request.body &&
        request.body.allowStale === false
          ? failure(409, "stale-analysis", "The PR has new commits")
          : undefined,
    });
    await loaded();
    const dialog = await openDialog();
    await approve(dialog);
    expect(
      await within(dialog).findByText("This PR changed since the analysis. Submit anyway?"),
    ).toBeTruthy();
    await userEvent.click(within(dialog).getByRole("button", { name: "Submit anyway" }));
    await announced("Approved");
    const publishes = requests.filter((request) => request.url === `${viewPath}/publication`);
    const publicationId = expect.stringMatching(/^[0-9a-f-]{36}$/);
    const review = { publicationId, summary: "", hunkComments: [], verdict: "approve" };
    expect(publishes.map((request) => request.body)).toEqual([
      { ...review, allowStale: false },
      { ...review, allowStale: true },
    ]);
    // Both are the one review: the same ID, so the server posts it once.
    const [first, second] = publishes.map((request) =>
      z.object({ publicationId: z.string() }).parse(request.body),
    );
    expect(second?.publicationId).toBe(first?.publicationId);
  });

  it("shows why publishing failed and retries", async () => {
    let attempts = 0;
    renderReview({
      respond: (request) => {
        if (request.url !== `${viewPath}/publication`) return undefined;
        attempts += 1;
        return attempts === 1 ? failure(502, "host-error", "GitHub returned 502") : undefined;
      },
    });
    await loaded();
    const dialog = await openDialog();
    await approve(dialog);
    const alert = await within(dialog).findByRole("alert");
    expect(alert.textContent).toContain("The git host returned an error: GitHub returned 502.");
    await userEvent.click(within(dialog).getByRole("button", { name: "Retry" }));
    await announced("Approved");
  });

  it("closes with Cancel without publishing", async () => {
    const { requests } = renderReview();
    await loaded();
    const dialog = await openDialog();
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(requests.some((request) => request.url === `${viewPath}/publication`)).toBe(false);
  });
});

describe("the bar's verdicts", () => {
  const approveButton = () => within(reviewBar()).getByRole("button", { name: "Approve" });
  const submitButton = () => within(reviewBar()).getByRole("button", { name: /^Submit review…/ });
  const menuButton = () => within(reviewBar()).getByRole("button", { name: "Other verdicts" });

  it("keeps Approve in outline until every finding is gone to", async () => {
    renderReview();
    await loaded();
    expect(approveButton().className).not.toContain("bg-review-approved");
    const bar = within(reviewBar());
    await userEvent.click(bar.getByRole("button", { name: "Start" }));
    for (const _ of pointsOf(analysis).slice(1)) {
      expect(approveButton().className).not.toContain("bg-review-approved");
      await userEvent.click(bar.getByRole("button", { name: "Next finding" }));
    }
    expect(approveButton().className).toContain("bg-review-approved");
  });

  it("fills Approve once Claude's run is done, every finding is gone to and nothing waits, and approves at once", async () => {
    seeEveryFinding();
    const { requests } = renderReview();
    await loaded();
    expect(approveButton().className).toContain("bg-review-approved");
    expect(within(reviewBar()).queryByRole("button", { name: /^Submit review…/ })).toBeNull();
    // The other verdicts are in the menu beside it, each opening the dialog.
    expect(comesBefore(approveButton(), menuButton())).toBe(true);
    await userEvent.click(menuButton());
    expect((await screen.findAllByRole("menuitem")).map((item) => item.textContent)).toEqual([
      "Request changes…",
      "Comment…",
    ]);
    await userEvent.keyboard("{Escape}");

    await userEvent.click(approveButton());
    expect(screen.queryByRole("dialog")).toBeNull();
    await announced("Approved");
    expect(requests.find((request) => request.url === `${viewPath}/publication`)?.body).toEqual({
      publicationId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      summary: "",
      allowStale: true,
      hunkComments: [],
      verdict: "approve",
    });
  });

  it("approves a PR with new commits at once, from an outline button", async () => {
    const { requests } = renderReview({ view: { ...fixture, stale: true } });
    await loaded();
    expect(approveButton().getAttribute("aria-disabled")).not.toBe("true");
    expect(approveButton().className).not.toContain("bg-review-approved");

    await userEvent.click(approveButton());
    expect(
      await within(reviewBar()).findByRole("button", { name: "Revoke approval" }),
    ).toBeTruthy();
    expect(
      requests.find((request) => request.url === `${viewPath}/publication`)?.body,
    ).toMatchObject({ allowStale: true, hunkComments: [], verdict: "approve" });
  });

  it("makes Submit review the main action while comments wait, and approving takes them along", async () => {
    const { requests } = renderReview();
    await loaded();
    await userEvent.click(addToReview(FINDING));
    expect(submitButton().className).toContain("bg-primary");
    expect(submitButton().textContent).toContain("1 to post");
    // Approving at once would leave the comment behind, so it isn't offered.
    expect(within(reviewBar()).queryByRole("button", { name: "Approve" })).toBeNull();

    const dialog = await openSubmit("Approve with 1 comment…");
    expect(
      within(dialog).getByRole("button", { name: "Approve" }).getAttribute("aria-pressed"),
    ).toBe("true");
    await waitFor(() => expect(within(dialog).queryByText("Reading the comments…")).toBeNull());
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Submit 1 comment and approve" }),
    );
    await announced("Approved · 1 comment posted");
    const body = z
      .object({ verdict: z.string(), hunkComments: z.array(z.unknown()) })
      .parse(requests.find((request) => request.url === `${viewPath}/publication`)?.body);
    expect(body.verdict).toBe("approve");
    expect(body.hunkComments).toHaveLength(1);
  });

  it("turns Approve into Revoke approval while the reviewer's approval stands, and back", async () => {
    // Approved on the host's own page, on an analysis since outdated: it can still be taken back.
    let approved = true;
    const { requests } = renderReview({
      view: { ...fixture, stale: true },
      respond: (request) => {
        if (request.method === "DELETE" && request.url === `${viewPath}/approval`) {
          approved = false;
          return jsonResponse(200, {});
        }
        if (request.url !== statusPath || !approved) return undefined;
        return jsonResponse(200, {
          ...fixturePullRequestStatus,
          reviewers: [
            ...fixturePullRequestStatus.reviewers,
            { id: "lee-park", name: "Lee Park", team: false, verdict: "approved" },
          ],
        });
      },
    });
    await loaded();
    const revoke = await within(reviewBar()).findByRole("button", { name: "Revoke approval" });
    expect(revoke.getAttribute("aria-disabled")).toBeNull();
    expect(revoke.className).not.toContain("bg-review-approved");
    // An approval is the whole review: nothing to submit.
    expect(within(reviewBar()).queryByRole("group", { name: "Submit review" })).toBeNull();

    await userEvent.click(revoke);
    const approve = await within(reviewBar()).findByRole("button", { name: "Approve" });
    expect(approve.getAttribute("aria-disabled")).not.toBe("true");
    expect(menuButton()).toBeTruthy();
    expect(
      requests.filter(
        (request) => request.method === "DELETE" && request.url === `${viewPath}/approval`,
      ),
    ).toHaveLength(1);
  });

  it("brings Submit review back beside Revoke approval once a comment waits", async () => {
    renderReview({
      respond: (request) =>
        request.url === statusPath
          ? jsonResponse(200, {
              ...fixturePullRequestStatus,
              reviewers: [{ id: "lee-park", name: "Lee Park", team: false, verdict: "approved" }],
            })
          : undefined,
    });
    await loaded();
    const revoke = await within(reviewBar()).findByRole("button", { name: "Revoke approval" });
    await userEvent.click(addToReview(FINDING));
    expect(submitButton().className).toContain("bg-primary");
    expect(comesBefore(revoke, submitButton())).toBe(true);
    await userEvent.click(menuButton());
    expect((await screen.findAllByRole("menuitem")).map((item) => item.textContent)).toEqual([
      "Request changes…",
    ]);
  });

  it("doesn't fill Approve after the reviewer requested changes", async () => {
    seeEveryFinding();
    renderReview({
      respond: (request) =>
        request.url === statusPath
          ? jsonResponse(200, {
              ...fixturePullRequestStatus,
              reviewers: [
                { id: "lee-park", name: "Lee Park", team: false, verdict: "changes-requested" },
              ],
            })
          : undefined,
    });
    await loaded();
    // The header's reviewers say it once the status is read.
    expect(
      await screen.findByRole("button", { name: /requested changes, show reviewers$/ }),
    ).toBeTruthy();
    expect(approveButton().className).not.toContain("bg-review-approved");
  });

  it("says why an approval couldn't be revoked", async () => {
    renderReview({
      respond: (request) => {
        if (request.method === "DELETE") {
          return failure(502, "host-error", "Must have admin rights.");
        }
        if (request.url !== statusPath) return undefined;
        return jsonResponse(200, {
          ...fixturePullRequestStatus,
          reviewers: [{ id: "lee-park", name: "Lee Park", team: false, verdict: "approved" }],
        });
      },
    });
    await loaded();
    await userEvent.click(
      await within(reviewBar()).findByRole("button", { name: "Revoke approval" }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Couldn't revoke the approval. The git host returned an error: Must have admin rights.",
    );
  });

  it("disables Approve on the reviewer's own PR and says why", async () => {
    const { requests } = renderReview({ view: { ...fixture, isAuthor: true } });
    await loaded();
    expect(approveButton().getAttribute("aria-disabled")).toBe("true");
    expect(description(approveButton())).toBe(
      "You opened this pull request, and its author can't approve it.",
    );
    await userEvent.click(approveButton());
    expect(requests.some((request) => request.url === `${viewPath}/publication`)).toBe(false);
  });

  it("fills nothing before Claude runs, and says what a run would cover", async () => {
    renderReview({
      view: {
        ...codeOnly,
        analysis: {
          ...codeOnly.analysis,
          stages: { ...codeOnly.analysis.stages, findings: "skipped" },
          usage: [],
        },
      },
    });
    await loaded();
    expect(approveButton().className).not.toContain("bg-review-approved");
    expect(menuButton().className).toContain("border-border");
    expect(reviewBar().textContent).toContain("No AI review yetFind bugs across 7 files");
    expect(
      within(reviewBar()).getByRole("button", { name: "Request AI review" }).className,
    ).toContain("bg-ai-soft");
  });

  it.each([
    ["data-flow", true, { tour: true }],
    ["data-flow", false, {}],
    ["directories", true, {}],
  ])(
    "with the Tour switch off and the overview as %s, shown %s, asks a run for %o",
    async (form, shown, asked) => {
      window.localStorage.setItem("megareviewer:overview-form", JSON.stringify(form));
      window.localStorage.setItem("megareviewer:overview", JSON.stringify(shown));
      const { requests } = renderReview({
        view: codeOnly,
        respond: (request) =>
          request.url === `${viewPath}/model` ? jsonResponse(200, { analysisId: id }) : undefined,
      });
      await loaded();
      await userEvent.click(screen.getByRole("button", { name: "Feature flags" }));
      const tour = await screen.findByRole("menuitemcheckbox", { name: "Tour (preview)" });
      expect(tour.getAttribute("aria-checked")).toBe("true");
      await userEvent.click(tour);
      expect(window.localStorage.getItem("megareviewer:tour")).toBe("false");
      await userEvent.keyboard("{Escape}");

      const button = within(reviewBar()).getByRole("button", { name: "Request AI review" });
      await waitFor(() => expect(description(button)).toContain("Sonnet 5.5"));
      await userEvent.click(button);
      expect(requests.find((request) => request.url === `${viewPath}/model`)?.body).toEqual({
        optionId: "claude-code/claude-sonnet-5-5",
        ...asked,
        findingsEffort: "high",
      });
    },
  );

  it("asks a run for the findings effort chosen in the Feature flags menu, and keeps the choice", async () => {
    window.localStorage.setItem("megareviewer:overview", "true");
    const { requests } = renderReview({
      view: codeOnly,
      respond: (request) =>
        request.url === `${viewPath}/model` ? jsonResponse(200, { analysisId: id }) : undefined,
    });
    await loaded();
    await userEvent.click(screen.getByRole("button", { name: "Feature flags" }));
    const menu = within(await screen.findByRole("menu"));
    // The page's two choices, each a group of its own.
    const efforts = within(menu.getByRole("group", { name: "Findings effort (preview)" }));
    expect(menu.getByRole("group", { name: "Overview (preview)" })).toBeTruthy();
    expect(
      efforts.getAllByRole("menuitemradio").map((item) => [item.textContent, item.ariaChecked]),
    ).toEqual([
      ["High", "true"],
      ["Medium", "false"],
      ["Low", "false"],
    ]);
    await userEvent.click(efforts.getByRole("menuitemradio", { name: "Medium" }));
    expect(window.localStorage.getItem("megareviewer:findings-effort")).toBe('"medium"');
    expect(efforts.getByRole("menuitemradio", { name: "Medium" }).ariaChecked).toBe("true");
    await userEvent.keyboard("{Escape}");

    const button = within(reviewBar()).getByRole("button", { name: "Request AI review" });
    await waitFor(() => expect(description(button)).toContain("Sonnet 5.5"));
    await userEvent.click(button);
    expect(requests.find((request) => request.url === `${viewPath}/model`)?.body).toEqual({
      optionId: "claude-code/claude-sonnet-5-5",
      tour: true,
      findingsEffort: "medium",
    });
  });

  it("starts from high when the effort kept isn't one of the three", async () => {
    window.localStorage.setItem("megareviewer:findings-effort", '"max"');
    renderReview({ view: codeOnly });
    await loaded();
    await userEvent.click(screen.getByRole("button", { name: "Feature flags" }));
    const efforts = within(await screen.findByRole("group", { name: "Findings effort (preview)" }));
    expect(efforts.getByRole("menuitemradio", { name: "High" }).ariaChecked).toBe("true");
  });

  it("re-runs Claude after asking: takes the run off and runs the chosen model again, at the effort kept", async () => {
    window.localStorage.setItem("megareviewer:findings-effort", '"low"');
    let running = false;
    const { requests } = renderReview({
      respond: (request) => {
        if (request.url !== viewPath && request.url !== `${viewPath}/model`) return undefined;
        if (request.method === "POST") {
          running = true;
          return jsonResponse(200, { analysisId: id });
        }
        return request.method === "GET" && running
          ? jsonResponse(200, { ...fixture, analysis: analysisInProgress(analysis, 2) })
          : undefined;
      },
    });
    await loaded();
    await userEvent.click(screen.getByRole("button", { name: "Re-run" }));
    const dialog = await screen.findByRole("dialog", { name: "Re-run AI review" });
    expect(dialog.textContent).toContain("Sonnet 5.5 through Claude Code, on your Pro plan");
    await userEvent.click(within(dialog).getByRole("button", { name: "Re-run" }));

    expect(await within(reviewBar()).findByRole("button", { name: "Reviewing…" })).toBeTruthy();
    const model = requests.filter((request) => request.url === `${viewPath}/model`);
    expect(model.map((request) => request.method)).toEqual(["DELETE", "POST"]);
    expect(model[1]?.body).toEqual({
      optionId: "claude-code/claude-sonnet-5-5",
      tour: true,
      findingsEffort: "low",
    });
    expect(screen.queryByRole("status", { name: "Loading the analysis" })).toBeNull();
  });
});

describe("outside the pull request", () => {
  const withCheckout = (checkout: AnalysisView["analysis"]["checkout"]): AnalysisView => ({
    ...fixture,
    analysis: { ...analysis, checkout, unchangedCallers: [] },
  });

  it("counts a changed definition's uses on its card, and lists each with the lines around it", async () => {
    renderReview();
    await loaded();
    const card = cardOf(h.receiptFormatting);
    const toggle = within(card).getByRole("button", { name: "Used unchanged in 1 place" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await userEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const uses = [...card.querySelectorAll("[data-slot=unchanged-use]")];
    expect(
      uses.map((use) => use.querySelector("[data-slot=unchanged-place]")?.textContent),
    ).toEqual(["src/jobs/email-receipts.ts:14"]);
    const used = uses[0]?.querySelector("[data-slot=unchanged-line][data-used]");
    expect(used?.textContent).toBe("14    const text = await renderReceipt(order);");
    expect(uses[0]?.querySelectorAll("[data-slot=unchanged-line]")).toHaveLength(5);
    // Only the card of the part that changes the definition says so.
    expect(within(cardOf(h.receiptRoute)).queryByText(/Used unchanged/)).toBeNull();
  });

  it("counts them on the directory they use in the overview, and draws no box for them", async () => {
    renderReview();
    await loaded();
    await openOverview();
    const box = nodeOf("group:src/services");
    expect(box.getAttribute("aria-label")).toContain("used in 1 place outside the PR");
    expect(box.textContent).toContain("used in 1 place outside the PR");
    expect(overviewBox().textContent).not.toContain("email-receipts");
  });

  /** The page's status, with the folder searched for clones and the one copies are kept in. */
  const searching =
    (
      cloneSearchFolder: string | null,
      downloadFolder: string | null = "/home/lee/.megareviewer/repos",
    ) =>
    (request: RecordedRequest) =>
      request.url === "/api/status"
        ? jsonResponse(200, { ...fixtureStatus, cloneSearchFolder, downloadFolder })
        : undefined;

  /** The byline's item, which says how much of the repository was read. */
  const repositoryStatus = () => {
    const item = document.querySelector("[data-slot=pr-byline] [data-slot=repository-status]");
    if (!(item instanceof HTMLElement)) throw new Error("The byline has no repository status");
    return item;
  };

  /** What the item's popover says, once it's open. */
  const openRepository = async () => {
    await userEvent.click(repositoryStatus());
    return () => document.querySelector("[data-slot=checkout-note]")?.textContent;
  };

  it("says PR only when no clone was found, and where it looked", async () => {
    renderReview({ view: withCheckout("none"), respond: searching("/home/lee") });
    await loaded();
    expect(repositoryStatus().textContent).toBe("PR only");
    expect(repositoryStatus().dataset.reach).toBe("pull-request");
    const note = await openRepository();
    expect(screen.getByText("Only the pull request was read")).not.toBeNull();
    await waitFor(() =>
      expect(note()).toBe(
        "Code outside the pull request that calls what it changes isn't shown: megareviewer found no clone of acme/shop on this machine. It looked in your home folder. Start it in a clone, or pass --checkout <dir>, then open the pull request again.",
      ),
    );
    expect(document.querySelector("[data-slot=unchanged-uses]")).toBeNull();
  });

  it("says that the home folder isn't searched", async () => {
    renderReview({ view: withCheckout("none"), respond: searching(null) });
    await loaded();
    const note = await openRepository();
    await waitFor(() =>
      expect(note()).toContain(
        "megareviewer found no clone of acme/shop on this machine. It didn't look in your home folder, because it was started with --no-search. Start it in a clone",
      ),
    );
  });

  it("says that the repository isn't downloaded when that's off", async () => {
    renderReview({ view: withCheckout("none"), respond: searching("/home/lee", null) });
    await loaded();
    const note = await openRepository();
    await waitFor(() =>
      expect(note()).toContain(
        "It looked in your home folder. It didn't download it, because it was started with --no-download. Start it in a clone",
      ),
    );
  });

  it.each([
    ["/home/lee", "/home/lee/code/shop", "~/code/shop"],
    ["/home/lee", "/srv/shop", "/srv/shop"],
    [null, "/home/lee/code/shop", "/home/lee/code/shop"],
    ["/home/lee", null, "it"],
  ])(
    "says where to fetch the head commit (searching %s, clone in %s)",
    async (searched, dir, shown) => {
      const view = withCheckout("missing-commit");
      renderReview({
        view: { ...view, analysis: { ...view.analysis, checkoutDir: dir } },
        respond: searching(searched),
      });
      await loaded();
      expect(repositoryStatus().textContent).toBe("PR only");
      const note = await openRepository();
      await waitFor(() =>
        expect(note()).toBe(
          `Code outside the pull request that calls what it changes isn't shown: the clone on this machine doesn't have the head commit 9e8d7c6. Run git fetch in ${shown}, or git fetch origin pull/128/head for a pull request from a fork, then open the pull request again.`,
        ),
      );
    },
  );

  it("says that the repository is being downloaded", async () => {
    renderReview({ view: withCheckout("downloading"), respond: searching("/home/lee") });
    await loaded();
    expect(repositoryStatus().textContent).toBe("Downloading repository…");
    expect(repositoryStatus().dataset.reach).toBe("downloading");
    const note = await openRepository();
    expect(note()).toBe(
      "Downloading acme/shop to find the code that calls what this pull request changes. It shows on the changes when the download ends.",
    );
  });

  it.each([
    [null, "Open the pull request again to try again."],
    [
      "/home/lee/code/shop",
      "Open the pull request again to try again, or run git fetch in ~/code/shop first.",
    ],
  ])("says why the download failed (clone in %s)", async (dir, fix) => {
    const view = withCheckout("download-failed");
    const checkoutError =
      "GitHub didn't let megareviewer download acme/shop. Check that the GitHub token can read this repository's contents.";
    renderReview({
      view: { ...view, analysis: { ...view.analysis, checkoutDir: dir, checkoutError } },
      respond: searching("/home/lee"),
    });
    await loaded();
    expect(repositoryStatus().textContent).toBe("PR only");
    const note = await openRepository();
    await waitFor(() =>
      expect(note()).toBe(
        `Code outside the pull request that calls what it changes isn't shown: the repository couldn't be downloaded. ${checkoutError} ${fix}`,
      ),
    );
  });

  it("shows the callers when a download ends, without the landing", async () => {
    const { setView, emit } = renderReview({ view: withCheckout("downloading") });
    await loaded();
    expect(document.querySelector("[data-slot=unchanged-uses]")).toBeNull();

    setView(fixture);
    emit(id, { type: "done" });

    const card = cardOf(h.receiptFormatting);
    expect(
      await within(card).findByRole("button", { name: "Used unchanged in 1 place" }),
    ).not.toBeNull();
    expect(document.querySelector("[data-landing]")?.getAttribute("data-landing")).toBe("done");
    expect(repositoryStatus().textContent).toBe("Whole repository");
  });

  it("says the whole repository was read, from which clone and what it found", async () => {
    renderReview({ respond: searching("/home/lee") });
    await loaded();
    expect(repositoryStatus().textContent).toBe("Whole repository");
    expect(repositoryStatus().dataset.reach).toBe("repository");
    const note = await openRepository();
    expect(screen.getByText("The whole repository was read")).not.toBeNull();
    await waitFor(() =>
      expect(note()).toBe("1 use outside the PR. Read at 9e8d7c6 from your clone."),
    );
    expect(screen.getByText("your clone").getAttribute("title")).toBe("~/code/shop");
  });

  it("says the repository was read from megareviewer's own copy, and that nothing uses the change", async () => {
    const view = withCheckout("read");
    const checkoutDir = "/home/lee/.megareviewer/repos/github/acme/shop.git";
    renderReview({
      view: { ...view, analysis: { ...view.analysis, checkoutDir } },
      respond: searching("/home/lee"),
    });
    await loaded();
    const note = await openRepository();
    await waitFor(() =>
      expect(note()).toBe("No uses outside the PR. Read at 9e8d7c6 from megareviewer's copy."),
    );
    expect(screen.getByText("megareviewer's copy").getAttribute("title")).toBe(
      "~/.megareviewer/repos/github/acme/shop.git",
    );
  });

  it("says nothing of the repository while the code's stages run", async () => {
    const view = withCheckout("none");
    renderReview({ view: { ...view, analysis: { ...view.analysis, status: "running" } } });
    await screen.findByRole("heading", { level: 1 });
    expect(document.querySelector("[data-slot=repository-status]")).toBeNull();
  });

  it("says nothing about the checkout in the details", async () => {
    renderReview({ view: withCheckout("none") });
    await loaded();
    expect((await openDetails()).querySelector("[data-slot=checkout-note]")).toBeNull();
  });
});

describe("review threads", () => {
  it("puts threads under their lines, the others under Earlier comments, and counts open ones", async () => {
    renderReview();
    await loaded();
    const onLine = await within(mainArea()).findByRole("article", { name: "Thread on line 29" });
    expect(onLine.closest("[data-slot=line-threads]")).not.toBeNull();
    const earlier = within(mainArea()).getByRole("region", {
      name: "Earlier comments on src/routes/orders.ts",
    });
    expect(earlier.textContent).toContain("Was on line 58; the code has changed since");
    expect(within(earlier).getByRole("article").dataset.state).toBe("outdated");
    const elsewhere = within(mainArea()).getByRole("region", { name: "Comments on other files" });
    expect(elsewhere.textContent).toContain("src/lib/money.ts");
    const card = mainArea().querySelector(
      '[data-slot=file-card][data-path="src/services/receipts.ts"]',
    );
    expect(card?.querySelector("[data-slot=count-threads]")?.textContent).toContain(
      "2 open threads",
    );
  });

  it("warns when the threads can't be read, and keeps the code", async () => {
    renderReview({
      respond: (request) =>
        request.url.endsWith("/threads")
          ? failure(502, "host-error", "GitHub answered 502")
          : undefined,
    });
    await loaded();
    const warning = await screen.findByText(/Couldn't read the comments on the pull request/);
    expect(warning.textContent).toContain("GitHub answered 502");
    expect(fileCards().length).toBeGreaterThan(0);
  });

  it("shows a suggestion with nothing to apply it", async () => {
    renderReview();
    await loaded();
    const thread = await within(mainArea()).findByRole("article", { name: "Thread on line 29" });
    expect(thread.querySelector("[data-slot=suggestion-diff]")).not.toBeNull();
    expect(screen.queryByRole("button", { name: /batch|Apply/ })).toBeNull();
  });

  describe("stepping through them from the bar", () => {
    const position = () => within(reviewBar()).getByRole("button", { name: /, show all$/ });
    const step = (name: "Next thread" | "Previous thread") =>
      userEvent.click(within(reviewBar()).getByRole("button", { name }));
    // The threads' pager has no Start: the first step is the list's first row.
    const first = async () => {
      await userEvent.click(position());
      const list = await screen.findByRole("dialog", { name: /unresolved threads?$/ });
      const [row] = within(list).getAllByRole("button");
      if (row === undefined) throw new Error("no thread in the list");
      await userEvent.click(row);
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    };
    const barStatus = () => within(reviewBar()).getByRole("status").textContent;

    it("goes round the unresolved threads in the page's order before Claude runs", async () => {
      renderReview({ view: codeOnly });
      await loaded();
      // Before the first step, the count: three of the four are unresolved.
      await waitFor(() => expect(position().textContent).toBe("3 unresolvedin 2 files"));
      await first();
      // orders.ts comes before receipts.ts, so its earlier comment is first.
      expect(scrolledTo().at(-1)).toBe("thread-PRRT_earlier");
      expect(focusedLabel()).toBe("Thread on line 60");
      expect(position().getAttribute("aria-label")).toBe("Thread 1 of 3, show all");
      expect(barStatus()).toBe(
        "Thread 1 of 3, src/routes/orders.ts line 58, outdated: Lee Park: Return a 404 here too.",
      );
      expect(document.getElementById("thread-PRRT_earlier")?.dataset.current).toBe("true");
      await step("Next thread");
      // Line 29 before line 32, though the host lists 32 first.
      expect(scrolledTo().at(-1)).toBe("thread-PRRT_attempts");
      expect(document.getElementById("thread-PRRT_earlier")?.dataset.current).toBeUndefined();
      await step("Next thread");
      expect(scrolledTo().at(-1)).toBe("thread-PRRT_tax");
      await step("Next thread");
      expect(position().textContent).toBe("1 of 3");
      await step("Previous thread");
      expect(position().textContent).toBe("3 of 3");
      // The title goes back to the thread.
      await userEvent.click(
        within(reviewBar()).getByRole("button", { name: /^Go to thread: Lee Park: This retries/ }),
      );
      expect(scrolledTo().at(-1)).toBe("thread-PRRT_tax");
    });

    it("lists only the unresolved threads, and goes to one", async () => {
      renderReview({ view: codeOnly });
      await loaded();
      await waitFor(() => expect(position().textContent).toBe("3 unresolvedin 2 files"));
      await userEvent.click(position());
      const list = await screen.findByRole("dialog", { name: "3 unresolved threads" });
      expect(within(list).queryByRole("button", { name: /Rounds half-cents up\?/ })).toBeNull();
      await userEvent.click(within(list).getByRole("button", { name: /Name says what it counts/ }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(scrolledTo().at(-1)).toBe("thread-PRRT_attempts");
      expect(position().textContent).toBe("2 of 3");
    });

    it("takes a thread resolved here out of the steps, and steps on from it", async () => {
      renderReview({ view: codeOnly });
      await loaded();
      await waitFor(() => expect(position().textContent).toBe("3 unresolvedin 2 files"));
      await first();
      await step("Next thread");
      expect(position().textContent).toBe("2 of 3");
      const attempts = document.getElementById("thread-PRRT_attempts") as HTMLElement;
      await userEvent.click(within(attempts).getByRole("button", { name: "Resolve" }));
      // Read again after the write: no longer a step, so the position is the count.
      await waitFor(() => expect(position().textContent).toBe("2 unresolved"));
      await step("Next thread");
      expect(scrolledTo().at(-1)).toBe("thread-PRRT_tax");
      expect(position().textContent).toBe("2 of 2");
    });

    it("shows no stepper when every thread is resolved", async () => {
      const { requests } = renderReview({
        view: codeOnly,
        respond: (request) =>
          request.url.endsWith("/threads")
            ? jsonResponse(200, {
                threads: fixtureThreads.threads.map((one) => ({ ...one, resolved: true })),
              })
            : undefined,
      });
      await loaded();
      await waitFor(() =>
        expect(requests.some((request) => request.url.endsWith("/threads"))).toBe(true),
      );
      await waitFor(() => expect(document.getElementById("thread-PRRT_tax")).not.toBeNull());
      expect(reviewBar().querySelector("[data-slot=thread-stepper]")).toBeNull();
    });

    it("after Claude's findings, has the pager walk the threads with their chip", async () => {
      renderReview();
      await loaded();
      const chip = await within(reviewBar()).findByRole("button", { name: "3 unresolved threads" });
      expect(position().textContent).toContain("3 findings");
      await userEvent.click(chip);
      expect(chip.getAttribute("aria-pressed")).toBe("true");
      // Pressing it goes to the first thread.
      expect(scrolledTo().at(-1)).toBe("thread-PRRT_earlier");
      expect(position().getAttribute("aria-label")).toBe("Thread 1 of 3, show all");
      await step("Next thread");
      expect(scrolledTo().at(-1)).toBe("thread-PRRT_attempts");

      // Letting go takes the pager back to the findings; the thread's place is kept.
      await userEvent.click(chip);
      expect(position().textContent).toContain("3 findings");
      expect(document.getElementById("thread-PRRT_attempts")?.dataset.current).toBeUndefined();
      await userEvent.click(chip);
      expect(position().textContent).toBe("2 of 3");
    });

    it("goes to the map from the overview, which doesn't show threads", async () => {
      renderReview({ view: codeOnly });
      await loaded();
      await waitFor(() => expect(position().textContent).toBe("3 unresolvedin 2 files"));
      await userEvent.click(layoutSwitch().getByRole("button", { name: "Overview" }));
      expect(overviewBox()).toBeTruthy();
      await first();
      await waitFor(() => expect(scrolledTo().at(-1)).toBe("thread-PRRT_earlier"));
      expect(screen.queryByRole("region", { name: "Overview of the changed files" })).toBeNull();
    });

    it("shows no stepper on a pull request without threads", async () => {
      const { requests } = renderReview({
        view: codeOnly,
        respond: (request) =>
          request.url.endsWith("/threads") ? jsonResponse(200, { threads: [] }) : undefined,
      });
      await loaded();
      await waitFor(() =>
        expect(requests.some((request) => request.url.endsWith("/threads"))).toBe(true),
      );
      expect(reviewBar().querySelector("[data-slot=thread-stepper]")).toBeNull();
    });
  });
});

describe("asking Claude about a point", () => {
  const f1 = PointId.parse("f1");
  const asked = (changes: Partial<Clarification> = {}): Clarification => ({
    id: clarificationId(id, f1, 1),
    pointId: f1,
    order: 1,
    question: "Isn't the route scoped already?",
    answer: null,
    state: "answering",
    error: null,
    askedAt: "2026-12-03T10:00:00Z",
    endedAt: null,
    call: null,
    usage: null,
    ...changes,
  });

  it("asks in the point's card, and shows the answer once it's in the view", async () => {
    const user = userEvent.setup();
    const { requests } = renderReview();
    await loaded();
    const card = pointCard(FINDING);
    await user.click(within(card).getByRole("button", { name: /^Ask Claude: Any signed-in/ }));
    await user.type(within(card).getByRole("textbox"), "Isn't the route scoped already?{Enter}");
    await waitFor(() =>
      expect(pointCard(FINDING).textContent).toContain("The mock answers every question"),
    );
    expect(
      requests.find((request) => request.url.endsWith("/points/f1/clarifications"))?.body,
    ).toEqual({ question: "Isn't the route scoped already?" });
  });

  it("starts a reloaded page's answered conversation closed, with its count on Ask Claude", async () => {
    const user = userEvent.setup();
    renderReview({
      view: {
        ...fixture,
        clarifications: [
          asked({ state: "answered", answer: "Yes.", endedAt: "2026-12-03T10:00:04Z" }),
        ],
      },
    });
    await loaded();
    const ask = within(pointCard(FINDING)).getByRole("button", {
      name: /^Ask Claude: .*, 1 asked$/,
    });
    expect(ask.getAttribute("aria-expanded")).toBe("false");
    expect(within(pointCard(FINDING)).queryByText("Yes.")).toBeNull();
    await user.click(ask);
    expect(within(pointCard(FINDING)).getByText("Yes.")).toBeTruthy();
  });

  it("follows an answer being written, as a reloaded page finds it, until it ends", async () => {
    const { setView, emitClarification, followers } = renderReview({
      view: { ...fixture, clarifications: [asked()] },
    });
    await loaded();
    const question = clarificationId(id, f1, 1);
    await waitFor(() => expect(followers(question)).toBe(1));
    act(() => emitClarification(question, { type: "text", text: "Yes: line 15 reads" }));
    expect(pointCard(FINDING).textContent).toContain("Yes: line 15 reads");
    const send = within(pointCard(FINDING)).getByRole<HTMLButtonElement>("button", {
      name: "Send",
    });
    expect(send.disabled).toBe(true);
    const answered = asked({
      state: "answered",
      answer: "Yes: line 15 reads `req.user.id`.",
      endedAt: "2026-12-03T10:00:04Z",
    });
    act(() => emitClarification(question, { type: "ended", clarification: answered }));
    setView({ ...fixture, clarifications: [answered] });
    await waitFor(() =>
      expect(pointCard(FINDING).textContent).toContain("Yes: line 15 reads req.user.id."),
    );
    await waitFor(() => expect(followers(question)).toBe(0));
    // Open because it was answering when the page came, and it stays open once it's answered.
    expect(
      within(pointCard(FINDING)).getByRole("button", { name: /^Ask Claude: / }).ariaExpanded,
    ).toBe("true");
  });
});

describe("since your review", () => {
  const deltaPath = `/api/analyses/${id}/delta`;
  const lastReview = {
    headSha: "e".repeat(40),
    at: "2026-10-20T10:00:00.000Z",
    source: "megareviewer",
  } as const;
  /** Every hunk seen but the formatting one, changed since, and the receipt route, new. */
  const delta = {
    lastReview,
    hunks: analysis.files.flatMap((file) =>
      file.hunks.map((hunk) => ({
        hunkId: hunk.id,
        class:
          hunk.id === h.receiptFormatting
            ? ("changed" as const)
            : hunk.id === h.receiptRoute
              ? ("new" as const)
              : ("seen" as const),
        interdiff: null,
      })),
    ),
    gone: [],
  };
  const withDelta = (answer: unknown) => (request: RecordedRequest) =>
    request.url === deltaPath ? jsonResponse(200, { delta: answer }) : undefined;
  const sinceButton = () => screen.findByRole("button", { name: "Since your review, 2 changes" });

  it("shows only the changed and new hunks, in the address, and all of them again", async () => {
    const user = userEvent.setup();
    renderReview({ respond: withDelta(delta) });
    await loaded();
    const all = fileCards();
    await user.click(await sinceButton());
    await waitFor(() => expect(window.location.search).toBe("?view=since"));
    expect(fileCards()).toEqual(["src/routes/orders.ts", "src/services/receipts.ts"]);
    expect(document.getElementById(`hunk-${h.formatMoneyRemoved}`)).toBeNull();
    // Seen, and shown for the reviewer's thread on it.
    expect(within(placeOf(p.retry)).getByText("Seen")).toBeTruthy();
    placeOf(h.receiptFormatting);
    const changesShown = screen.getByRole("group", { name: "Changes shown" });
    await user.click(within(changesShown).getByRole("button", { name: "All" }));
    await waitFor(() => expect(window.location.search).toBe("?view=code"));
    expect(fileCards()).toEqual(all);
  });

  it("opens on the view the address names", async () => {
    window.history.replaceState(null, "", "/?view=since");
    renderReview({ respond: withDelta(delta) });
    await loaded();
    await waitFor(() =>
      expect(fileCards()).toEqual(["src/routes/orders.ts", "src/services/receipts.ts"]),
    );
    expect((await sinceButton()).getAttribute("aria-pressed")).toBe("true");
  });

  it("opens an address for Since your review in All when there's nothing to show", async () => {
    renderReview();
    await loaded();
    const all = fileCards();
    cleanup();
    window.history.replaceState(null, "", "/?view=since");
    renderReview({ respond: withDelta(null) });
    await loaded();
    await waitFor(() => expect(fileCards()).toEqual(all));
    expect(all.length).toBeGreaterThan(2);
  });

  it("shows no switch when nothing changed since the last review", async () => {
    renderReview({ respond: withDelta(null) });
    await loaded();
    await waitFor(() => expect(document.querySelector("[data-slot=since-switch]")).toBeNull());
    expect(screen.queryByRole("button", { name: /Since your review/ })).toBeNull();
  });

  it("keeps the reviewer's threads from before the last review on their lines, with no list above", async () => {
    window.history.replaceState(null, "", "/?view=since");
    renderReview({ respond: withDelta(delta) });
    await loaded();
    await waitFor(() => expect(document.getElementById("thread-PRRT_tax")).not.toBeNull());
    expect(screen.queryByRole("region", { name: "Your comments" })).toBeNull();
  });

  it("asks for the fix check once Since your review opens, and shows what the code shows", async () => {
    const user = userEvent.setup();
    const fixChecksPath = `/api/analyses/${id}/fix-checks`;
    const checks = {
      lastReviewHead: lastReview.headSha,
      threads: [
        {
          threadId: "PRRT_tax",
          facts: { touched: true, tested: { path: "src/services/retry.test.ts", definition: "" } },
          check: null,
        },
        { threadId: "PRRT_attempts", facts: { touched: false, tested: null }, check: null },
      ],
      unchecked: "No model has been chosen on this machine yet",
    };
    const { requests } = renderReview({
      respond: (request) =>
        request.url === fixChecksPath ? jsonResponse(200, checks) : withDelta(delta)(request),
    });
    await loaded();
    const asked = () => requests.filter((request) => request.url === fixChecksPath);
    await sinceButton();
    expect(asked()).toEqual([]);
    await user.click(await sinceButton());
    await waitFor(() => expect(document.getElementById("thread-PRRT_tax")).not.toBeNull());
    const card = document.getElementById("thread-PRRT_tax") ?? document.body;
    await waitFor(() => expect(within(card).getByText("touched")).toBeTruthy());
    expect(within(card).getByText("retry.test.ts").closest("span")?.textContent).toBe(
      "tested in retry.test.ts",
    );
    expect(screen.getAllByText("touched")).toHaveLength(1);
    const changesShown = screen.getByRole("group", { name: "Changes shown" });
    await user.click(within(changesShown).getByRole("button", { name: "All" }));
    await user.click(await sinceButton());
    expect(asked().map((request) => request.method)).toEqual(["POST"]);
  });

  it("follows the checks as they land on the thread's card, an addressed thread folded", async () => {
    window.history.replaceState(null, "", "/?view=since");
    const fixChecksPath = `/api/analyses/${id}/fix-checks`;
    const checking = {
      threadId: "PRRT_tax",
      lastReviewHead: lastReview.headSha,
      state: "checking",
      verdict: null,
      reason: null,
      lines: [],
      error: null,
      startedAt: "2026-12-18T10:00:00Z",
      endedAt: null,
      call: null,
      usage: null,
    } as const;
    const { emitFixCheck, fixCheckFollowers } = renderReview({
      respond: (request) =>
        request.url === fixChecksPath
          ? jsonResponse(200, {
              lastReviewHead: lastReview.headSha,
              threads: [
                { threadId: "PRRT_tax", facts: { touched: true, tested: null }, check: checking },
              ],
              unchecked: null,
            })
          : withDelta(delta)(request),
    });
    await loaded();
    await waitFor(() =>
      expect(document.querySelector("#thread-PRRT_tax [data-slot=fix-checking]")).not.toBeNull(),
    );
    await waitFor(() => expect(fixCheckFollowers(id)).toBe(1));
    act(() =>
      emitFixCheck(id, {
        type: "check",
        check: {
          ...checking,
          state: "done",
          verdict: "addressed",
          reason: "The retries back off now.",
          endedAt: "2026-12-18T10:00:02Z",
        },
      }),
    );
    const card = document.getElementById("thread-PRRT_tax");
    if (card === null) throw new Error("No thread card");
    await waitFor(() =>
      expect(within(card).getByRole("button", { name: /^Show \d+ comments?$/ })).toBeTruthy(),
    );
    expect(within(card).getByText("Addressed")).toBeTruthy();
    await waitFor(() => expect(fixCheckFollowers(id)).toBe(0));
  });

  it("takes a check's lines in the place of a gone hunk to that hunk", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/?view=since");
    const gone = analysis.files.find((file) => file.path === "package.json")?.hunks[0];
    if (gone === undefined) throw new Error("no hunk");
    const fixChecksPath = `/api/analyses/${id}/fix-checks`;
    const check = {
      threadId: "PRRT_tax",
      lastReviewHead: lastReview.headSha,
      state: "done",
      verdict: "not-addressed",
      reason: "The base's line is back.",
      lines: [{ path: "package.json", side: "new", startLine: 3, line: 3, gone: gone.id }],
      error: null,
      startedAt: "2026-12-18T10:00:00Z",
      endedAt: "2026-12-18T10:00:02Z",
      call: null,
      usage: null,
    } as const;
    renderReview({
      respond: (request) =>
        request.url === fixChecksPath
          ? jsonResponse(200, {
              lastReviewHead: lastReview.headSha,
              threads: [{ threadId: "PRRT_tax", facts: { touched: true, tested: null }, check }],
              unchecked: null,
            })
          : withDelta({ ...delta, gone: [gone] })(request),
    });
    await loaded();
    const card = await waitFor(() => {
      const found = document.getElementById("thread-PRRT_tax");
      if (found === null) throw new Error("No thread card");
      return found;
    });
    await user.click(await within(card).findByRole("button", { name: "package.json R3" }));
    expect(scrolledTo().at(-1)).toBe(`gone-${gone.id}`);
    expect(document.getElementById(`gone-${gone.id}`)).not.toBeNull();
  });

  it("reads a changed hunk against the last review, and against the base on asking", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/?view=since");
    const interdiff = [
      {
        kind: "del",
        oldLine: 1,
        newLine: null,
        text: "export const seenThen = 1;",
        noNewlineAtEnd: false,
      },
      {
        kind: "add",
        oldLine: null,
        newLine: 1,
        text: "export const nowInstead = 2;",
        noNewlineAtEnd: false,
      },
    ];
    const changed = {
      ...delta,
      hunks: delta.hunks.map((hunk) =>
        hunk.hunkId === h.receiptFormatting ? { ...hunk, interdiff } : hunk,
      ),
    };
    renderReview({ respond: withDelta(changed) });
    await loaded();
    // The words of a changed line are split for the marks on them.
    await waitFor(() => expect(placeOf(h.receiptFormatting).textContent).toContain("seenThen"));
    await user.click(screen.getByRole("button", { name: "Against the base" }));
    expect(placeOf(h.receiptFormatting).textContent).not.toContain("seenThen");
    await user.click(screen.getByRole("button", { name: "Against your last review" }));
    expect(placeOf(h.receiptFormatting).textContent).toContain("seenThen");
  });

  it("closes with the hunks gone since, with the lines they had", async () => {
    window.history.replaceState(null, "", "/?view=since");
    const gone = analysis.files.find((file) => file.path === "package.json")?.hunks[0];
    if (gone === undefined) throw new Error("no hunk");
    renderReview({ respond: withDelta({ ...delta, gone: [gone] }) });
    await loaded();
    const section = await screen.findByRole("region", { name: "Gone since your review" });
    expect(within(section).getByRole("region", { name: "package.json" })).toBeTruthy();
  });
});
