// Live check of asking about a point, through one transport, on small-feature:
// node evals/clarification-live-check.ts [claude-code|api|opencode|codex] [--model <id>] [--record]
// Spends the reviewer's plan or account: the intent and findings passes as a run makes them, then
// a question about the first finding, a follow-up with that exchange, and a question about another
// point, each a call of its own with the run's prefix. A fresh line in the description makes the
// run's prefix new, so what a question reads from the cache is what the run wrote. Prints each
// call's usage, time and answer, and fails when, on a transport with the cache, a question read
// less than the PR from it. --record writes Claude Code's first question to
// src/adapters/model/claude/fixtures/claude-code/clarification.jsonl, which the adapter's tests
// replay, keeping only the fields it reads.
// It lives here because only tests, the dev server and evals may use the test fixtures.

import { writeFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { createRunClaude, type RunClaude } from "../src/adapters/model/claude/run-claude.ts";
import {
  createClaudeAnalysisModel,
  createClaudeClarifier,
  createClaudeCodeAnalysisModel,
  createClaudeCodeClarifier,
  createCodexAnalysisModel,
  createCodexClarifier,
  createOpencodeAnalysisModel,
  createOpencodeClarifier,
  createOpencodeClient,
  createOpencodeServer,
  createRunCodex,
  createRunOpencode,
  opencodeStatus,
} from "../src/adapters/model/index.ts";
import type {
  AnalysisInput,
  AnalysisModel,
  ClarificationOutput,
  ClarifiedPoint,
  Clarifier,
  Logger,
} from "../src/application/ports/index.ts";
import { smallFeatureInput } from "../src/application/testing/index.ts";
import type { Exchange, FindingDraft, IntentDraft } from "../src/domain/review/index.ts";

const print = (text: string): void => {
  process.stdout.write(`${text}\n`);
};

const args = process.argv.slice(2);
const transport =
  args.find((arg) => !arg.startsWith("--") && args[args.indexOf(arg) - 1] !== "--model") ??
  "claude-code";
const modelArg = args.includes("--model") ? args[args.indexOf("--model") + 1] : undefined;
const record = args.includes("--record");

const logger: Logger = {
  debug: () => {},
  info: () => {},
  warn: (message, fields) => print(`warn: ${message} ${JSON.stringify(fields ?? {})}`),
  error: (message, fields) => print(`error: ${message} ${JSON.stringify(fields ?? {})}`),
};

/** Each Claude Code run's lines, to record the first question's. */
const lines: string[][] = [];
const recordingRun = (): RunClaude => {
  const run = createRunClaude();
  return async (runArgs, options = {}) => {
    const kept: string[] = [];
    lines.push(kept);
    return run(runArgs, {
      ...options,
      onLine: (line) => {
        kept.push(line);
        return options.onLine?.(line) ?? "continue";
      },
    });
  };
};

const setUp = async (): Promise<{
  model: AnalysisModel;
  clarifier: Clarifier;
  close: () => void;
}> => {
  switch (transport) {
    case "claude-code": {
      const run = recordingRun();
      const model = modelArg ?? "claude-sonnet-5-5";
      const common = { run, billing: "plan" as const, model, logger, managedMcpServers: null };
      return {
        model: createClaudeCodeAnalysisModel(common),
        clarifier: createClaudeCodeClarifier(common),
        close: () => {},
      };
    }
    case "api": {
      const client = new Anthropic();
      const model = modelArg ?? "claude-sonnet-5-5";
      return {
        model: createClaudeAnalysisModel({ client, model, logger }),
        clarifier: createClaudeClarifier({ client, model, logger }),
        close: () => {},
      };
    }
    case "codex": {
      const run = createRunCodex();
      const model = modelArg ?? "gpt-6-luna";
      const common = { run, billing: "plan" as const, model, logger };
      return {
        model: createCodexAnalysisModel(common),
        clarifier: createCodexClarifier(common),
        close: () => {},
      };
    }
    case "opencode": {
      const controller = new AbortController();
      const client = createOpencodeClient(createOpencodeServer({ signal: controller.signal }));
      const status = await opencodeStatus(createRunOpencode(), client);
      if (status.state !== "running") throw new Error(`opencode can't run: ${status.state}`);
      const wanted = modelArg ?? "anthropic/claude-sonnet-5-5";
      const offered = status.models.find((model) => `${model.providerID}/${model.id}` === wanted);
      if (offered === undefined) throw new Error(`opencode doesn't offer ${wanted}`);
      const common = {
        client,
        providerID: offered.providerID,
        model: offered.id,
        variants: offered.variants,
        priced: offered.priced,
        logger,
      };
      return {
        model: createOpencodeAnalysisModel({ ...common, contextTokens: offered.contextTokens }),
        clarifier: createOpencodeClarifier(common),
        close: () => controller.abort(),
      };
    }
    default:
      throw new Error(`No transport ${transport}`);
  }
};

const nonce = `Run ${Date.now()}-${Math.random().toString(36).slice(2)}.`;
const input: AnalysisInput = {
  ...smallFeatureInput,
  pullRequest: {
    ...smallFeatureInput.pullRequest,
    description: `${smallFeatureInput.pullRequest.description}\n\n${nonce}`,
  },
};
const pathOf = (hunkId: string): string =>
  input.files.find((file) => file.hunks.some((hunk) => hunk.id === hunkId))?.path ?? "?";

const findingPoint = (draft: FindingDraft): ClarifiedPoint => ({
  kind: "finding",
  title: draft.title,
  explanation: draft.explanation,
  type: draft.type,
  severity: draft.severity,
  path: pathOf(draft.lines.hunkId),
  side: draft.lines.side,
  startLine: draft.lines.startLine,
  line: draft.lines.line,
  suggestion: draft.suggestion,
  mismatch: null,
});

const otherPoint = (intent: IntentDraft, findings: readonly FindingDraft[]): ClarifiedPoint => {
  const second = findings[1];
  if (second !== undefined) return findingPoint(second);
  const mismatch = intent.mismatches[0];
  if (mismatch === undefined) throw new Error("No second point to ask about");
  return {
    kind: "mismatch",
    mismatchKind: mismatch.kind,
    description: mismatch.description,
    paths: [...new Set(mismatch.hunkIds.map(pathOf))],
  };
};

interface Measured {
  readonly name: string;
  readonly seconds: number;
  readonly usage: Omit<ClarificationOutput["usage"], "billing">;
  readonly answer: string;
}

const results: Measured[] = [];
const timed = async <T extends { readonly usage: Measured["usage"] }>(
  name: string,
  call: () => Promise<T>,
  answerOf: (value: T) => string,
): Promise<T> => {
  const began = Date.now();
  const value = await call();
  const measured = {
    name,
    seconds: (Date.now() - began) / 1000,
    usage: value.usage,
    answer: answerOf(value),
  };
  results.push(measured);
  const { cacheReadTokens, cacheWriteTokens, inputTokens, outputTokens, costUsd } = value.usage;
  print(
    `${name}: ${measured.seconds.toFixed(1)} s, read ${cacheReadTokens}, written ${cacheWriteTokens}, input ${inputTokens}, output ${outputTokens}, $${costUsd?.toFixed(4) ?? "?"}`,
  );
  return value;
};

const { model, clarifier, close } = await setUp();
const run = { tour: false, reads: false, search: false };
try {
  const intent = await timed(
    "intent pass",
    async () => {
      const result = await model.intent(input, { tour: run.tour });
      if (!result.ok) throw new Error(`intent: ${result.error.message}`);
      return { usage: result.value.usage, value: result.value.value };
    },
    () => "",
  );
  const findings = await timed(
    "findings pass",
    async () => {
      const result = await model.findings(input, { tour: run.tour });
      if (!result.ok) throw new Error(`findings: ${result.error.message}`);
      return { usage: result.value.usage, value: result.value.value };
    },
    () => "",
  );
  const first = findings.value[0];
  if (first === undefined) throw new Error("The findings pass found nothing to ask about");
  const ask = (name: string, point: ClarifiedPoint, earlier: Exchange[], question: string) =>
    timed(
      name,
      async () => {
        let parts = 0;
        const result = await clarifier.clarify(input, run, point, earlier, question, {
          onPartial: () => {
            parts += 1;
          },
        });
        if (!result.ok) throw new Error(`${name}: ${result.error.message}`);
        print(`  ${parts} partial answers`);
        return result.value;
      },
      (value: ClarificationOutput) => value.answer,
    );
  const question =
    "Isn't this already handled by the caller? Show me where it would actually break.";
  const answered = await ask("question", findingPoint(first), [], question);
  print(`  ${answered.answer}`);
  const followUp = await ask(
    "follow-up",
    findingPoint(first),
    [{ question, answer: answered.answer }],
    "OK, and what's the smallest change that fixes it?",
  );
  print(`  ${followUp.answer}`);
  const other = await ask(
    "another point",
    otherPoint(intent.value, findings.value),
    [],
    "Why does this matter for the people who use it?",
  );
  print(`  ${other.answer}`);

  if (record && transport === "claude-code") {
    // The intent's and the findings' runs come first.
    const kept = (lines[2] ?? []).flatMap((line): Record<string, unknown>[] => {
      const event = JSON.parse(line) as Record<string, unknown>;
      if (event.type === "system" && event.subtype === "init") {
        const { type, subtype, tools, mcp_servers, apiKeySource, claude_code_version } = event;
        return [{ type, subtype, tools, mcp_servers, apiKeySource, claude_code_version }];
      }
      if (event.type === "stream_event") return [{ type: event.type, event: event.event }];
      if (event.type === "result") {
        const { type, subtype, is_error, result, structured_output, stop_reason } = event;
        const { total_cost_usd, usage, num_turns } = event;
        return [
          {
            type,
            subtype,
            is_error,
            result,
            structured_output,
            stop_reason,
            total_cost_usd,
            usage,
            num_turns,
          },
        ];
      }
      if (event.type === "assistant") {
        const message = event.message as Record<string, unknown>;
        const { model: served, role, content, stop_reason, usage } = message;
        return [
          { type: event.type, message: { model: served, role, content, stop_reason, usage } },
        ];
      }
      return [];
    });
    const file = new URL(
      "../src/adapters/model/claude/fixtures/claude-code/clarification.jsonl",
      import.meta.url,
    );
    writeFileSync(file, `${kept.map((event) => JSON.stringify(event)).join("\n")}\n`);
    print(`Recorded ${kept.length} lines to ${file.pathname}`);
  }

  const questions = results.slice(2);
  const cached = transport !== "codex";
  if (cached && questions.some((call) => call.usage.cacheReadTokens < 4_000)) {
    print("FAIL: a question read less than the PR from the cache");
    process.exitCode = 1;
  }
} finally {
  close();
}
