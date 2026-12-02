import { describe, expect, it } from "vitest";
import {
  describeAnalysisModelContract,
  RecordingLogger,
  smallFeatureInput,
} from "../../../application/testing/index.ts";
import type { ModelBilling, ModelErrorKind, ModelPass } from "../../../domain/review/index.ts";
import { GUIDANCE_BLOCK, withGuidance, withHarness } from "../shared/fixtures/guidance.ts";
import { ANSWER_READ_ROUNDS } from "../shared/render-input.ts";
import { createCodexAnalysisModel, OVERHEAD_TOKENS } from "./codex-analysis-model.ts";
import { NOT_INSTALLED, NOT_SIGNED_IN } from "./codex-errors.ts";
import { INSTRUCTIONS_FILE, SCHEMA_FILE } from "./codex-request.ts";
import {
  createFakeRunCodex,
  type RecordedRun,
  recordedLines,
  type SyntheticRun,
  syntheticLines,
} from "./fixtures/fake-run-codex.ts";
import type { CodexRun } from "./run-codex.ts";

const recorded = (pass: ModelPass | null) => recordedLines(pass ?? "intent");

const guidedInput = withGuidance(smallFeatureInput);

const modelWith = (
  answer: Parameters<typeof createFakeRunCodex>[0] = recorded,
  options: { billing?: ModelBilling; model?: string; contextWindow?: number } = {},
) => {
  const fake = createFakeRunCodex(answer);
  const logger = new RecordingLogger();
  const model = createCodexAnalysisModel({
    run: fake.run,
    billing: options.billing ?? "plan",
    // The fixtures were recorded on GPT-6 Luna.
    model: options.model ?? "gpt-6-luna",
    efforts: ["low", "medium", "high", "xhigh", "max"],
    ...(options.contextWindow === undefined ? {} : { contextWindow: options.contextWindow }),
    logger,
  });
  return { model, calls: fake.calls, logger };
};

describeAnalysisModelContract("codex", () => modelWith().model);

const intentWith = async (answer: readonly string[] | Partial<CodexRun>) => {
  const setup = modelWith(() => answer);
  return { ...setup, result: await setup.model.intent(smallFeatureInput) };
};

const expectFailure = async (
  answer: readonly string[] | Partial<CodexRun>,
  kind: ModelErrorKind,
  message?: string | RegExp,
) => {
  const { result } = await intentWith(answer);
  if (result.ok) throw new Error("expected the pass to fail");
  expect(result.error.kind).toBe(kind);
  if (message !== undefined) expect(result.error.message).toMatch(message);
};

/** A turn as Codex streams it, answering with `answer`, its counts the thread's so far. */
const turn = (answer: unknown, input = 1000, cached = 0, output = 50): string[] => [
  JSON.stringify({ type: "thread.started", thread_id: "0199-thread" }),
  JSON.stringify({ type: "turn.started" }),
  JSON.stringify({
    type: "item.completed",
    item: { id: "item_1", type: "agent_message", text: JSON.stringify(answer) },
  }),
  JSON.stringify({
    type: "turn.completed",
    usage: { input_tokens: input, cached_input_tokens: cached, output_tokens: output },
  }),
];

const asks = (...paths: string[]) => ({
  answer: {
    pass: "read",
    read: paths.map((path) => ({ path, first_line: null, last_line: null })),
  },
});
const NO_FINDINGS = { answer: { pass: "findings", findings: [] } };
const isResume = (args: readonly string[]) => args[0] === "exec" && args[1] === "resume";

