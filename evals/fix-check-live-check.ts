// Live check of the fix check through one transport:
// node evals/fix-check-live-check.ts [claude-code|api|opencode|codex] [--model <id>]
// Spends the reviewer's plan or account: two threads of one round, as the server checks them, the
// first alone and the second once the first is answering, so the second reads the shared input
// from the cache where the transport has one. A fresh line in the description makes the input new.
// Prints each call's verdict, usage and time, and fails when, on a transport with a cache, the
// second call read less than the first wrote.

import Anthropic from "@anthropic-ai/sdk";
import {
  claudeCodeFixCheckWindow,
  claudeCodeStatus,
  claudeFixCheckWindow,
  codexFixCheckWindow,
  createClaudeCodeOneCall,
  createClaudeOneCall,
  createCodexOneCall,
  createOpencodeClient,
  createOpencodeOneCall,
  createOpencodeServer,
  createRunClaude,
  createRunCodex,
  createRunOpencode,
  type FixCheckWindow,
  fixCheckerOn,
  opencodeFixCheckWindow,
  opencodeStatus,
  type RunOneCall,
} from "../src/adapters/model/index.ts";
import type {
  CheckedThread,
  FixCheckInput,
  FixCheckOutput,
} from "../src/application/ports/index.ts";
import { fixCheckCases } from "./fix-check-cases.ts";
import { prepareFixCheck } from "./fix-check-score.ts";
import { quietLogger } from "./harness.ts";

const args = process.argv.slice(2);
const transport =
  args.find((arg) => !arg.startsWith("--") && args[args.indexOf(arg) - 1] !== "--model") ??
  "claude-code";
const modelArg = args.includes("--model") ? args[args.indexOf("--model") + 1] : undefined;
const logger = quietLogger((line) => console.error(line));

const setUp = async (): Promise<{
  run: RunOneCall;
  window: FixCheckWindow;
  cached: boolean;
  close: () => void;
}> => {
  switch (transport) {
    case "claude-code": {
      const run = createRunClaude();
      const status = await claudeCodeStatus(run);
      if (status.state !== "signed-in") throw new Error(`Claude Code is ${status.state}`);
      const model = modelArg ?? "claude-sonnet-5-5";
      return {
        run: createClaudeCodeOneCall({ run, billing: status.billing, model, logger }),
        window: claudeCodeFixCheckWindow(model),
        cached: true,
        close: () => {},
      };
    }
    case "api": {
      const model = modelArg ?? "claude-sonnet-5-5";
      return {
        run: createClaudeOneCall({ client: new Anthropic(), model, logger }),
        window: claudeFixCheckWindow(model),
        cached: true,
        close: () => {},
      };
    }
    case "codex": {
      const model = modelArg ?? "gpt-6-luna";
      return {
        run: createCodexOneCall({ run: createRunCodex(), billing: "plan", model, logger }),
        window: codexFixCheckWindow(null),
        cached: false,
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
      return {
        run: createOpencodeOneCall({
          client,
          providerID: offered.providerID,
          model: offered.id,
          variants: offered.variants,
          priced: offered.priced,
          logger,
        }),
        window: opencodeFixCheckWindow(offered.contextTokens),
        cached: true,
        close: () => controller.abort(),
      };
    }
    default:
      throw new Error(`No transport ${transport}`);
  }
};

const [first] = fixCheckCases;
if (first === undefined) throw new Error("No case");
const prepared = prepareFixCheck(first);
const input: FixCheckInput = {
  ...prepared.input,
  pullRequest: {
    ...prepared.input.pullRequest,
    description: `${prepared.input.pullRequest.description}\n\nRun ${Date.now()}.`,
  },
};
const second: CheckedThread = {
  ...prepared.checked,
  comments: [
    {
      author: "Riley Reviewer",
      reviewer: true,
      body: "Is the audit entry written when the gateway fails?",
    },
  ],
};

const { run, window, cached, close } = await setUp();
const checker = fixCheckerOn(run, window);
const show = (name: string, started: number, called: Awaited<ReturnType<typeof checker.check>>) => {
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (!called.ok) {
    console.log(`${name}: failed in ${seconds} s, ${called.error.message}`);
    return null;
  }
  const { answer, usage } = called.value;
  console.log(
    `${name}: ${answer.verdict} in ${seconds} s; ${usage.inputTokens} in, ${usage.cacheReadTokens} read, ` +
      `${usage.cacheWriteTokens} written, ${usage.outputTokens} out, $${(usage.costUsd ?? 0).toFixed(4)}\n  ${answer.reason}`,
  );
  return called.value;
};

try {
  const { promise: answering, resolve } = Promise.withResolvers<void>();
  const startedFirst = Date.now();
  const firstCall = checker
    .check(input, prepared.checked, { onAnswering: resolve })
    .then((called) => show("first thread", startedFirst, called));
  await Promise.race([answering, firstCall]);
  const startedSecond = Date.now();
  const [one, two] = await Promise.all([
    firstCall,
    checker.check(input, second).then((called) => show("second thread", startedSecond, called)),
  ]);
  const wrote = (one as FixCheckOutput | null)?.usage.cacheWriteTokens ?? 0;
  const read = (two as FixCheckOutput | null)?.usage.cacheReadTokens ?? 0;
  if (one === null || two === null) process.exitCode = 1;
  else if (cached && read < wrote * 0.9) {
    console.log(`The second thread read ${read} tokens from the cache; the first wrote ${wrote}.`);
    process.exitCode = 1;
  }
} finally {
  close();
}
