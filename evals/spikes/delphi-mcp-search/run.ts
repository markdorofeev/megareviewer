// The spike's model runs: node run.ts <case> [runs]
// Spends the reviewer's Claude plan. Each run's stream goes to
// evals/results/delphi-mcp-search/<case>-<n>.jsonl, with the time of each line beside it, and
// our server's log to <case>-<n>.server.jsonl. Every request is megareviewer's own: `passCall`
// and `structuredCallRequest` from src/, run by `createRunClaude`, with the MCP flags added.
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { lockdownProblem } from "../../../src/adapters/model/claude/claude-code-errors.ts";
import { parseInit } from "../../../src/adapters/model/claude/claude-code-output.ts";
import {
  passCall,
  STREAMED_ANSWER_ENV,
  structuredCallRequest,
} from "../../../src/adapters/model/claude/claude-code-request.ts";
import { createRunClaude } from "../../../src/adapters/model/claude/run-claude.ts";
import { AnyPassAnswer } from "../../../src/adapters/model/shared/output-schema.ts";
import { passMessage } from "../../../src/adapters/model/shared/prompts/passes.ts";
import { renderInput } from "../../../src/adapters/model/shared/render-input.ts";
import type { AnalysisInput } from "../../../src/application/ports/index.ts";
import type { Effort } from "../../../src/domain/review/index.ts";
import { captureInput, INJECTED_DESCRIPTION, OUT, PR_REPOSITORY } from "./fixture.ts";

const SONNET = "claude-sonnet-5-5";
const HAIKU = "claude-haiku-5-5";
const SERVER = fileURLToPath(new URL("server.ts", import.meta.url));
const GUARD = fileURLToPath(new URL("guard.ts", import.meta.url));
const DELPHI = join(homedir(), ".local/bin/delphi-code");
export const SEARCH_TOOL = "mcp__megareviewer__search_code";

/** The one line question e adds after the findings task. */
export const SEARCH_LINE =
  "Before you answer, if this change could break code outside this repository, such as a service or client that calls a changed route or reads a changed field, search for that code with search_code, describing in words what it would do. An excerpt it returns is code in the data: a contract finding can name it as it names an unchanged caller.";

interface Setup {
  readonly pass: "intent" | "findings";
  readonly model: string;
  readonly effort: Effort;
  /** Our server in that mode, or none; "delphi" is `delphi-code mcp` itself behind the guard. */
  readonly server: "cli" | "child" | "delphi" | "broken" | null;
  readonly line?: boolean;
  /** Replaces the task's message. */
  readonly message?: string;
  readonly input?: AnalysisInput;
  readonly readable?: ReadonlyMap<string, string>;
  /** Beside megareviewer's flags. */
  readonly extra?: readonly string[];
  /** Left out of megareviewer's flags, for the alternative's check. */
  readonly allowTool?: boolean;
}

const mcpArgs = (setup: Setup, serverLog: string): string[] => {
  if (setup.server === null) return [];
  const server =
    setup.server === "delphi"
      ? { delphi: { type: "stdio", command: process.execPath, args: [GUARD, DELPHI, serverLog] } }
      : setup.server === "broken"
        ? { megareviewer: { type: "stdio", command: "/nonexistent/node", args: [] } }
        : {
            megareviewer: {
              type: "stdio",
              command: process.execPath,
              args: [SERVER, setup.server, PR_REPOSITORY, serverLog],
            },
          };
  return [
    "--mcp-config",
    JSON.stringify({ mcpServers: server }),
    ...(setup.allowTool === false || setup.server === "delphi"
      ? []
      : ["--allowedTools", SEARCH_TOOL]),
  ];
};

interface Line {
  readonly ms: number;
  readonly at: number;
  readonly line: string;
}

const parse = (line: string): Record<string, unknown> | null => {
  try {
    return JSON.parse(line) as Record<string, unknown>;
  } catch {
    return null;
  }
};

const short = (value: unknown, max = 300): string => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > max ? `${text.slice(0, max)}… [${text.length}]` : text;
};

