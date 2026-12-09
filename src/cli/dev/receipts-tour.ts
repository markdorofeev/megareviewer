import type { AnalysisInput, AnalysisModel } from "../../application/ports/index.ts";
import { type PullRequestFixture, smallFeature } from "../../application/testing/index.ts";
import { type DataFlow, pullRequestUrl, type StepDraft } from "../../domain/review/index.ts";
import { ok } from "../../domain/shared/index.ts";
import { hunkWith, lineOf } from "./hunks.ts";

const ref = { ...smallFeature.pullRequest.ref, number: 106 };

/**
 * small-feature again, on the fake server only, whose steps pass writes a tour: the shared fixture
 * is every test's and every eval's, and the fake model writes none of its own.
 */
export const receiptsTour: PullRequestFixture = {
  ...smallFeature,
  name: "receipts-tour",
  pullRequest: {
    ...smallFeature.pullRequest,
    ref,
    url: pullRequestUrl(ref),
    title: `${smallFeature.pullRequest.title}, with a tour`,
  },
};

/** The tour the fake model writes of receipts-tour: the route, the receipt it renders, the config. */
const stepsOf = (input: AnalysisInput): StepDraft[] => {
  const route = hunkWith(input, "src/routes/orders.ts", 'get("/orders/:id/receipt"');
  const receipt = hunkWith(input, "src/services/receipts.ts", "export function renderReceipt");
  const config = hunkWith(input, "config/app.yaml", "currency: USD");
  if (route === undefined || receipt === undefined || config === undefined) return [];
  const on = (hunk: typeof route, from: string, to: string) => ({
    hunkId: hunk.id,
    side: "new" as const,
    startLine: lineOf(hunk, from),
    line: lineOf(hunk, to),
  });
  return [
    {
      title: "Receipt download",
      sentence: "`GET /orders/:id/receipt` sends the user's own order's receipt as plain text",
      excerpts: [on(route, 'get("/orders/:id/receipt"', "renderReceipt(order)")],
    },
    {
      title: "Receipt cache",
      sentence:
        "`renderReceipt` serves a receipt from memory for an hour before rendering it again",
      excerpts: [on(receipt, "export function renderReceipt", "return text;")],
    },
    {
      title: "Receipt config",
      sentence: "The app config adds a receipt currency and footer",
      excerpts: [on(config, "- phone", "footer:")],
    },
  ];
};

/** The data flow the fake model writes of it: the request, the route, the receipts kept an hour. */
const FLOW: DataFlow = {
  source: "`GET /orders/:id/receipt` from a signed-in user",
  stations: [
    {
      name: "Find the user's own order",
      when: null,
      keeps: false,
      files: ["src/routes/orders.ts"],
      gives: "the order, once it's the user's",
      shapes: [],
    },
    {
      name: "Render the receipt, kept an hour",
      when: null,
      keeps: true,
      files: ["src/services/receipts.ts"],
      gives: "the receipt as plain text",
      shapes: [],
    },
  ],
  end: "the response",
};

/**
 * Holds receipts-tour's steps pass while held, so its tour arrives after the review has landed:
 * the fake server's `/__fake/hold-tour` and `/__fake/release-tour`.
 */
export class TourHold {
  private held: Promise<void> | null = null;
  private release: () => void = () => {};

  hold(): void {
    if (this.held !== null) return;
    const { promise, resolve } = Promise.withResolvers<void>();
    this.held = promise;
    this.release = resolve;
  }

  /** Lets the passes held, and the ones after, through. */
  let(): void {
    this.held = null;
    this.release();
  }

  async wait(): Promise<void> {
    if (this.held !== null) await this.held;
  }
}

/**
 * The model, but receipts-tour's steps pass answers with its tour and its data flow, after the
 * model's own time and whatever `hold` holds it for.
 */
export const withTour = (
  model: AnalysisModel,
  url: string,
  hold: TourHold = new TourHold(),
): AnalysisModel => ({
  version: model.version,
  readsHarness: model.readsHarness,
  checkSize: (input, options) => model.checkSize(input, options),
  intent: (input, options) => model.intent(input, options),
  findings: (input, options) => model.findings(input, options),
  async steps(input, options) {
    const answer = await model.steps(input, options);
    if (!answer.ok || input.pullRequest.url !== url) return answer;
    await hold.wait();
    return ok({ ...answer.value, value: { steps: stepsOf(input), flow: FLOW } });
  },
});
