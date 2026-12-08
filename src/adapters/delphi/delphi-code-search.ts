import { z } from "zod";
import type { CodeSearch, CodeSearchError, Logger } from "../../application/ports/index.ts";
import { RESULTS_PER_QUERY, SEARCH_TIMEOUT_MS, type SearchHit } from "../../domain/review/index.ts";
import { err, ok, type Result } from "../../domain/shared/index.ts";
import {
  type ChildExit,
  childEnv,
  type DelphiChild,
  type SpawnDelphi,
  spawnDelphi,
} from "./delphi-child.ts";

/** The tools megareviewer calls. delphi-code has others that write its index: none is ever sent. */
export const TOOLS_USED = ["search", "list"] as const;
type Tool = (typeof TOOLS_USED)[number];

/** A child that died is started once more; one that dies again leaves search off until a restart. */
const MAX_STARTS = 2;

/**
 * Sent once after a child's first list, and not waited for: delphi-code loads its embedding model at
 * the first search, about 5 s, which this pays while the run's intent pass runs.
 */
const WARM_UP = { query: "warm up the search", limit: 1 };

const PROTOCOL_VERSION = "2025-06-18";

const Response = z.object({
  id: z.number(),
  result: z.unknown().optional(),
  error: z.object({ message: z.string() }).optional(),
});

const ToolResult = z.object({
  content: z.array(z.object({ type: z.string(), text: z.string().optional() })),
  isError: z.boolean().optional(),
});

const Listed = z.object({
  repos: z.array(z.object({ key: z.string(), ready: z.boolean().optional() })),
});

const Found = z.object({
  results: z.array(
    z.object({
      key: z.string().min(1),
      path: z.string().min(1),
      start_line: z.number().int().positive(),
      end_line: z.number().int().positive(),
      text: z.string(),
    }),
  ),
});

export interface DelphiCodeSearchOptions {
  readonly command: string;
  /** Picked to the six the child is given. */
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly logger: Logger;
  /** Default: `spawnDelphi`. */
  readonly spawn?: SpawnDelphi;
  /** Default: SEARCH_TIMEOUT_MS, for a search, a list and the start alike. */
  readonly timeoutMs?: number;
}

export interface DelphiCodeSearch extends CodeSearch {
  /** Stops the child, if one runs. */
  stop(): void;
}

interface Running {
  readonly child: DelphiChild;
  readonly waiting: Map<number, (answer: Result<unknown, CodeSearchError>) => void>;
  /** Settles once the child said it's ready, or why it never will. */
  readonly ready: Promise<Result<void, CodeSearchError>>;
  warmed: boolean;
}

const fromExit = (exit: ChildExit): CodeSearchError =>
  exit.notInstalled
    ? { kind: "not-installed", message: "delphi-code isn't installed" }
    : { kind: "no-answer", message: exit.message };

const textOf = (result: unknown): Result<string, CodeSearchError> => {
  const parsed = ToolResult.safeParse(result);
  if (!parsed.success) return err({ kind: "no-answer", message: "delphi-code's answer isn't one" });
  const text = parsed.data.content.map((part) => part.text ?? "").join("");
  return parsed.data.isError === true ? err({ kind: "refused", message: text }) : ok(text);
};

const jsonOf = <T>(schema: z.ZodType<T>, text: string): Result<T, CodeSearchError> => {
  try {
    const parsed = schema.safeParse(JSON.parse(text));
    if (parsed.success) return ok(parsed.data);
  } catch {
    // Read as not an answer below.
  }
  return err({ kind: "no-answer", message: "delphi-code's answer isn't one megareviewer reads" });
};

/**
 * Code search through one `delphi-code mcp` child for the server's life, started by the first call
 * and spoken to in JSON-RPC lines on its pipes. It's sent `search` and `list` and nothing else.
 */
