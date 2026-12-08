import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";

/** The variables the child is given, so it finds its indexes and never sees the reviewer's tokens. */
export const CHILD_ENV = ["HOME", "PATH", "USER", "LOGNAME", "TMPDIR", "LANG"] as const;

export const childEnv = (
  env: Readonly<Record<string, string | undefined>>,
): Record<string, string> =>
  Object.fromEntries(
    CHILD_ENV.flatMap((name) => {
      const value = env[name];
      return value === undefined ? [] : [[name, value]];
    }),
  );

/** Where delphi-code is: where its installer puts it, else on the PATH; null when it's in neither. */
export const findDelphiCode = (
  home: string,
  path: string | undefined,
  exists: (file: string) => boolean = existsSync,
): string | null =>
  [join(home, ".local", "bin"), ...(path ?? "").split(delimiter).filter((dir) => dir !== "")]
    .map((dir) => join(dir, "delphi-code"))
    .find(exists) ?? null;

/** Why a child ended: it couldn't be started because it isn't there, or it stopped. */
export interface ChildExit {
  readonly notInstalled: boolean;
  readonly message: string;
}

/** A running `delphi-code mcp`, spoken to a line at a time. */
export interface DelphiChild {
  write(line: string): void;
  onLine(listener: (line: string) => void): void;
  /** Called once, when it ends or can't be started. */
  onExit(listener: (exit: ChildExit) => void): void;
  kill(): void;
}

export type SpawnDelphi = (
  command: string,
  args: readonly string[],
  env: Readonly<Record<string, string>>,
) => DelphiChild;

export const spawnDelphi: SpawnDelphi = (command, args, env) => {
  const child = spawn(command, [...args], { env: { ...env }, stdio: ["pipe", "pipe", "pipe"] });
  const lines: ((line: string) => void)[] = [];
  const exits: ((exit: ChildExit) => void)[] = [];
  let ended: ChildExit | null = null;
  const end = (exit: ChildExit) => {
    if (ended !== null) return;
    ended = exit;
    for (const listener of exits) listener(exit);
  };
  let buffer = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
      const line = buffer.slice(0, at);
      buffer = buffer.slice(at + 1);
      for (const listener of lines) listener(line);
    }
  });
  // Read so a chatty child never blocks on a full pipe.
  child.stderr.resume();
  child.stdin.on("error", () => {});
  child.on("error", (error: NodeJS.ErrnoException) =>
    end({ notInstalled: error.code === "ENOENT", message: error.message }),
  );
  child.on("exit", (code, signal) =>
    end({ notInstalled: false, message: `delphi-code exited (${signal ?? `code ${code}`})` }),
  );
  return {
    write(line) {
      if (ended === null) child.stdin.write(`${line}\n`);
    },
    onLine(listener) {
      lines.push(listener);
    },
    onExit(listener) {
      if (ended === null) exits.push(listener);
      else listener(ended);
    },
    kill() {
      child.kill();
    },
  };
};
