import { describe, expect, it } from "vitest";
import type { PassOptions, SearchCode } from "../../../application/ports/index.ts";
import { RecordingLogger, smallFeatureInput } from "../../../application/testing/index.ts";
import type { ModelPass, Searched, Transcript } from "../../../domain/review/index.ts";
import { passAnswerFormat } from "../shared/output-schema.ts";
import { createClaudeCodeAnalysisModel } from "./claude-code-analysis-model.ts";
import { SYSTEM_PROMPT_FILE } from "./claude-code-request.ts";
import { createFakeRunClaude, recordedLines } from "./fixtures/fake-run-claude.ts";

/** A recorded stream of `pass`, answering `answer` in place of its own. */
const answering = (pass: ModelPass, answer: unknown): string[] =>
  recordedLines(pass).map((line) => {
    const event = JSON.parse(line);
    if (event.type === "result") {
      return JSON.stringify({
        ...event,
        structured_output: answer,
        result: JSON.stringify(answer),
      });
    }
    if (event.type !== "assistant") return line;
    const content = event.message.content.map((part: { type: string; name?: string }) =>
      part.type === "tool_use" && part.name === "StructuredOutput"
        ? { ...part, input: answer }
        : part,
    );
    return JSON.stringify({ ...event, message: { ...event.message, content } });
  });

const ask = (...queries: string[]) =>
  answering("findings", { answer: { pass: "search", queries } });

const ORDERS: Searched = {
  query: "read the authorised flag of a payment response",
  hits: [
    {
      repository: "github.com/microservices-demo/orders",
      path: "src/main/java/works/weave/socks/orders/resources/PaymentResponse.java",
      fromLine: 1,
      toLine: 3,
      text: "public class PaymentResponse {\n    private boolean authorised = false;\n}",
      cut: false,
    },
  ],
  dropped: 17,
  durationMs: 230,
  error: null,
};

/** A search that gives ORDERS for every query, and says what it was asked. */
const searching = () => {
  const asked: (readonly string[])[] = [];
  const search: SearchCode = async (queries) => {
    asked.push(queries);
    return queries.map((query) => ({ ...ORDERS, query }));
  };
  return { asked, search };
};

/** Each run's lines in turn. */
const rounds = (...streams: string[][]) => {
  let at = 0;
  return () => streams[Math.min(at++, streams.length - 1)] ?? [];
};

const modelOver = (answer: Parameters<typeof createFakeRunClaude>[0]) => {
  const fake = createFakeRunClaude(answer);
  const model = createClaudeCodeAnalysisModel({
    run: fake.run,
    billing: "plan",
    logger: new RecordingLogger(),
    model: "claude-haiku-5-5",
    managedMcpServers: null,
  });
  return { model, calls: fake.calls };
};

const flag = (args: readonly string[], name: string) => args[args.indexOf(name) + 1];
const schemaOf = (args: readonly string[]) => JSON.parse(flag(args, "--json-schema") ?? "{}");

