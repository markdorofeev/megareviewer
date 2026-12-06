import { spawn } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";

export interface CommandRun {
  /** null when the process was killed or couldn't be started. */
  readonly code: number | null;
  /** false when the command couldn't be started, such as when it isn't installed. */
  readonly started: boolean;
  readonly lines: readonly string[];
  /** When each line came, in ms from the process's start; absent on a run that wasn't timed. */
  readonly times?: readonly number[];
  readonly stderr: string;
  /** Why megareviewer killed it: its line was rejected, it ran too long, or the server closed. */
  readonly killed: "rejected" | "timeout" | "closed" | null;
}

export interface RunCommandOptions {
  readonly stdin?: string;
  /** Written to the new empty directory, each a regular file at its path there. */
  readonly files?: Readonly<Record<string, string>>;
  /** Made, empty, in that directory. */
  readonly dirs?: readonly string[];
  /** Made in that directory, each a symbolic link at its path there to the path it names. */
  readonly links?: Readonly<Record<string, string>>;
  /** Added to the child's environment, from the directory. */
  readonly env?: (dir: string) => Readonly<Record<string, string>>;
  /** Where in that directory the process runs; itself by default. */
  readonly workDir?: string;
  /** Called with where the process runs, before it does. */
  readonly onStart?: (cwd: string) => void;
  /** Called with each line of stdout as it comes, of every command run; "stop" kills the process. */
  readonly onLine?: (line: string) => "continue" | "stop";
  /**
   * Called with each command's run: what it gives is run next in the same directory, and null ends
   * the runs. The directory is removed after the last, whose run is returned.
   */
  readonly next?: (ran: CommandRun) => NextCommand | null | Promise<NextCommand | null>;
}

/** A command run after another, in its directory, as `next` gives it. */
export interface NextCommand {
  readonly args: (dir: string) => readonly string[];
  readonly stdin: string;
  /** Where in the directory it runs; itself by default. */
  readonly workDir?: string;
}

/**
 * Runs a command without a shell, in a new empty directory removed afterwards, and the commands
 * `next` gives after it. Arguments that name its files are given the directory.
 */
export type RunCommand = (
  args: readonly string[] | ((dir: string) => readonly string[]),
  options?: RunCommandOptions,
) => Promise<CommandRun>;

/** As the SDK times out a request. */
const TIMEOUT_MS = 10 * 60 * 1000;
const KILL_GRACE_MS = 5_000;

export interface RunCommandSettings {
  readonly command: string;
  /** The child's environment, from the server's. */
  readonly env: (env: NodeJS.ProcessEnv) => Record<string, string>;
  /** The temporary directory's name starts with it. */
  readonly prefix: string;
  /** Aborted when the server closes, which kills every running process. */
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}

export const createRunCommand = (settings: RunCommandSettings): RunCommand => {
  const timeoutMs = settings.timeoutMs ?? TIMEOUT_MS;

  return async (args, options = {}) => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), settings.prefix)));
    try {
      const inDir = async (name: string): Promise<string> => {
        const path = join(dir, name);
        if (!path.startsWith(dir + sep)) throw new Error(`${name} isn't in the directory`);
        await mkdir(dirname(path), { recursive: true, mode: 0o700 });
        return path;
      };
      for (const name of options.dirs ?? []) await mkdir(join(dir, name), { mode: 0o700 });
      for (const [name, content] of Object.entries(options.files ?? {})) {
        // Never over another: two paths can be one file where case doesn't count.
        await writeFile(await inDir(name), content, { mode: 0o600, flag: "wx" });
      }
      for (const [name, target] of Object.entries(options.links ?? {})) {
        await symlink(target, await inDir(name));
      }
      const env = { ...settings.env(process.env), ...options.env?.(dir) };
      const runIn = (resolved: readonly string[], stdin: string, workDir: string | undefined) =>
        run(
          settings.command,
          settings.signal,
          resolved,
          workDir === undefined ? dir : join(dir, workDir),
          env,
          { stdin, ...(options.onLine === undefined ? {} : { onLine: options.onLine }) },
          timeoutMs,
        );
      const cwd = options.workDir === undefined ? dir : join(dir, options.workDir);
      options.onStart?.(cwd);
      let ran = await runIn(
        typeof args === "function" ? args(dir) : args,
        options.stdin ?? "",
        options.workDir,
      );
      for (;;) {
        const next = await options.next?.(ran);
        if (next === undefined || next === null) return ran;
        ran = await runIn(next.args(dir), next.stdin, next.workDir);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
};

const run = (
  command: string,
  signal: AbortSignal | undefined,
  args: readonly string[],
  cwd: string,
  env: Readonly<Record<string, string>>,
  options: Pick<RunCommandOptions, "stdin" | "onLine">,
  timeoutMs: number,
): Promise<CommandRun> =>
  new Promise((resolve) => {
    const child = spawn(command, [...args], {
      cwd,
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const spawned = performance.now();
    const lines: string[] = [];
    const times: number[] = [];
    const stderr: Buffer[] = [];
    let partial = "";
    let killed: CommandRun["killed"] = null;

    const kill = (reason: NonNullable<CommandRun["killed"]>) => {
      if (killed !== null || child.exitCode !== null) return;
      killed = reason;
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), KILL_GRACE_MS).unref();
    };
    const timer = setTimeout(() => kill("timeout"), timeoutMs);
    const onAbort = () => kill("closed");
    if (signal?.aborted) onAbort();
    signal?.addEventListener("abort", onAbort);

    const take = (line: string) => {
      if (line === "" || killed !== null) return;
      lines.push(line);
      times.push(Math.round(performance.now() - spawned));
      if (options.onLine?.(line) === "stop") kill("rejected");
    };
    child.stdout.on("data", (chunk: Buffer) => {
      const text = partial + chunk.toString("utf8");
      const split = text.split("\n");
      partial = split.pop() ?? "";
      for (const line of split) take(line);
    });
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    // The process may exit before reading stdin, as when it's killed.
    child.stdin.on("error", () => {});
    let done = false;
    const finish = (code: number | null, started: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      take(partial);
      resolve({
        code: killed === null ? code : null,
        started,
        lines,
        times,
        stderr: Buffer.concat(stderr).toString("utf8").trim(),
        killed,
      });
    };
    // Not starting may or may not be followed by "close", depending on how it failed.
    child.on("error", () => finish(null, false));
    child.on("close", (code) => finish(code, true));
    child.stdin.end(options.stdin ?? "");
  });

/** -1, 0 or 1 as `a` is older than, the same as or newer than `b`, both "x.y.z". */
export const compareVersions = (a: string, b: string): number => {
  const [left, right] = [a, b].map((version) => version.split(".").map(Number));
  for (let index = 0; index < 3; index++) {
    const difference = (left?.[index] ?? 0) - (right?.[index] ?? 0);
    if (difference !== 0) return Math.sign(difference);
  }
  return 0;
};
