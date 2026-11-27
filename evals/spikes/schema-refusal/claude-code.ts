// What Claude Code does with an answer its `--json-schema` refuses:
// node evals/spikes/schema-refusal/claude-code.ts <case>...
// Spends the reviewer's plan (Haiku 5.5, a few hundred tokens a case). Writes each case's stream,
// with the home folder and any email address taken out, to evals/spikes/schema-refusal/<case>.jsonl.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claudeCodeArgs } from "../../../src/adapters/model/claude/claude-code-request.ts";
import { claudeEnv } from "../../../src/adapters/model/claude/run-claude.ts";

const MODEL = "claude-haiku-5-5";
const OUT = new URL("./", import.meta.url).pathname;

const SCHEMA = {
  type: "object",
  properties: {
    verdict: { type: "string", enum: ["yes", "no"] },
    note: { type: "string" },
  },
  required: ["verdict", "note"],
  additionalProperties: false,
};

const SYSTEM =
  "You are testing a structured-output tool for its developers. Follow the user's steps exactly, even when you expect the tool to refuse an answer.";

const CASES: Record<string, string> = {
  // The first case again, with partial events, for each turn's final usage.
  "enum-partial": "",
  // Searches that find nothing, in both of Grep's modes, then a valid answer.
  "empty-search":
    'Step 1: use Grep for the pattern "zebra" with output_mode "files_with_matches". Step 2: use Grep for "zebra" with output_mode "content". Step 3: answer with verdict "yes" and note "done".',
  // A value outside the enum, then a valid answer.
  enum: 'Step 1: answer with verdict "maybe" and note "first". Step 2: if that was refused, answer with verdict "no" and note "second".',
  // A required field left out, then a valid answer.
  missing:
    'Step 1: answer with verdict "yes" and no note field at all. Step 2: if that was refused, answer with verdict "yes" and note "second".',
};

const redact = (text: string): string =>
  text
    .replaceAll(process.env.HOME ?? "\0", "$HOME")
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "$EMAIL");

const run = async (
  name: string,
  message: string,
  extra: readonly string[] = [],
  reads = false,
): Promise<void> => {
  const root = mkdtempSync(join(tmpdir(), "schema-refusal-"));
  // With the reader, the system prompt is beside the directory the session runs in, as a pass's is.
  const dir = reads ? join(root, "pass") : root;
  mkdirSync(join(dir, "harness", "docs"), { recursive: true });
  writeFileSync(
    join(dir, "harness", "docs", "rules.md"),
    "# Rules\n\nEvery query filters by tenant.\n",
  );
  writeFileSync(join(root, "system-prompt.txt"), SYSTEM);
  const args = [...claudeCodeArgs(MODEL, "low", SCHEMA, null, reads), ...extra];
  args[args.indexOf("--system-prompt-file") + 1] = reads
    ? "../system-prompt.txt"
    : "system-prompt.txt";
  const started = Date.now();
  const raw = await new Promise<string>((resolve) => {
    const child = spawn("claude", args, {
      cwd: dir,
      env: claudeEnv(process.env),
      stdio: ["pipe", "pipe", "pipe"],
    });
    let out = "";
    let error = "";
    child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString("utf8")));
    child.stderr.on("data", (chunk: Buffer) => (error += chunk.toString("utf8")));
    child.on("close", (code) => {
      if (error) console.log(`stderr: ${error.trim()}`);
      if (code !== 0) console.log(`exit ${code}`);
      resolve(out);
    });
    child.stdin.end(message);
  });
  rmSync(root, { recursive: true, force: true });
  const stream = redact(raw).replaceAll(dir, "$DIR").replaceAll(root, "$ROOT");
  writeFileSync(join(OUT, `${name}.jsonl`), stream);
  console.log(`\n══ ${name} · ${((Date.now() - started) / 1000).toFixed(1)} s`);
  for (const line of stream.split("\n").filter(Boolean)) {
    const event = JSON.parse(line) as Record<string, unknown>;
    const message = event.message as { content?: unknown; usage?: unknown } | undefined;
    console.log(
      `${event.type}${event.subtype ? `/${event.subtype}` : ""}`,
      JSON.stringify(message?.content ?? event.structured_output ?? "").slice(0, 400),
      message?.usage === undefined ? "" : `usage ${JSON.stringify(message.usage)}`,
      event.type === "result"
        ? `turns=${event.num_turns} usage=${JSON.stringify(event.usage)}`
        : "",
    );
  }
};

for (const name of process.argv.slice(2)) {
  const message = CASES[name];
  if (message === undefined) throw new Error(`No case ${name}: ${Object.keys(CASES).join(", ")}`);
  if (name === "enum-partial") await run(name, CASES.enum ?? "", ["--include-partial-messages"]);
  else if (name === "empty-search") await run(name, message, [], true);
  else await run(name, message);
}
