// Records a `delphi-code mcp` session: node src/adapters/delphi/fixtures/record.ts
// Writes session.jsonl next to this file: every line megareviewer sent and every line it got.
//
// Read-only: it calls `list` and `search`, as megareviewer does. What's kept is cut to the
// microservices-demo and supabase repositories, the home folder becomes /home/reviewer, and the
// server's instructions, which list every indexed repository, are left out.

import { writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { findDelphiCode, spawnDelphi } from "../delphi-child.ts";
import { createDelphiCodeSearch } from "../delphi-code-search.ts";

export const RECORDED_QUERY = "check whether the payment service authorised the order";

const KEPT = /^github\.com\/(microservices-demo|supabase)\//;
const home = homedir();

const redact = (value: unknown): unknown => {
  if (typeof value === "string") return value.replaceAll(home, "/home/reviewer");
  if (Array.isArray(value)) return value.map(redact);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, redact(inner)]));
};

/** A tool's JSON text, with only the kept repositories. */
const cutText = (text: string): string => {
  try {
    const data = JSON.parse(text) as Record<string, unknown>;
    const keep = (items: unknown) =>
      Array.isArray(items)
        ? items.filter((item) => KEPT.test(String((item as { key?: unknown }).key)))
        : items;
    return JSON.stringify(
      redact({
        ...data,
        ...("repos" in data ? { repos: keep(data.repos) } : {}),
        ...("results" in data ? { results: keep(data.results) } : {}),
        ...("projects" in data ? { projects: [] } : {}),
      }),
    );
  } catch {
    return text;
  }
};

const cut = (line: string): string => {
  const message = JSON.parse(line) as {
    result?: { instructions?: string; content?: { type: string; text: string }[] };
  };
  const result = message.result;
  if (result === undefined) return line;
  const {
    instructions: _,
    structuredContent: __,
    ...rest
  } = result as typeof result & {
    structuredContent?: unknown;
  };
  return JSON.stringify({
    ...message,
    result: {
      ...rest,
      ...(rest.content === undefined
        ? {}
        : { content: rest.content.map((part) => ({ ...part, text: cutText(part.text) })) }),
    },
  });
};

const lines: string[] = [];
const search = createDelphiCodeSearch({
  command: findDelphiCode(home, process.env.PATH) ?? "delphi-code",
  env: process.env,
  logger: { debug() {}, info() {}, warn() {}, error() {} },
  timeoutMs: 60_000,
  spawn(command, args, env) {
    const child = spawnDelphi(command, args, env);
    child.onLine((line) => lines.push(JSON.stringify({ received: JSON.parse(cut(line)) })));
    return {
      ...child,
      write(line) {
        lines.push(JSON.stringify({ sent: JSON.parse(line) }));
        child.write(line);
      },
    };
  },
});
const signal = new AbortController().signal;
await search.available(signal);
await search.search(RECORDED_QUERY, signal);
await search.search("", signal);
search.stop();
await writeFile(new URL("./session.jsonl", import.meta.url), `${lines.join("\n")}\n`);
