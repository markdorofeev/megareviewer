// Question b, without a model: node speed.ts
// Starts server.ts in each mode as Claude Code would, and times the same queries through it.
import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { OUT, PR_REPOSITORY } from "./fixture.ts";

const SERVER = fileURLToPath(new URL("server.ts", import.meta.url));
const QUERIES = [
  "send a request to the payment service to authorise a payment",
  "payment authorise request",
  "read the authorised flag of a payment response",
  "POST /paymentAuth",
];

for (const mode of ["cli", "child"] as const) {
  const logPath = join(OUT, `speed-${mode}.jsonl`);
  rmSync(logPath, { force: true });
  const spawned = performance.now();
  const server = spawn(process.execPath, [SERVER, mode, PR_REPOSITORY, logPath], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const waiting = new Map<number, (message: { result?: unknown }) => void>();
  createInterface({ input: server.stdout }).on("line", (line) => {
    const message = JSON.parse(line) as { id: number; result?: unknown };
    waiting.get(message.id)?.(message);
  });
  let next = 0;
  const request = (method: string, params: unknown) =>
    new Promise<{ result?: unknown }>((resolve) => {
      next += 1;
      waiting.set(next, resolve);
      server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: next, method, params })}\n`);
    });
  await request("initialize", { protocolVersion: "2025-06-18", capabilities: {} });
  const initialized = performance.now() - spawned;
  await request("tools/list", {});
  const times: string[] = [];
  for (const query of QUERIES) {
    const asked = performance.now();
    const answer = (await request("tools/call", {
      name: "search_code",
      arguments: { query },
    })) as { result: { content: { text: string }[] } };
    const { results } = JSON.parse(answer.result.content[0]?.text ?? "{}") as {
      results: { repository: string; path: string }[];
    };
    times.push(
      `${((performance.now() - asked) / 1000).toFixed(2)} s  ${query}  → ${results
        .slice(0, 2)
        .map((hit) => `${hit.repository.split("/").at(-1)}:${hit.path.split("/").at(-1)}`)
        .join(", ")}`,
    );
  }
  server.stdin.end();
  console.log(`\n${mode}: initialize answered ${(initialized / 1000).toFixed(2)} s after spawn`);
  for (const line of times) console.log(`  ${line}`);
}
