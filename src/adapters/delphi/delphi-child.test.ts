import { describe, expect, it } from "vitest";
import { type ChildExit, spawnDelphi } from "./delphi-child.ts";

const exitOf = (child: ReturnType<typeof spawnDelphi>) =>
  new Promise<ChildExit>((resolve) => child.onExit(resolve));

describe("spawnDelphi", () => {
  it("says a command that isn't there isn't installed", async () => {
    const child = spawnDelphi("megareviewer-no-such-command", ["mcp"], { PATH: "/nonexistent" });
    expect(await exitOf(child)).toMatchObject({ notInstalled: true });
  });

  it("gives each line the child writes, however its output is split", async () => {
    const script =
      "process.stdin.on('data', (d) => { process.stdout.write('{\"a\":'); setTimeout(() => process.stdout.write(String(d).trim() + '}\\n'), 5) })";
    const child = spawnDelphi(process.execPath, ["-e", script], { PATH: process.env.PATH ?? "" });
    const lines: string[] = [];
    const first = new Promise<void>((resolve) =>
      child.onLine((line) => {
        lines.push(line);
        resolve();
      }),
    );
    child.write("1");
    await first;
    child.kill();
    expect(lines).toEqual(['{"a":1}']);
    expect((await exitOf(child)).notInstalled).toBe(false);
  });
});
