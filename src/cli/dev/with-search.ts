import type { AnalysisModel } from "../../application/ports/index.ts";
import { FakeCodeSearch } from "../../application/testing/index.ts";
import { ok } from "../../domain/shared/index.ts";

/** The queries a findings pass that can search asks for in fake mode: one served, one that fails. */
export const FAKE_QUERIES = [
  "the mobile app fetches an order's plain-text receipt",
  "a job that emails receipts after an order is paid",
] as const;

/**
 * The reviewer's other repositories in fake mode: the first query finds the shop's own receipt route,
 * which the run drops, and two other services' code; the second times out.
 */
export const fakeCodeSearch = (): FakeCodeSearch =>
  new FakeCodeSearch({
    hits: new Map([
      [
        FAKE_QUERIES[0],
        [
          {
            repository: "github.com/acme/shop",
            path: "src/routes/receipts.ts",
            fromLine: 1,
            toLine: 4,
            text: "router.get('/orders/:id/receipt', receipt);",
          },
          {
            repository: "github.com/acme/mobile",
            path: "src/api/receipts.ts",
            fromLine: 12,
            toLine: 19,
            text: "export const receiptOf = (orderId: string) =>\n  client.get(`/orders/${orderId}/receipt`, { responseType: 'text' });",
          },
          {
            repository: "github.com/acme/web",
            path: "src/pages/OrderPage.tsx",
            fromLine: 40,
            toLine: 44,
            text: "<a href={`/orders/${order.id}/receipt`}>Receipt</a>",
          },
        ],
      ],
    ]),
    repositories: ["github.com/acme/shop", "github.com/acme/mobile", "github.com/acme/web"],
    otherwise: { kind: "timeout", message: "delphi-code took over 10 s" },
  });

/**
 * The model, but a findings pass that can search asks for `FAKE_QUERIES` once before it answers, as
 * a run with the code-search flag on would. With the flag off nothing changes.
 */
export const withSearch = (model: AnalysisModel): AnalysisModel => ({
  version: model.version,
  readsHarness: model.readsHarness,
  checkSize: (input, options) => model.checkSize(input, options),
  intent: (input, options) => model.intent(input, options),
  async findings(input, options) {
    const search = options?.search ?? null;
    if (search === null) return model.findings(input, options);
    const searches = await search(FAKE_QUERIES);
    const answer = await model.findings(input, options);
    return answer.ok ? ok({ ...answer.value, searches }) : answer;
  },
  steps: (input, options) => model.steps(input, options),
});