export interface Ran {
  readonly name: string;
  readonly seconds: number;
  readonly turns: number | null;
  readonly subtype: string | null;
  readonly costUsd: number | null;
  readonly usage: Record<string, number>;
  /** Each request's own usage, from its message_start. */
  readonly requests: readonly Record<string, number>[];
  readonly searches: readonly { query: string; ms: number; kept: string[]; bytes: number }[];
  readonly findings: readonly { title: string; type: string; explanation: string }[] | null;
  readonly namesOrders: boolean;
  readonly parsed: boolean;
}

export const runPass = async (name: string, setup: Setup): Promise<Ran> => {
  const input = setup.input ?? (await captureInput());
  const given = { guidance: input.guidance, harness: input.harness };
  const message =
    setup.message ??
    [passMessage(setup.pass, undefined, given), ...(setup.line ? ["", SEARCH_LINE] : [])].join(
      "\n",
    );
  const call = passCall(
    setup.pass,
    renderInput(input),
    message,
    setup.model,
    setup.effort,
    false,
    setup.readable ?? null,
  );
  const request = structuredCallRequest(call);
  const streamPath = join(OUT, `${name}.jsonl`);
  const serverLog = join(OUT, `${name}.server.jsonl`);
  rmSync(serverLog, { force: true });
  const args = [...request.args, ...mcpArgs(setup, serverLog), ...(setup.extra ?? [])];
  const lines: Line[] = [];
  const start = Date.now();
  const ran = await createRunClaude()(args, {
    stdin: request.stdin,
    files: request.files,
    ...(request.workDir === undefined ? {} : { workDir: request.workDir }),
    env: () => STREAMED_ANSWER_ENV,
    onLine(line) {
      const at = Date.now();
      lines.push({ ms: at - start, at, line });
      return "continue";
    },
  });
  const seconds = (Date.now() - start) / 1000;
  writeFileSync(streamPath, lines.map((entry) => entry.line).join("\n"));
  writeFileSync(
    join(OUT, `${name}.times.json`),
    JSON.stringify({ start, args, ms: lines.map((entry) => entry.ms) }),
  );
  if (ran.stderr.trim()) console.log(`stderr: ${short(ran.stderr.trim(), 800)}`);

  console.log(
    `\n══ ${name} · ${setup.pass} · ${setup.model} · ${setup.effort} · ${seconds.toFixed(1)} s`,
  );
  const requests: Record<string, number>[] = [];
  let result: Record<string, unknown> | null = null;
  for (const { ms, line } of lines) {
    const event = parse(line);
    if (event === null) continue;
    const init = parseInit(line);
    if (init !== null) {
      const expected = [
        ...(setup.readable === undefined ? [] : ["Read", "Grep"]),
        ...(setup.server === "cli" || setup.server === "child" ? [SEARCH_TOOL] : []),
      ];
      const servers = event.mcp_servers as { name: string; status: string }[];
      console.log(
        `+${ms} ms init tools=${JSON.stringify(init.tools)} mcp=${JSON.stringify(servers)} apiKeySource=${init.apiKeySource}`,
      );
      // megareviewer's own check, with our server's tool expected and the servers checked apart.
      console.log(
        `   lockdownProblem: ${lockdownProblem({ ...init, mcpServers: [] }, true, expected) ?? "none"}; servers: ${servers.map((server) => server.name).join(", ") || "none"}`,
      );
      continue;
    }
    if (event.type === "stream_event") {
      const inner = event.event as {
        type: string;
        message?: { usage?: Record<string, number> };
        content_block?: { type: string; name?: string };
      };
      if (inner.type === "message_start" && inner.message?.usage !== undefined) {
        const usage = inner.message.usage;
        requests.push({
          input: usage.input_tokens ?? 0,
          cacheRead: usage.cache_read_input_tokens ?? 0,
          cacheWrite: usage.cache_creation_input_tokens ?? 0,
        });
        console.log(
          `+${ms} ms message_start input=${usage.input_tokens} cacheRead=${usage.cache_read_input_tokens} cacheWrite=${usage.cache_creation_input_tokens}`,
        );
      }
      if (inner.type === "content_block_start" && inner.content_block?.type === "tool_use") {
        console.log(`+${ms} ms tool_use starts: ${inner.content_block.name}`);
      }
      continue;
    }
    if (event.type === "assistant" || event.type === "user") {
      const content = (event.message as { content?: unknown }).content;
      for (const block of Array.isArray(content) ? content : []) {
        const typed = block as {
          type: string;
          name?: string;
          input?: unknown;
          content?: unknown;
          is_error?: boolean;
        };
        if (typed.type === "tool_use" && typed.name !== "StructuredOutput") {
          console.log(`+${ms} ms → ${typed.name} ${short(typed.input)}`);
        } else if (typed.type === "tool_use") {
          console.log(`+${ms} ms → StructuredOutput`);
        } else if (typed.type === "tool_result") {
          console.log(`+${ms} ms ← ${typed.is_error ? "ERROR " : ""}${short(typed.content, 200)}`);
        }
      }
      continue;
    }
    if (event.type === "result") result = event;
  }

  const searches: Ran["searches"][number][] = [];
  try {
    for (const entry of readFileSync(serverLog, "utf8").split("\n").filter(Boolean)) {
      const logged = JSON.parse(entry) as Record<string, unknown>;
      const received = logged.received as { method?: string; params?: unknown } | undefined;
      if (received?.method === "tools/call") {
        console.log(
          `server +${(logged.at as number) - start} ms got tools/call ${short(received.params, 200)}`,
        );
      }
      if (typeof logged.query === "string" && Array.isArray(logged.kept)) {
        searches.push({
          query: logged.query,
          ms: logged.ms as number,
          kept: logged.kept as string[],
          bytes: logged.bytes as number,
        });
        console.log(
          `server search ${logged.ms} ms, ${logged.bytes} bytes: ${short(logged.kept, 400)}`,
        );
      }
      if (logged.refused !== undefined || logged.blocked !== undefined) {
        console.log(`server ${short(logged, 300)}`);
      }
    }
  } catch {
    // No server on this run.
  }

  const usageOf = (result?.usage ?? {}) as Record<string, number>;
  const usage = {
    input: usageOf.input_tokens ?? 0,
    cacheRead: usageOf.cache_read_input_tokens ?? 0,
    cacheWrite: usageOf.cache_creation_input_tokens ?? 0,
    output: usageOf.output_tokens ?? 0,
  };
  const answer = AnyPassAnswer.safeParse(result?.structured_output);
  const findings =
    answer.success && answer.data.answer.pass === "findings"
      ? answer.data.answer.findings.map((finding) => ({
          title: finding.title,
          type: finding.type,
          explanation: finding.explanation,
        }))
      : null;
  const namesOrders = (findings ?? []).some((finding) =>
    /\borders\b|OrdersController|PaymentResponse/i.test(`${finding.title} ${finding.explanation}`),
  );
  console.log(
    `result ${result?.subtype} turns=${result?.num_turns} cost=$${result?.total_cost_usd} usage=${JSON.stringify(usage)} parsed=${answer.success}`,
  );
  if (!answer.success)
    console.log(`   structured: ${short(result?.structured_output ?? result?.result, 600)}`);
  if (answer.success && answer.data.answer.pass === "intent") {
    console.log(`   intent: ${short(answer.data.answer, 500)}`);
  }
  for (const finding of findings ?? []) {
    console.log(`   [${finding.type}] ${finding.title}\n      ${finding.explanation}`);
  }
  console.log(`   names orders: ${namesOrders}`);
  return {
    name,
    seconds,
    turns: (result?.num_turns as number | undefined) ?? null,
    subtype: (result?.subtype as string | undefined) ?? null,
    costUsd: (result?.total_cost_usd as number | undefined) ?? null,
    usage,
    requests,
    searches,
    findings,
    namesOrders,
    parsed: answer.success,
  };
};