describe("a findings pass that can search, through Claude Code", () => {
  it("asks, is given the hits in a new process with the same prefix, and answers", async () => {
    const { asked, search } = searching();
    const { model, calls } = modelOver(
      rounds(ask("read the authorised flag"), recordedLines("findings")),
    );
    const transcripts: Transcript[] = [];
    const result = await model.findings(smallFeatureInput, {
      codeSearch: true,
      search,
      onTranscript: (transcript) => transcripts.push(transcript),
    });
    if (!result.ok) throw new Error(result.error.message);
    expect(asked).toEqual([["read the authorised flag"]]);
    expect(calls).toHaveLength(2);
    const [first, second] = calls;
    expect(first?.args).toEqual(second?.args);
    expect(first?.options.files?.[SYSTEM_PROMPT_FILE]).toBe(
      second?.options.files?.[SYSTEM_PROMPT_FILE],
    );
    expect(schemaOf(first?.args ?? [])).toEqual(passAnswerFormat(false, false, true).schema);
    expect(first?.options.stdin).toContain('you can answer with pass "search"');
    expect(first?.options.stdin).not.toContain("<search_results>");
    const message = second?.options.stdin ?? "";
    expect(message.startsWith(first?.options.stdin ?? "-")).toBe(true);
    expect(message).toContain(
      '<hit repository="github.com/microservices-demo/orders" path="src/main/java/works/weave/socks/orders/resources/PaymentResponse.java" lines="1-3">',
    );
    expect(message).toMatch(/you can ask 1 more time\.$/);
    expect(result.value.searches).toEqual([{ ...ORDERS, query: "read the authorised flag" }]);
    expect(result.value.value.length).toBeGreaterThan(0);
    // Both processes' tokens, and one transcript with both conversations.
    expect(result.value.usage.outputTokens).toBeGreaterThan(0);
    expect(transcripts).toHaveLength(1);
    expect(transcripts[0]?.entries.filter((entry) => entry.kind === "system")).toHaveLength(2);
    expect(result.value.session?.turns).toBe(2);
  });

  it("can ask twice, and is told after the second to answer", async () => {
    const { asked, search } = searching();
    const { model, calls } = modelOver(rounds(ask("one"), ask("two"), recordedLines("findings")));
    const result = await model.findings(smallFeatureInput, { codeSearch: true, search });
    expect(result.ok).toBe(true);
    expect(asked).toEqual([["one"], ["two"]]);
    const last = calls[2]?.options.stdin ?? "";
    expect(last.match(/<search /g)).toHaveLength(2);
    expect(last).toContain('can\'t ask again: answer the task now, with pass "findings".');
  });

  it("fails as a search error when it asks a third time", async () => {
    const { search } = searching();
    const { model, calls } = modelOver(rounds(ask("one"), ask("two"), ask("three")));
    const result = await model.findings(smallFeatureInput, { codeSearch: true, search });
    expect(calls).toHaveLength(3);
    if (result.ok) throw new Error("expected a search error");
    expect(result.error.kind).toBe("search");
    expect(result.error.searches).toHaveLength(2);
  });

  it("gives a retry the searches its answer rested on, and fails one that asks", async () => {
    const options: PassOptions = {
      codeSearch: true,
      search: null,
      searched: [ORDERS],
      feedback: ["Finding 1 rests on h_x, which isn't a hunk of this pull request."],
    };
    const answered = modelOver(() => recordedLines("findings"));
    const result = await answered.model.findings(smallFeatureInput, options);
    expect(result.ok && result.value.searches).toBeFalsy();
    const message = answered.calls[0]?.options.stdin ?? "";
    expect(message).toContain("<search_results>");
    expect(message).toContain("can't ask again");
    const asking = modelOver(() => ask("again"));
    const refused = await asking.model.findings(smallFeatureInput, options);
    expect(!refused.ok && refused.error.kind).toBe("search");
  });

  it("answers in one process when it doesn't ask", async () => {
    const { asked, search } = searching();
    const { model, calls } = modelOver(() => recordedLines("findings"));
    const result = await model.findings(smallFeatureInput, { codeSearch: true, search });
    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(asked).toEqual([]);
  });

  it("sends every pass the union with the variant, and tells only the findings pass how to ask", async () => {
    const { model, calls } = modelOver((pass) => recordedLines(pass ?? "intent"));
    await model.intent(smallFeatureInput, { codeSearch: true });
    await model.findings(smallFeatureInput, { codeSearch: true, search: searching().search });
    const [intent, findings] = calls;
    expect(schemaOf(intent?.args ?? [])).toEqual(schemaOf(findings?.args ?? []));
    expect(intent?.options.stdin).not.toContain('pass "search"');
    expect(findings?.options.stdin).toContain('pass "search"');
  });

  it("sends today's request when run again without search", async () => {
    const today = modelOver((pass) => recordedLines(pass ?? "intent"));
    await today.model.findings(smallFeatureInput);
    const without = modelOver((pass) => recordedLines(pass ?? "intent"));
    await without.model.findings(smallFeatureInput, {
      codeSearch: true,
      withoutSearch: true,
      search: null,
    });
    expect(without.calls[0]?.args).toEqual(today.calls[0]?.args);
    expect(without.calls[0]?.options.stdin).toBe(today.calls[0]?.options.stdin);
    expect(without.calls[0]?.options.files).toEqual(today.calls[0]?.options.files);
  });

  it("treats an ask from a pass that can't ask as an answer that didn't parse", async () => {
    const { model } = modelOver(() => ask("anything"));
    const result = await model.findings(smallFeatureInput, { codeSearch: true });
    expect(!result.ok && result.error.kind).toBe("search");
    const intent = modelOver(() =>
      answering("intent", { answer: { pass: "search", queries: [] } }),
    );
    const answered = await intent.model.intent(smallFeatureInput, { codeSearch: true });
    expect(!answered.ok && answered.error.kind).toBe("invalid-output");
  });
});