describe("CodexAnalysisModel", () => {
  it("has a version of its own that names the model", () => {
    expect(modelWith().model.version).toMatch(/^codex\/gpt-6-luna\/p\d+$/);
    expect(modelWith(recorded, { model: "gpt-6-sol" }).model.version).toMatch(
      /^codex\/gpt-6-sol\/p\d+$/,
    );
  });

  it("runs every pass with the same instructions and schema, the PR in the instructions", async () => {
    const { model, calls } = modelWith();
    await model.intent(smallFeatureInput);
    await model.findings(smallFeatureInput);
    await model.steps(smallFeatureInput);
    expect(calls).toHaveLength(3);
    const instructions = calls.map((call) => call.options.files?.[INSTRUCTIONS_FILE]);
    expect(new Set(instructions).size).toBe(1);
    expect(instructions[0]).toContain("<pull_request_data>");
    expect(new Set(calls.map((call) => call.options.files?.[SCHEMA_FILE])).size).toBe(1);
    expect(calls[1]?.options.stdin).toMatch(/^Task: findings\./m);
    expect(calls.map((call) => call.options.stdin?.includes("<earlier_results>"))).toEqual([
      false,
      false,
      false,
    ]);
    const efforts = calls.map((call) =>
      call.args.find((arg) => arg.startsWith("model_reasoning_effort=")),
    );
    expect(efforts).toEqual([
      "model_reasoning_effort=medium",
      "model_reasoning_effort=high",
      "model_reasoning_effort=medium",
    ]);
  });

  it("puts the reviewer's guidance in the instructions, before the PR, and asks for its mark", async () => {
    const { model, calls } = modelWith();
    await model.intent(guidedInput);
    await model.findings(guidedInput);
    const instructions = calls.map((call) => call.options.files?.[INSTRUCTIONS_FILE] ?? "");
    expect(instructions[0]).toMatch(GUIDANCE_BLOCK);
    expect(instructions[0]).toContain("</reviewer_guidance>\n<pull_request_data>\n<pull_request>");
    expect(instructions[1]).toBe(instructions[0]);
    expect(calls[0]?.options.files?.[SCHEMA_FILE]).toContain('"enum":["raised","left-out"]');
  });

  it("tells nothing of the answer before it's whole", async () => {
    const seen: string[] = [];
    const result = await modelWith().model.findings(smallFeatureInput, {
      onPartial: (text) => seen.push(text),
    });
    expect(result.ok).toBe(true);
    expect(seen).toEqual([]);
  });

  it("reads a finding recorded before there was guidance as having none", async () => {
    const result = await modelWith().model.findings(smallFeatureInput);
    if (!result.ok) throw new Error(result.error.message);
    expect(result.value.value.length).toBeGreaterThan(0);
    expect(result.value.value.every((finding) => finding.guidance === null)).toBe(true);
  });

  it("reports what the pass used, at API prices, billed to the plan", async () => {
    const { result } = await intentWith(recordedLines("intent"));
    if (!result.ok) throw new Error(result.error.message);
    expect(result.value.usage).toEqual({
      pass: "intent",
      inputTokens: 8789,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 248,
      costUsd: expect.closeTo((8789 * 0.1 + 248 * 0.5) / 1_000_000, 8),
      billing: "plan",
    });
  });

  it("reports no cost for a model without a known price", async () => {
    const setup = modelWith(recorded, { model: "gpt-unpriced" });
    const result = await setup.model.intent(smallFeatureInput);
    if (!result.ok) throw new Error(result.error.message);
    expect(result.value.usage.costUsd).toBeNull();
  });

  it("fails an answer to another pass as invalid output", async () => {
    await expectFailure(recordedLines("findings"), "invalid-output", /answered the findings task/);
  });

  describe("reading", () => {
    const reading = withHarness(smallFeatureInput);

    it("reads the harness, by asking for it in the answer", () => {
      expect(modelWith().model.readsHarness).toBe(true);
    });

    it("resumes a pass that asks with what it asked for, and keeps what it read", async () => {
      const { model, calls } = modelWith((_pass, args) =>
        isResume(args)
          ? turn(NO_FINDINGS, 2600, 1800, 400)
          : turn(asks("harness/docs/rules.md", "CLAUDE.md"), 1000, 0, 60),
      );
      const result = await model.findings(reading);
      if (!result.ok) throw new Error(result.error.message);
      expect(calls).toHaveLength(2);
      const [first, second] = calls;
      expect(first?.options.files?.[INSTRUCTIONS_FILE]).toContain("you can ask for them");
      expect(first?.options.stdin).toContain('answer with pass "read" and those parts');
      expect(first?.args).not.toContain("--ephemeral");
      expect(second?.args.slice(-2)).toEqual(["0199-thread", "-"]);
      expect(second?.options.stdin).toBe(
        [
          "<harness_reads>",
          '<harness_read path="harness/docs/rules.md" ref="g1">',
          "# Rules",
          "</harness_read>",
          '<harness_read path="CLAUDE.md" refused="CLAUDE.md isn\'t one of the files to read." />',
          "</harness_reads>",
          "",
          "You asked for the parts in <harness_reads> above. Answer the task now. Ask again only for a part that what you read shows you still need; you can ask 1 more time.",
        ].join("\n"),
      );
      expect(result.value.reads?.map(({ path, outcome, round }) => [path, outcome, round])).toEqual(
        [
          ["harness/docs/rules.md", "read", 1],
          ["CLAUDE.md", "refused", 1],
        ],
      );
      // The resumed turn's counts are the thread's, both turns'.
      expect(result.value.usage).toMatchObject({
        inputTokens: 800,
        cacheReadTokens: 1800,
        outputTokens: 400,
      });
    });

    it("logs each part a pass asks for as a call of the read tool", async () => {
      const { model, logger } = modelWith((_pass, args) =>
        isResume(args) ? turn(NO_FINDINGS) : turn(asks("harness/docs/rules.md")),
      );
      await model.findings(reading);
      const logged = logger.entries.filter((entry) => entry.message === "Model tool call");
      expect(logged.map((entry) => entry.fields)).toEqual([
        {
          transport: "codex",
          pass: "findings",
          tool: "read",
          input: { path: "harness/docs/rules.md", first_line: null, last_line: null },
        },
      ]);
    });

    it("fails a pass that's still asking when its asks are used up, for it to run without reading", async () => {
      const { model, calls } = modelWith(() => turn(asks("harness/docs/rules.md")));
      const result = await model.findings(reading);
      expect(calls).toHaveLength(ANSWER_READ_ROUNDS + 1);
      expect(calls.at(-1)?.options.stdin).toContain("can't ask again");
      if (result.ok) throw new Error("expected the pass to fail");
      expect(result.error.kind).toBe("reader");
      expect(result.error.message).toMatch(/used up its rounds/);
      expect(result.error.reads).toHaveLength(ANSWER_READ_ROUNDS);
    });

    it("fails a resume that Codex couldn't run as the reader's failure", async () => {
      const { model } = modelWith((_pass, args) =>
        isResume(args)
          ? { code: 1, stderr: "Error: no rollout found for thread id 0199-thread" }
          : turn(asks("harness/docs/rules.md")),
      );
      const result = await model.findings(reading);
      if (result.ok) throw new Error("expected the pass to fail");
      expect(result.error.kind).toBe("reader");
      expect(result.error.message).toMatch(/^After reading: .*no rollout found/);
      expect(result.error.reads).toHaveLength(1);
    });

    it("stops a resumed session at a tool, as a first one", async () => {
      const { model, calls } = modelWith((_pass, args) =>
        isResume(args) ? recordedLines("command") : turn(asks("harness/docs/rules.md")),
      );
      const result = await model.findings(reading);
      expect(calls[1]?.result.killed).toBe("rejected");
      expect(result.ok).toBe(false);
    });

    it("runs a pass without the reader on the prompt alone, as before", async () => {
      const { model, calls } = modelWith(() => turn(NO_FINDINGS));
      const result = await model.findings(reading, { withoutReader: true });
      expect(result.ok).toBe(true);
      expect(calls).toHaveLength(1);
      expect(calls[0]?.options.files?.[INSTRUCTIONS_FILE]).not.toContain("<readable_files>");
      expect(calls[0]?.options.files?.[SCHEMA_FILE]).not.toContain('"const":"read"');
      expect(calls[0]?.args).toContain("--ephemeral");
    });

    it("answers a pass that doesn't ask in one run", async () => {
      const { model, calls } = modelWith(() => turn(NO_FINDINGS));
      const result = await model.findings(reading);
      expect(result.ok).toBe(true);
      expect(calls).toHaveLength(1);
      if (result.ok) expect(result.value.reads).toBeUndefined();
    });
  });

  describe("lockdown", () => {
    it.each<[RecordedRun, RegExp]>([
      ["command", /command_execution \(\/bin\/zsh -lc 'curl/],
      ["mcp-call", /mcp_tool_call \(list_mcp_resources\)/],
      ["agent-tool", /collab_tool_call \(wait\)/],
    ])(
      "kills a recorded session that used a tool (%s) at the tool's first item",
      async (name, tool) => {
        const lines = recordedLines(name);
        const { result, calls } = await intentWith(lines);
        expect(calls[0]?.result.killed).toBe("rejected");
        const firstTool = lines.findIndex((line) => line.includes('"item.started"'));
        expect(calls[0]?.result.lines).toHaveLength(firstTool + 1);
        if (result.ok) throw new Error("expected the pass to fail");
        expect(result.error.kind).toBe("unexpected");
        expect(result.error.message).toMatch(/used a tool/);
        expect(result.error.message).toMatch(tool);
        expect(result.error.message).toMatch(/discarded/);
      },
    );

    it("logs the tool call it was stopped on, with what the model gave it", async () => {
      const { logger } = await intentWith(recordedLines("mcp-call"));
      const logged = logger.entries.filter((entry) => entry.message === "Model tool call");
      expect(logged).toEqual([
        {
          level: "info",
          message: "Model tool call",
          fields: {
            transport: "codex",
            pass: "intent",
            tool: "mcp_tool_call",
            input: expect.objectContaining({
              server: "codex",
              tool: "list_mcp_resources",
              arguments: {},
            }),
          },
        },
      ]);
    });

    it("logs a command's text", async () => {
      const { logger } = await intentWith(recordedLines("command"));
      const logged = logger.entries.find((entry) => entry.message === "Model tool call");
      expect(logged?.fields).toMatchObject({
        tool: "command_execution",
        input: { command: expect.stringMatching(/curl/) },
      });
    });

    it.each<SyntheticRun>(["file-change", "web-search", "unknown-item"])(
      "kills a session with a %s item before its answer",
      async (name) => {
        const { result, calls } = await intentWith(syntheticLines(name));
        expect(calls[0]?.result.killed).toBe("rejected");
        expect(calls[0]?.result.lines.join("\n")).not.toContain("agent_message");
        expect(result.ok).toBe(false);
      },
    );

    it("lets Codex's own error items and reasoning through", async () => {
      const reasoning = JSON.stringify({
        type: "item.completed",
        item: { id: "item_9", type: "reasoning", text: "Reading the hunks." },
      });
      const lines = recordedLines("intent");
      const { result } = await intentWith([...lines.slice(0, 3), reasoning, ...lines.slice(3)]);
      expect(result.ok).toBe(true);
    });
  });

  describe("errors", () => {
    it("says to install Codex when it can't be started", async () => {
      await expectFailure({ started: false, code: null }, "unauthorized", NOT_INSTALLED);
    });

    it.each<RecordedRun>(["not-signed-in", "api-key-rejected"])(
      "says to sign in, from a recorded run (%s)",
      async (name) => {
        await expectFailure({ lines: recordedLines(name), code: 1 }, "unauthorized", NOT_SIGNED_IN);
      },
    );

    it.each<[SyntheticRun, ModelErrorKind, RegExp]>([
      ["usage-limit", "rate-limited", /ChatGPT plan's usage limit is reached/],
      ["too-long", "too-large", /too long/],
      ["refusal", "refusal", /declined/],
    ])("maps %s", async (name, kind, message) => {
      await expectFailure({ lines: syntheticLines(name), code: 1 }, kind, message);
    });

    it("fails a turn that ended without an answer as invalid output", async () => {
      await expectFailure(syntheticLines("no-answer"), "invalid-output", /without an answer/);
    });

    it("fails an answer that isn't JSON as invalid output", async () => {
      const lines = recordedLines("intent").map((line) =>
        line.includes("agent_message")
          ? JSON.stringify({
              type: "item.completed",
              item: { id: "item_1", type: "agent_message", text: "Sure, here it is" },
            })
          : line,
      );
      await expectFailure(lines, "invalid-output", /isn't JSON/);
    });

    it("says when it ran too long", async () => {
      await expectFailure({ killed: "timeout", code: null }, "unexpected", /10 minutes/);
    });

    it("gives stderr's last line for anything else", async () => {
      await expectFailure(
        { code: 2, stderr: "warming up\nerror: unexpected argument '--ignore-rules'" },
        "unexpected",
        "Codex failed: error: unexpected argument '--ignore-rules'",
      );
    });
  });

  describe("size", () => {
    it("estimates the input from the prompt's bytes, without running Codex", async () => {
      const { model, calls } = modelWith();
      const size = await model.checkSize(smallFeatureInput);
      if (!size.ok) throw new Error(size.error.message);
      expect(size.value.inputTokens).toBeGreaterThan(OVERHEAD_TOKENS);
      expect(calls).toHaveLength(0);
    });

    it("errs high against the recorded count", async () => {
      const size = await modelWith().model.checkSize(smallFeatureInput);
      if (!size.ok) throw new Error(size.error.message);
      expect(size.value.inputTokens).toBeGreaterThanOrEqual(8789);
    });

    it("refuses a PR over the model's context window", async () => {
      const size = await modelWith(recorded, { contextWindow: 33_000 }).model.checkSize(
        smallFeatureInput,
      );
      if (size.ok) throw new Error("expected too-large");
      expect(size.error.kind).toBe("too-large");
    });
  });
});