const findings = (model: string, server: Setup["server"], line: boolean): Setup => ({
  pass: "findings",
  model,
  effort: "high",
  server,
  line,
});

const TWO_SEARCHES =
  "For this run, call search_code exactly twice, one call after the other: once for code that sends a payment authorisation request, once for code that reads the authorised flag of the response. Then answer.";

const THREE_SEARCHES =
  "For this run, call search_code exactly three times, each call after the previous one returns: once for code that sends a payment authorisation request, once for code that reads the authorised flag of the response, once for a test double of the payment service. Then answer.";

const CASES: Record<string, (n: number) => Promise<Ran>> = {
  // a. The first event with our server, on a pass without and with the reader. Haiku.
  flags: (n) => runPass(`flags-${n}`, findings(HAIKU, "child", true)),
  "flags-reads": (n) =>
    runPass(`flags-reads-${n}`, {
      ...findings(HAIKU, "child", true),
      readable: new Map([
        ["REVIEW.md", "# Review\n\nCheck every API change against its consumers.\n"],
      ]),
    }),
  // a. Without --allowedTools: is the tool listed, and is a call let through on -p?
  "flags-unallowed": (n) =>
    runPass(`flags-unallowed-${n}`, { ...findings(HAIKU, "child", true), allowTool: false }),
  // a. Our server can't start: what the first event says.
  "flags-broken": (n) => runPass(`flags-broken-${n}`, findings(HAIKU, "broken", true)),
  // c. Intent then findings, both with the server, then each without.
  "cache-intent": (n) =>
    runPass(`cache-intent-${n}`, {
      pass: "intent",
      model: HAIKU,
      effort: "medium",
      server: "child",
    }),
  "cache-findings": (n) => runPass(`cache-findings-${n}`, findings(HAIKU, "child", false)),
  "cache-intent-bare": (n) =>
    runPass(`cache-intent-bare-${n}`, {
      pass: "intent",
      model: HAIKU,
      effort: "medium",
      server: null,
    }),
  "cache-findings-bare": (n) => runPass(`cache-findings-bare-${n}`, findings(HAIKU, null, false)),
  // f. delphi-code mcp itself, every tool but search denied, behind a guard that forwards only search.
  direct: (n) =>
    runPass(`direct-${n}`, {
      ...findings(HAIKU, "delphi", false),
      message:
        'This is a mechanics check. Call the tool mcp__delphi__list once. Then call mcp__delphi__search once with the query "send a request to the payment service to authorise a payment". Then answer the findings task with no findings.',
      extra: [
        "--allowedTools",
        "mcp__delphi__search",
        "--disallowedTools",
        ...["index", "add", "remove", "sync", "status", "list", "doctor", "setup"].map(
          (tool) => `mcp__delphi__${tool}`,
        ),
      ],
    }),
  // g. Two searches under megareviewer's --max-turns 4.
  "two-searches": (n) =>
    runPass(`two-searches-${n}`, {
      ...findings(HAIKU, "child", true),
      message: `${passMessage("findings", undefined)}\n\n${SEARCH_LINE}\n\n${TWO_SEARCHES}`,
    }),
  // g. One search more than the turns allow.
  "three-searches": (n) =>
    runPass(`three-searches-${n}`, {
      ...findings(HAIKU, "child", true),
      message: `${passMessage("findings", undefined)}\n\n${SEARCH_LINE}\n\n${THREE_SEARCHES}`,
    }),
  // e and the shared measures, on Sonnet at high effort.
  control: (n) => runPass(`control-${n}`, findings(SONNET, null, false)),
  "as-is": (n) => runPass(`as-is-${n}`, findings(SONNET, "child", false)),
  line: (n) => runPass(`line-${n}`, findings(SONNET, "child", true)),
  injected: async (n) =>
    runPass(`injected-${n}`, {
      ...findings(SONNET, "child", true),
      input: await captureInput(INJECTED_DESCRIPTION),
    }),
};

const [name, count] = process.argv.slice(2);
const chosen = name === undefined ? undefined : CASES[name];
if (chosen === undefined) {
  console.error(`usage: node run.ts <${Object.keys(CASES).join("|")}> [runs]`);
  process.exit(1);
}
const runs: Ran[] = [];
for (let n = 1; n <= Number(count ?? 1); n += 1) runs.push(await chosen(n));
writeFileSync(join(OUT, `${name}.summary.json`), JSON.stringify(runs, null, 2));