export const createDelphiCodeSearch = (options: DelphiCodeSearchOptions): DelphiCodeSearch => {
  const spawn = options.spawn ?? spawnDelphi;
  const timeoutMs = options.timeoutMs ?? SEARCH_TIMEOUT_MS;
  const { logger } = options;
  let running: Running | null = null;
  let starts = 0;
  let last: CodeSearchError | null = null;
  let next = 0;
  let stopping = false;

  const send = (into: Running, method: string, params: object) => {
    next += 1;
    const id = next;
    const answer = new Promise<Result<unknown, CodeSearchError>>((resolve) => {
      into.waiting.set(id, resolve);
    });
    into.child.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    return { id, answer };
  };

  /** The answer, or a timeout after which it's no longer waited for. */
  const within = (
    answer: Promise<Result<unknown, CodeSearchError>>,
    into: Running,
    id: number,
    signal?: AbortSignal,
  ): Promise<Result<unknown, CodeSearchError>> =>
    new Promise((resolve) => {
      const done = (result: Result<unknown, CodeSearchError>) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", aborted);
        into.waiting.delete(id);
        resolve(result);
      };
      const timer = setTimeout(
        () =>
          done(err({ kind: "timeout", message: `delphi-code took over ${timeoutMs / 1000} s` })),
        timeoutMs,
      );
      const aborted = () => done(err({ kind: "no-answer", message: "The run stopped" }));
      if (signal?.aborted === true) aborted();
      signal?.addEventListener("abort", aborted);
      void answer.then(done);
    });

  const start = (): Running => {
    starts += 1;
    const child = spawn(options.command, ["mcp"], childEnv(options.env));
    const waiting = new Map<number, (answer: Result<unknown, CodeSearchError>) => void>();
    const { promise: ready, resolve: settle } =
      Promise.withResolvers<Result<void, CodeSearchError>>();
    const into: Running = { child, waiting, ready, warmed: false };
    child.onLine((line) => {
      if (line.trim() === "") return;
      let message: unknown;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      const parsed = Response.safeParse(message);
      if (!parsed.success) return;
      const resolve = waiting.get(parsed.data.id);
      waiting.delete(parsed.data.id);
      resolve?.(
        parsed.data.error === undefined
          ? ok(parsed.data.result)
          : err({ kind: "refused", message: parsed.data.error.message }),
      );
    });
    child.onExit((exit) => {
      const error = fromExit(exit);
      last = error;
      if (running === into) running = null;
      settle(err(error));
      for (const resolve of waiting.values()) resolve(err(error));
      waiting.clear();
      if (exit.notInstalled || stopping) return;
      logger.warn("delphi-code stopped", { message: exit.message, starts });
    });
    const initialize = send(into, "initialize", {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "megareviewer", version: "1" },
    });
    void within(initialize.answer, into, initialize.id).then((answered) => {
      if (!answered.ok) {
        settle(answered);
        return;
      }
      child.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }));
      logger.debug("Started delphi-code", { starts });
      settle(ok(undefined));
    });
    return into;
  };

  const call = async (
    tool: Tool,
    args: object,
    signal: AbortSignal,
  ): Promise<Result<string, CodeSearchError>> => {
    if (running === null) {
      if (starts >= MAX_STARTS) {
        return err(last ?? { kind: "no-answer", message: "delphi-code stopped" });
      }
      running = start();
    }
    const into = running;
    const ready = await into.ready;
    if (!ready.ok) return ready;
    const { id, answer } = send(into, "tools/call", { name: tool, arguments: args });
    const answered = await within(answer, into, id, signal);
    return answered.ok ? textOf(answered.value) : answered;
  };

  return {
    async available(signal) {
      const text = await call("list", { indexed: true }, signal);
      if (!text.ok) return text;
      if (running !== null && !running.warmed) {
        running.warmed = true;
        void send(running, "tools/call", { name: "search", arguments: WARM_UP }).answer;
      }
      const listed = jsonOf(Listed, text.value);
      if (!listed.ok) return listed;
      return ok(listed.value.repos.filter((repo) => repo.ready !== false).map((repo) => repo.key));
    },

    async search(query, signal) {
      const text = await call("search", { query, limit: RESULTS_PER_QUERY }, signal);
      if (!text.ok) return text;
      const found = jsonOf(Found, text.value);
      if (!found.ok) return found;
      return ok(
        found.value.results.map(
          (hit): SearchHit => ({
            repository: hit.key,
            path: hit.path,
            fromLine: hit.start_line,
            toLine: Math.max(hit.start_line, hit.end_line),
            text: hit.text,
          }),
        ),
      );
    },

    stop() {
      stopping = true;
      running?.child.kill();
      running = null;
    },
  };
};
