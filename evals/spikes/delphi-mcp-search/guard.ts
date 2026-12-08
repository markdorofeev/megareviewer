// Question f's safety net: node guard.ts <delphi-code> <log.jsonl>
// Stands between Claude Code and `delphi-code mcp`, passing every message through unchanged but a
// `tools/call` of anything other than `search`, which it answers with an error and never forwards.
// So the check sees delphi-code's own tool list, and no tool that writes an index can run.
import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const [delphi, logPath] = process.argv.slice(2);
if (delphi === undefined || logPath === undefined) {
  throw new Error("usage: guard.ts <delphi-code> <log.jsonl>");
}
const log = (entry: Record<string, unknown>) =>
  appendFileSync(logPath, `${JSON.stringify({ at: Date.now(), ...entry })}\n`);

const child = spawn(delphi, ["mcp"], { stdio: ["pipe", "pipe", "pipe"] });
child.stderr.resume();
createInterface({ input: child.stdout }).on("line", (line) => {
  const message = JSON.parse(line) as { result?: { tools?: { name: string }[] } };
  if (message.result?.tools !== undefined) {
    log({ listed: message.result.tools.map((tool) => tool.name) });
  }
  process.stdout.write(`${line}\n`);
});

for await (const line of createInterface({ input: process.stdin })) {
  if (line.trim() === "") continue;
  const message = JSON.parse(line) as {
    id?: string | number;
    method?: string;
    params?: { name?: string; arguments?: { query?: string } };
  };
  log({ received: message });
  if (message.method === "tools/call" && message.params?.name !== "search") {
    log({ blocked: message.params });
    process.stdout.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: message.id,
        result: {
          content: [{ type: "text", text: "Blocked by the spike's guard." }],
          isError: true,
        },
      })}\n`,
    );
    continue;
  }
  if (message.method === "tools/call") {
    log({ query: message.params?.arguments?.query ?? "", ms: 0, kept: [], bytes: 0 });
  }
  child.stdin.write(`${line}\n`);
}
child.kill();
