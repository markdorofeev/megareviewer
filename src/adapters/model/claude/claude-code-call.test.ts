import { describe, expect, it } from "vitest";
import type { Transcript } from "../../../domain/review/index.ts";
import { runStructuredCall } from "./claude-code-call.ts";
import { SYSTEM_PROMPT_FILE } from "./claude-code-request.ts";
import {
  createFakeRunClaude,
  recordedLines,
  type SyntheticRun,
  syntheticLines,
} from "./fixtures/fake-run-claude.ts";
import { costUsd, HIGHEST_PRICE, PRICES } from "./pricing.ts";
import type { ClaudeRun } from "./run-claude.ts";

const call = {
  model: "claude-opus-5-5",
  effort: "medium",
  systemPrompt: "Grade this.\n\n<pull_request_data>…</pull_request_data>",
  schema: { type: "object", properties: { ok: { type: "boolean" } } },
  message: "The items to grade",
  onPlan: true,
} as const;

const flag = (args: readonly string[], name: string) => args[args.indexOf(name) + 1];

describe("runStructuredCall", () => {
  it("runs the given model, effort and schema, the prompt in the file and the message on stdin", async () => {
    const fake = createFakeRunClaude(() => recordedLines("intent"));
    const answered = await runStructuredCall(fake.run, call);
    if (!answered.ok) throw new Error(answered.error.message);
    const [made] = fake.calls;
    expect(flag(made?.args ?? [], "--model")).toBe("claude-opus-5-5");
    expect(flag(made?.args ?? [], "--effort")).toBe("medium");
    expect(JSON.parse(flag(made?.args ?? [], "--json-schema") ?? "")).toEqual(call.schema);
    expect(flag(made?.args ?? [], "--tools")).toBe("");
    expect(made?.options.files?.[SYSTEM_PROMPT_FILE]).toBe(call.systemPrompt);
    expect(made?.options.stdin).toBe(call.message);
    expect(answered.value).toMatchObject({
      answer: { answer: { pass: "intent" } },
      version: "2.1.303",
      models: ["claude-haiku-5-5"],
    });
  });

  it("names the model the session started on first", async () => {
    const [init = "", ...rest] = recordedLines("intent");
    const fake = createFakeRunClaude(() => [
      JSON.stringify({ ...JSON.parse(init), model: "claude-opus-5-5" }),
      ...rest,
    ]);
    const answered = await runStructuredCall(fake.run, call);
    if (!answered.ok) throw new Error(answered.error.message);
    expect(answered.value.models).toEqual(["claude-opus-5-5", "claude-haiku-5-5"]);
  });

  it.each<SyntheticRun>(["tools", "mcp-server", "api-key"])(
    "stops a session with %s before it answers",
    async (name) => {
      const fake = createFakeRunClaude(() => [
        ...syntheticLines(name),
        ...recordedLines("intent").slice(1),
      ]);
      const answered = await runStructuredCall(fake.run, call);
      expect(fake.calls[0]?.result.killed).toBe("rejected");
      if (answered.ok) throw new Error("expected the call to fail");
      expect(answered.error.message).toMatch(/wasn't locked down/);
    },
  );

  it("tells the answer so far as its chunks come, and each new answer from nothing", async () => {
    const fake = createFakeRunClaude(() => recordedLines("findings-streamed"));
    const seen: string[] = [];
    const answered = await runStructuredCall(fake.run, {
      ...call,
      onPartial: (text) => seen.push(text),
    });
    if (!answered.ok) throw new Error(answered.error.message);
    expect(seen[0]).toBe("");
    expect(seen.length).toBe(104);
    expect(JSON.parse(seen.at(-1) ?? "")).toEqual(answered.value.answer);
    for (const [at, text] of seen.entries()) {
      if (at > 0) expect(text.startsWith(seen[at - 1] ?? "")).toBe(true);
    }

    const again = createFakeRunClaude(() => recordedLines("refused-partial"));
    const refused: string[] = [];
    await runStructuredCall(again.run, { ...call, onPartial: (text) => refused.push(text) });
    expect(refused.filter((text) => text === "")).toHaveLength(2);
    expect(refused.at(-1)).toBe('{"verdict": "no", "note": "second"}');
  });

  // The spike's streams (evals/spikes/schema-refusal/), replayed through the same lockdown.
  it("reads an answer Claude Code refused once, and what the session did, as the spike saw it", async () => {
    const lines = recordedLines("refused");
    const fake = createFakeRunClaude(() => ({ lines, times: lines.map((_, at) => at * 100) }));
    const answered = await runStructuredCall(fake.run, call);
    expect(fake.calls[0]?.result.killed).toBeNull();
    if (!answered.ok) throw new Error(answered.error.message);
    expect(answered.value.answer).toEqual({ verdict: "no", note: "second" });
    expect(answered.value.session.log.map(({ kind, at }) => `${kind} ${at}`)).toEqual([
      "request 300",
      "thought 300",
      "tool 400",
      "request 700",
      "wrote 700",
      "tool 800",
    ]);
    expect(answered.value.session).toMatchObject({
      turns: 2,
      refusals: ['It didn\'t match the answer\'s schema: verdict must be one of "yes", "no"'],
      emptySearches: [],
      stopped: false,
    });
  });

  it("stops a session whose refused answer the caller's checks take, and prices its turn", async () => {
    const fake = createFakeRunClaude(() => recordedLines("refused-partial"));
    const answered = await runStructuredCall(fake.run, {
      ...call,
      model: "claude-haiku-5-5",
      takes: () => true,
    });
    expect(fake.calls[0]?.result.killed).toBe("rejected");
    if (!answered.ok) throw new Error(answered.error.message);
    const tokens = {
      inputTokens: 2,
      cacheReadTokens: 826,
      cacheWriteTokens: 363,
      outputTokens: 171,
    };
    expect(answered.value.answer).toEqual({ verdict: "maybe", note: "first" });
    expect(answered.value.result).toMatchObject({
      ...tokens,
      costUsd: costUsd(PRICES["claude-haiku-5-5"] ?? HIGHEST_PRICE, tokens),
    });
    expect(answered.value.session).toMatchObject({ turns: 1, stopped: true });
    expect(answered.value.session.refusals).toHaveLength(1);
    expect(answered.value.version).toBe("2.1.303");
  });

  it.each([
    ["the checks refuse it too", "refused-partial", false],
    ["the stream has no turn's usage", "refused", true],
  ] as const)("lets a refused session answer again when %s", async (_, name, takes) => {
    const fake = createFakeRunClaude(() => recordedLines(name));
    const answered = await runStructuredCall(fake.run, { ...call, takes: () => takes });
    expect(fake.calls[0]?.result.killed).toBeNull();
    if (!answered.ok) throw new Error(answered.error.message);
    expect(answered.value.answer).toEqual({ verdict: "no", note: "second" });
    expect(answered.value.session.stopped).toBe(false);
  });

  it("still stops the spike's refused session when it has a tool it shouldn't", async () => {
    const [init = "", ...rest] = recordedLines("refused");
    const tooled = JSON.stringify({ ...JSON.parse(init), tools: ["StructuredOutput", "Bash"] });
    const fake = createFakeRunClaude(() => [tooled, ...rest]);
    const answered = await runStructuredCall(fake.run, { ...call, takes: () => true });
    expect(fake.calls[0]?.result.killed).toBe("rejected");
    expect(answered.ok).toBe(false);
  });

  it("says the answer has begun at the response's start, before its first message", async () => {
    const seen: string[] = [];
    const fake = createFakeRunClaude(() => recordedLines("refused-partial"));
    const run: typeof fake.run = (args, options = {}) =>
      fake.run(args, {
        ...options,
        onLine(line) {
          seen.push(line);
          return options.onLine?.(line) ?? "continue";
        },
      });
    let at = -1;
    const answered = await runStructuredCall(run, {
      ...call,
      onAnswering: () => {
        at = seen.length - 1;
      },
    });
    expect(answered.ok).toBe(true);
    expect(seen[at]).toMatch(/^\{"type":"stream_event","event":\{"type":"message_start"/);
    expect(seen.slice(0, at).some((line) => line.startsWith('{"type":"assistant"'))).toBe(false);
    expect(flag(fake.calls[0]?.args ?? [], "--include-partial-messages")).toBeUndefined();
    expect(fake.calls[0]?.args).toContain("--include-partial-messages");
  });

  it("still says it at the first message on a stream without partial events", async () => {
    let answering = 0;
    const fake = createFakeRunClaude(() => recordedLines("intent"));
    await runStructuredCall(fake.run, { ...call, onAnswering: () => (answering += 1) });
    expect(answering).toBe(1);
  });

  it("fails an answer without the session's first event", async () => {
    const fake = createFakeRunClaude(() => recordedLines("intent").slice(1));
    const answered = await runStructuredCall(fake.run, call);
    if (answered.ok) throw new Error("expected the call to fail");
    expect(answered.error.message).toMatch(/no session/);
  });

  describe("its transcript", () => {
    const transcriptsOf = async (lines: readonly string[] | Partial<ClaudeRun>, takes = false) => {
      const transcripts: Transcript[] = [];
      const fake = createFakeRunClaude(() => lines);
      const answered = await runStructuredCall(fake.run, {
        ...call,
        takes: () => takes,
        onTranscript: (transcript) => transcripts.push(transcript),
      });
      return { answered, transcripts };
    };

    it("is told once, with what was sent and the whole session, when the call answers", async () => {
      const { answered, transcripts } = await transcriptsOf(recordedLines("intent"));
      expect(answered.ok).toBe(true);
      expect(transcripts).toHaveLength(1);
      expect(transcripts[0]?.transport).toBe("Claude Code 2.1.303");
      expect(transcripts[0]?.entries.slice(0, 2)).toEqual([
        { kind: "system", text: call.systemPrompt },
        { kind: "user", text: call.message },
      ]);
      expect(transcripts[0]?.entries.at(-1)).toMatchObject({ label: "Result" });
    });

    it("is told once when the call fails", async () => {
      const { answered, transcripts } = await transcriptsOf(syntheticLines("overloaded"));
      expect(answered.ok).toBe(false);
      expect(transcripts).toHaveLength(1);
      expect(transcripts[0]?.entries).toContainEqual({
        kind: "transport",
        label: "Error",
        text: "server_error: API Error: 529 Overloaded",
      });
    });

    it.each<[string, readonly string[], boolean, string]>([
      [
        "a session that isn't locked down",
        [...syntheticLines("tools"), ...recordedLines("intent").slice(1)],
        false,
        "megareviewer stopped it: its session wasn't locked down: it had tools: Bash.",
      ],
      [
        "an answer Claude Code refused that the checks take",
        recordedLines("refused-partial"),
        true,
        "megareviewer stopped it: Claude Code refused an answer that megareviewer's own checks take, so that's the answer.",
      ],
    ])("says what happened up to the stop of %s", async (_, lines, takes, stopped) => {
      const { transcripts } = await transcriptsOf(lines, takes);
      expect(transcripts).toHaveLength(1);
      expect(transcripts[0]?.entries.at(-1)).toEqual({
        kind: "transport",
        label: "Stopped",
        text: stopped,
      });
    });

    it("isn't told when Claude Code couldn't be started, since nothing was sent", async () => {
      const { answered, transcripts } = await transcriptsOf({ started: false, code: null });
      expect(answered.ok).toBe(false);
      expect(transcripts).toEqual([]);
    });
  });

  describe("with something to read", () => {
    const reading = {
      ...call,
      readable: new Map([
        ["harness/CLAUDE.md", "# Shop"],
        ["harness/docs/rules.md", "# Rules"],
        ["harness/docs/plan.md", "# Plan"],
      ]),
    };

    it("writes the files beside where the session runs, with the prompt out of its reach", async () => {
      const fake = createFakeRunClaude(() => recordedLines("reads"));
      const answered = await runStructuredCall(fake.run, reading);
      if (!answered.ok) throw new Error(answered.error.message);
      const [made] = fake.calls;
      expect(flag(made?.args ?? [], "--tools")).toBe("Read Grep");
      expect(made?.args).toContain("--restricted");
      expect(flag(made?.args ?? [], "--max-turns")).toBe("10");
      expect(flag(made?.args ?? [], "--system-prompt-file")).toBe("../system.txt");
      expect(made?.options.workDir).toBe("work");
      expect(made?.options.files).toEqual({
        "system.txt": call.systemPrompt,
        "work/harness/CLAUDE.md": "# Shop",
        "work/harness/docs/rules.md": "# Rules",
        "work/harness/docs/plan.md": "# Plan",
      });
      expect(answered.value.reads).toHaveLength(7);
    });

    it("records the spike's searches that found nothing, inside its directory", async () => {
      const fake = createFakeRunClaude(() => recordedLines("empty-search"));
      const answered = await runStructuredCall(fake.run, reading);
      expect(fake.calls[0]?.result.killed).toBeNull();
      if (!answered.ok) throw new Error(answered.error.message);
      expect(answered.value.session).toMatchObject({
        turns: 3,
        refusals: [],
        emptySearches: [
          { pattern: "zebra", path: "." },
          { pattern: "zebra", path: "." },
        ],
        stopped: false,
      });
    });

    it("stops a read outside its directory among partial events, as without them", async () => {
      const partial = (line: string) =>
        line.startsWith('{"type":"assistant"')
          ? [
              JSON.stringify({ type: "stream_event", event: { type: "message_start" } }),
              JSON.stringify({ type: "stream_event", event: { type: "content_block_delta" } }),
              line,
            ]
          : [line];
      const fake = createFakeRunClaude(() => recordedLines("read-outside").flatMap(partial));
      const answered = await runStructuredCall(fake.run, reading);
      expect(fake.calls[0]?.result.killed).toBe("rejected");
      expect(answered).toMatchObject({ ok: false, error: { kind: "reader" } });
    });

    it("stops a session on a read outside its directory, before its answer, and says what it read", async () => {
      const fake = createFakeRunClaude(() => recordedLines("read-outside"));
      const answered = await runStructuredCall(fake.run, reading);
      expect(fake.calls[0]?.result.killed).toBe("rejected");
      expect(answered).toMatchObject({
        ok: false,
        error: {
          kind: "reader",
          message:
            "The pass was stopped: it tried to read /outside/canary.md, which isn't one of the harness's files.",
          reads: [
            { path: "harness/docs/plan.md", outcome: "read" },
            { path: "/outside/canary.md", outcome: "refused" },
          ],
        },
      });
    });

    it.each([
      ["without its read tools", () => recordedLines("intent"), /no Read tool/],
      ["with a tool beside them", () => [...syntheticLines("tools")], /had tools/],
      ["with an MCP server", () => [...syntheticLines("mcp-server")], /no Read tool|MCP servers/],
    ])("fails the reading of a session %s, which is tried again without", async (_, lines, why) => {
      const answered = await runStructuredCall(createFakeRunClaude(lines).run, reading);
      if (answered.ok) throw new Error("expected the call to fail");
      expect(answered.error.kind).toBe("reader");
      expect(answered.error.message).toMatch(why);
    });

    const ending = (result: object): string[] => [
      ...recordedLines("reads").slice(0, -1),
      JSON.stringify({
        type: "result",
        is_error: true,
        total_cost_usd: 0.01,
        usage: { input_tokens: 1, output_tokens: 1 },
        ...result,
      }),
    ];

    it.each([
      ["that runs out of rounds", { subtype: "error_max_turns" }, /used up its rounds/],
      [
        "whose reads don't fit the window",
        { subtype: "error", result: "Prompt is too long" },
        /didn't fit/,
      ],
    ])("fails the reading of a session %s", async (_, result, why) => {
      const answered = await runStructuredCall(
        createFakeRunClaude(() => ending(result)).run,
        reading,
      );
      if (answered.ok) throw new Error("expected the call to fail");
      expect(answered.error.kind).toBe("reader");
      expect(answered.error.message).toMatch(why);
      expect(answered.error.reads).toHaveLength(7);
    });

    it("keeps any other failure what it is, with what was read", async () => {
      const answered = await runStructuredCall(
        createFakeRunClaude(() => ending({ api_error_status: 529, result: "Overloaded" })).run,
        reading,
      );
      expect(answered).toMatchObject({ ok: false, error: { kind: "overloaded" } });
      expect(!answered.ok && answered.error.reads).toHaveLength(7);
    });

    it("fails the reading when the files can't be written, and throws without any to write", async () => {
      const failing = async () => {
        throw new Error("EEXIST: file already exists");
      };
      expect(await runStructuredCall(failing, reading)).toEqual({
        ok: false,
        error: {
          kind: "reader",
          message: "The harness's files couldn't be written: EEXIST: file already exists",
        },
      });
      await expect(runStructuredCall(failing, call)).rejects.toThrow("EEXIST");
    });

    it("has neither the tools nor the reads without any", async () => {
      const fake = createFakeRunClaude(() => recordedLines("intent"));
      const answered = await runStructuredCall(fake.run, { ...call, readable: null });
      expect(flag(fake.calls[0]?.args ?? [], "--max-turns")).toBe("4");
      expect(fake.calls[0]?.args).not.toContain("--restricted");
      expect(fake.calls[0]?.options.workDir).toBeUndefined();
      expect(answered.ok && answered.value.reads).toEqual([]);
    });
  });
});
