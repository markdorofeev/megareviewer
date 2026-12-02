import { readFileSync } from "node:fs";
import type { ModelPass } from "../../../../domain/review/index.ts";
import type { RunCommandOptions } from "../../shared/run-command.ts";
import type { CodexRun, RunCodex } from "../run-codex.ts";
import synthetic from "./errors.synthetic.json" with { type: "json" };

export type RecordedRun =
  | ModelPass
  | "not-signed-in"
  | "command"
  | "mcp-call"
  | "agent-tool"
  | "api-key-rejected";

/** The steps pass's are synthetic, in the recorded passes' shape, until it's recorded. */
export const recordedLines = (name: RecordedRun): string[] =>
  readFileSync(
    new URL(`./${name === "steps" ? "steps.synthetic" : name}.jsonl`, import.meta.url),
    "utf8",
  )
    .split("\n")
    .filter((line) => line !== "");

export type SyntheticRun = keyof typeof synthetic;

export const syntheticLines = (name: SyntheticRun): string[] =>
  synthetic[name].map((event) => JSON.stringify(event));

export interface FakeRunCall {
  readonly args: readonly string[];
  readonly options: RunCommandOptions;
  readonly result: CodexRun;
}

type Answer = readonly string[] | Partial<CodexRun>;

const PASS = /^Task: (intent|findings|steps)\./m;

/**
 * Answers each run with the lines `answer` gives for its pass, read from the message on stdin of
 * the first command, feeding them to `onLine` and stopping as a killed process would; then each
 * command `next` gives, in the same way. Arguments that name files are given "/tmp/run".
 */
export const createFakeRunCodex = (
  answer: (pass: ModelPass | null, args: readonly string[], stdin: string) => Answer,
) => {
  const calls: FakeRunCall[] = [];
  const runOne = (
    pass: ModelPass | null,
    args: readonly string[],
    stdin: string,
    options: RunCommandOptions,
  ): CodexRun => {
    const answered = answer(pass, args, stdin);
    let result: CodexRun;
    if (Array.isArray(answered)) {
      const lines: string[] = [];
      let killed: CodexRun["killed"] = null;
      for (const line of answered as readonly string[]) {
        lines.push(line);
        if (options.onLine?.(line) === "stop") {
          killed = "rejected";
          break;
        }
      }
      result = { code: killed === null ? 0 : null, started: true, lines, stderr: "", killed };
    } else {
      result = { code: 0, started: true, lines: [], stderr: "", killed: null, ...answered };
    }
    calls.push({ args, options: { ...options, stdin }, result });
    return result;
  };
  const run: RunCodex = async (argsOf, options = {}) => {
    const args = typeof argsOf === "function" ? argsOf("/tmp/run") : argsOf;
    const stdin = options.stdin ?? "";
    const pass = ModelPassOf(PASS.exec(stdin)?.[1]);
    let result = runOne(pass, args, stdin, options);
    for (;;) {
      const next = await options.next?.(result);
      if (next === undefined || next === null) return result;
      result = runOne(pass, next.args("/tmp/run"), next.stdin, options);
    }
  };
  return { run, calls };
};

const ModelPassOf = (name: string | undefined): ModelPass | null =>
  name === "intent" || name === "findings" || name === "steps" ? name : null;
