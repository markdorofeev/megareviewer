import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { createTreeSitterCodeParser } from "../src/adapters/treesitter/index.ts";
import type { AnalysisInput, CodeParser } from "../src/application/ports/index.ts";
import { FakeAnalysisModel, smallFeature } from "../src/application/testing/index.ts";
import { ok } from "../src/domain/shared/index.ts";
import { type EvalCase, evalCase, evalCases } from "./cases/index.ts";
import type { CaseGuidance } from "./guidance.ts";
import { analyzeCase, quietLogger } from "./harness.ts";
import { plainHistory } from "./history.ts";

let parser: CodeParser;
beforeAll(async () => {
  parser = await createTreeSitterCodeParser({
    grammarsDir: fileURLToPath(new URL("../src/adapters/treesitter/grammars", import.meta.url)),
  });
});

/** The fake model, noting every input it's given. */
const noting = () => {
  const given: AnalysisInput[] = [];
  const model = new FakeAnalysisModel();
  const intent = model.intent.bind(model);
  model.intent = (input, options) => {
    given.push(input);
    return intent(input, options);
  };
  return { model, given };
};

describe("analyzeCase", () => {
  it("returns the input the model got first, with the analysis", async () => {
    const { model, given } = noting();
    const result = await analyzeCase(smallFeature, {
      model,
      parser,
      logger: quietLogger(),
      timeoutMs: 30_000,
    });
    if (!result.ok) throw new Error(result.error);
    expect(result.value.analysis.status).toBe("complete");
    expect(given.length).toBeGreaterThan(0);
    expect(result.value.input).toBe(given[0]);
    expect(result.value.input?.pullRequest.title).toBe(smallFeature.pullRequest.title);
  });

  it("returns no input when the model never ran", async () => {
    // A diff that doesn't parse fails the code's analysis, so the model is never asked.
    const broken = "diff --git a/x b/x\n@@ not a hunk header @@\n";
    const result = await analyzeCase(
      { ...smallFeature, pullRequest: { ...smallFeature.pullRequest, diff: broken } },
      { model: new FakeAnalysisModel(), parser, logger: quietLogger(), timeoutMs: 30_000 },
    );
    if (!result.ok) throw new Error(result.error);
    expect(result.value.analysis.status).toBe("failed");
    expect(result.value.input).toBeNull();
  });

  const guidance: CaseGuidance = {
    preferences: [
      { kind: "look-for", text: "Unbounded caches", scope: "global" },
      { kind: "dont-flag", text: "Naming of test helpers", scope: "repo" },
    ],
    guidelines: [{ path: "REVIEW.md", content: "Receipts are plain text.\n" }],
  };

  it("gives a run the case's guidance, numbered in the case's order", async () => {
    const result = await analyzeCase(smallFeature, {
      model: new FakeAnalysisModel(),
      parser,
      logger: quietLogger(),
      timeoutMs: 30_000,
      guidance,
    });
    if (!result.ok) throw new Error(result.error);
    expect(result.value.input?.guidance).toEqual({
      preferences: [
        { ref: "p1", kind: "look-for", text: "Unbounded caches", scope: "global" },
        { ref: "p2", kind: "dont-flag", text: "Naming of test helpers", scope: "repo" },
      ],
      guidelines: [
        { ref: "g1", path: "REVIEW.md", linkedFrom: null, content: "Receipts are plain text.\n" },
      ],
    });
    expect(result.value.analysis.guidance?.preferences.map((p) => [p.ref, p.scope.kind])).toEqual([
      ["p1", "global"],
      ["p2", "repo"],
    ]);
    expect(result.value.analysis.warnings).toEqual([]);
  });

  it("keeps a mark that names the case's guidance, as a real run would", async () => {
    const run = (model: FakeAnalysisModel) =>
      analyzeCase(smallFeature, {
        model,
        parser,
        logger: quietLogger(),
        timeoutMs: 30_000,
        guidance,
      });
    const unmarked = await run(new FakeAnalysisModel());
    if (!unmarked.ok) throw new Error(unmarked.error);
    const model = new FakeAnalysisModel();
    model.script(
      "findings",
      ok(
        unmarked.value.analysis.findings.slice(0, 1).map(({ id: _, ...finding }) => ({
          ...finding,
          guidance: { ref: "p1", effect: "raised" as const },
        })),
      ),
    );
    const marked = await run(model);
    if (!marked.ok) throw new Error(marked.error);
    expect(marked.value.analysis.findings.map((finding) => finding.guidance)).toEqual([
      { ref: "p1", effect: "raised" },
    ]);
  });

  it("gives a run the code outside the PR that uses what it changes", async () => {
    const found = evalCase("caller-keeps-old-unit");
    if (found === undefined) throw new Error("no case");
    const run = async (checkoutFiles: EvalCase["checkoutFiles"]) => {
      const { model, given } = noting();
      const result = await analyzeCase(found.fixture, {
        model,
        parser,
        logger: quietLogger(),
        timeoutMs: 30_000,
        checkoutFiles,
      });
      if (!result.ok) throw new Error(result.error);
      return given[0]?.unchangedCallers.map(({ symbol, uses }) => [
        symbol,
        uses.map(({ path, line }) => `${path}:${line}`),
      ]);
    };
    expect(await run(found.checkoutFiles)).toEqual([["orderTotal", ["src/billing/charge.ts:7"]]]);
    expect(await run(undefined)).toEqual([]);
  });

  it("gives a run the case's line history, read before the model runs, with Jira's tickets", async () => {
    const found = evalCase("undoes-a-fix");
    if (found?.lineHistory === undefined) throw new Error("no case with history");
    const run = async (lineHistory: EvalCase["lineHistory"]) => {
      const { model, given } = noting();
      const result = await analyzeCase(found.fixture, {
        model,
        parser,
        logger: quietLogger(),
        timeoutMs: 30_000,
        lineHistory,
      });
      if (!result.ok) throw new Error(result.error);
      return given[0]?.lineHistory ?? null;
    };
    const given = await run(found.lineHistory);
    if (given?.given !== true) throw new Error(`not given: ${JSON.stringify(given)}`);
    expect(
      given.block.pastChanges.map(({ pullRequest, tickets }) => [pullRequest, tickets]),
    ).toEqual([
      [
        812,
        [
          {
            key: "PAY-41",
            type: "Bug",
            summary: "Customers charged twice when checkout is retried after a gateway timeout",
          },
        ],
      ],
    ]);
    expect(given.block.hunks.map((hunk) => hunk.fixes)).toEqual([
      [found.lineHistory.changes[0]?.commit],
    ]);
    expect(await run(undefined)).toBeNull();
  });

  it("gives a case without history of its own one that says nothing", async () => {
    const found = evalCase("undoes-a-fix");
    if (found === undefined) throw new Error("no case");
    const { model, given } = noting();
    const result = await analyzeCase(found.fixture, {
      model,
      parser,
      logger: quietLogger(),
      timeoutMs: 30_000,
      lineHistory: plainHistory(found.fixture),
    });
    if (!result.ok) throw new Error(result.error);
    const history = given[0]?.lineHistory;
    if (history?.given !== true) throw new Error(`not given: ${JSON.stringify(history)}`);
    expect(history.block.pastChanges.map(({ tickets, summary }) => [tickets, summary])).toEqual([
      [[], "Add src/payments/charge.ts"],
    ]);
    expect(history.block.hunks.map((hunk) => hunk.fixes)).toEqual([[]]);
  });

  it("gives a run no guidance without any", async () => {
    const result = await analyzeCase(smallFeature, {
      model: new FakeAnalysisModel(),
      parser,
      logger: quietLogger(),
      timeoutMs: 30_000,
    });
    if (!result.ok) throw new Error(result.error);
    expect(result.value.input?.guidance).toEqual({ preferences: [], guidelines: [] });
  });
});

describe.each(
  evalCases.filter((c) => c.lineHistory === undefined).map((c) => [c.name, c] as const),
)("--with-history on %s", (_, { fixture, guidance, checkoutFiles }) => {
  it("gives a run what it gave without, and history beside it", async () => {
    const run = async (lineHistory: EvalCase["lineHistory"]) => {
      const { model, given } = noting();
      const result = await analyzeCase(fixture, {
        model,
        parser,
        logger: quietLogger(),
        timeoutMs: 30_000,
        guidance,
        checkoutFiles,
        lineHistory,
      });
      if (!result.ok) throw new Error(result.error);
      const { lineHistory: history, ...rest } = given[0] ?? {};
      return { history, rest };
    };
    const [without, withHistory] = await Promise.all([run(undefined), run(plainHistory(fixture))]);
    expect(withHistory.rest).toEqual(without.rest);
    expect(without.history).toBeNull();
    expect(withHistory.history).not.toBeNull();
    // Two whole-pipeline runs of a large case outlast the 5 s default on a loaded CI runner.
  }, 30_000);
});
