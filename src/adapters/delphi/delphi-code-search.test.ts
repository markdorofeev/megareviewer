import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { describeCodeSearchContract, RecordingLogger } from "../../application/testing/index.ts";
import { type ChildExit, childEnv, type DelphiChild, findDelphiCode } from "./delphi-child.ts";
import { createDelphiCodeSearch, TOOLS_USED } from "./delphi-code-search.ts";

const QUERY = "check whether the payment service authorised the order";

/** What `record.ts` wrote: each request megareviewer sent, and the line delphi-code answered. */
const recorded = (() => {
  const lines = readFileSync(new URL("./fixtures/session.jsonl", import.meta.url), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as { sent?: Sent; received?: { id: number } });
  const answers = new Map<number, unknown>();
  for (const line of lines)
    if (line.received !== undefined) answers.set(line.received.id, line.received);
  const byRequest = new Map<string, unknown>();
  for (const { sent } of lines) {
    if (sent?.id === undefined) continue;
    byRequest.set(requestKey(sent), answers.get(sent.id));
  }
  return byRequest;
})();

interface Sent {
  readonly id?: number;
  readonly method: string;
  readonly params?: unknown;
}

function requestKey({ method, params }: Sent): string {
  return JSON.stringify({ method, params });
}

/** Every line any child of these tests was sent. */
const written: Sent[] = [];

interface Replay {
  readonly spawned: { command: string; args: readonly string[]; env: Record<string, string> }[];
  readonly children: { kill: number; exit: (exit: ChildExit) => void }[];
}

/** Children that answer as the recording did, and never answer what it doesn't have. */
const replaying = (options: { silent?: boolean; notInstalled?: boolean } = {}) => {
  const replay: Replay = { spawned: [], children: [] };
  const spawn = (
    command: string,
    args: readonly string[],
    env: Readonly<Record<string, string>>,
  ) => {
    replay.spawned.push({ command, args, env: { ...env } });
    const lines: ((line: string) => void)[] = [];
    const exits: ((exit: ChildExit) => void)[] = [];
    const record = {
      kill: 0,
      exit: (exit: ChildExit) => {
        for (const one of exits) one(exit);
      },
    };
    replay.children.push(record);
    const child: DelphiChild = {
      write(line) {
        const sent = JSON.parse(line) as Sent;
        written.push(sent);
        if (options.silent === true || sent.id === undefined) return;
        const answer = recorded.get(requestKey(sent));
        if (answer === undefined) return;
        queueMicrotask(() => {
          for (const listener of lines)
            listener(JSON.stringify({ ...(answer as object), id: sent.id }));
        });
      },
      onLine: (listener) => lines.push(listener),
      onExit: (listener) => {
        exits.push(listener);
        if (options.notInstalled === true) {
          queueMicrotask(() =>
            listener({ notInstalled: true, message: "spawn delphi-code ENOENT" }),
          );
        }
      },
      kill: () => {
        record.kill += 1;
      },
    };
    return child;
  };
  return { replay, spawn };
};

const ENV = {
  HOME: "/home/reviewer",
  PATH: "/usr/bin",
  USER: "reviewer",
  LOGNAME: "reviewer",
  TMPDIR: "/tmp",
  LANG: "en_US.UTF-8",
  BITBUCKET_APP_PASSWORD: "secret",
  ANTHROPIC_API_KEY: "sk-ant-secret",
  GITHUB_TOKEN: "ghp_secret",
};

const searchOver = (spawn: ReturnType<typeof replaying>["spawn"], timeoutMs = 1_000) =>
  createDelphiCodeSearch({
    command: "delphi-code",
    env: ENV,
    logger: new RecordingLogger(),
    spawn,
    timeoutMs,
  });

const signal = () => new AbortController().signal;

describeCodeSearchContract("delphi-code, recorded", {
  search: () => searchOver(replaying().spawn),
  repositories: [
    "github.com/microservices-demo/carts",
    "github.com/microservices-demo/catalogue",
    "github.com/microservices-demo/front-end",
    "github.com/microservices-demo/orders",
    "github.com/microservices-demo/payment",
    "github.com/microservices-demo/queue-master",
    "github.com/microservices-demo/shipping",
    "github.com/microservices-demo/user",
    "github.com/supabase/auth-js",
    "github.com/supabase/supabase-js",
  ],
  query: QUERY,
  first: {
    repository: "github.com/microservices-demo/orders",
    path: "src/main/java/works/weave/socks/orders/controllers/OrdersController.java",
    fromLine: 78,
    toLine: 91,
  },
});

describe("delphi-code search", () => {
  it("starts no process until it's asked something", () => {
    const { replay, spawn } = replaying();
    searchOver(spawn);
    expect(replay.spawned).toEqual([]);
  });

  it("starts one `delphi-code mcp` with the six variables and nothing else", async () => {
    const { replay, spawn } = replaying();
    const search = searchOver(spawn);
    await search.available(signal());
    await search.search(QUERY, signal());
    expect(replay.spawned).toHaveLength(1);
    expect(replay.spawned[0]?.args).toEqual(["mcp"]);
    expect(replay.spawned[0]?.env).toEqual({
      HOME: "/home/reviewer",
      PATH: "/usr/bin",
      USER: "reviewer",
      LOGNAME: "reviewer",
      TMPDIR: "/tmp",
      LANG: "en_US.UTF-8",
    });
    expect(childEnv({ HOME: "/h", GH_TOKEN: "x" })).toEqual({ HOME: "/h" });
  });

  it("warms the search up after its first list, once", async () => {
    const { spawn } = replaying();
    const search = searchOver(spawn);
    const before = written.length;
    await search.available(signal());
    await search.available(signal());
    const warmUps = written
      .slice(before)
      .filter((sent) => (JSON.stringify(sent.params) ?? "").includes("warm up the search"));
    expect(warmUps).toHaveLength(1);
  });

  it("says when delphi-code isn't installed", async () => {
    const search = searchOver(replaying({ notInstalled: true }).spawn);
    expect(await search.available(signal())).toEqual({
      ok: false,
      error: { kind: "not-installed", message: "delphi-code isn't installed" },
    });
  });

  it("gives up on a query after the timeout, and answers the next", async () => {
    const { spawn } = replaying();
    const search = searchOver(spawn, 50);
    const slow = await search.search("a query nobody recorded", signal());
    expect(slow).toMatchObject({ ok: false, error: { kind: "timeout" } });
    expect((await search.search(QUERY, signal())).ok).toBe(true);
  });

  it("starts a child that died once more, then fails the search", async () => {
    const { replay, spawn } = replaying();
    const search = searchOver(spawn);
    await search.available(signal());
    replay.children[0]?.exit({ notInstalled: false, message: "delphi-code exited (SIGKILL)" });
    expect((await search.search(QUERY, signal())).ok).toBe(true);
    replay.children[1]?.exit({ notInstalled: false, message: "delphi-code exited (code 1)" });
    expect(await search.search(QUERY, signal())).toEqual({
      ok: false,
      error: { kind: "no-answer", message: "delphi-code exited (code 1)" },
    });
    expect(replay.spawned).toHaveLength(2);
  });

  it("fails what's waiting when the child dies", async () => {
    const { replay, spawn } = replaying({ silent: true });
    const search = searchOver(spawn);
    const waiting = search.available(signal());
    await Promise.resolve();
    replay.children[0]?.exit({ notInstalled: false, message: "delphi-code exited (code 1)" });
    expect(await waiting).toMatchObject({ ok: false, error: { kind: "no-answer" } });
  });

  it("stops waiting when the run stops", async () => {
    const { spawn } = replaying();
    const search = searchOver(spawn, 5_000);
    await search.available(signal());
    const controller = new AbortController();
    const waiting = search.search("a query nobody recorded", controller.signal);
    controller.abort();
    expect(await waiting).toMatchObject({ ok: false, error: { kind: "no-answer" } });
  });

  it("kills its child when stopped", async () => {
    const { replay, spawn } = replaying();
    const search = searchOver(spawn);
    await search.available(signal());
    search.stop();
    expect(replay.children[0]?.kill).toBe(1);
  });

  it("finds delphi-code where its installer puts it, else on the PATH", () => {
    const at =
      (...files: string[]) =>
      (file: string) =>
        files.includes(file);
    expect(findDelphiCode("/home/r", "/usr/bin", at("/home/r/.local/bin/delphi-code"))).toBe(
      "/home/r/.local/bin/delphi-code",
    );
    expect(findDelphiCode("/home/r", "/opt/x:/usr/bin", at("/usr/bin/delphi-code"))).toBe(
      "/usr/bin/delphi-code",
    );
    expect(findDelphiCode("/home/r", undefined, at())).toBeNull();
  });
});

afterAll(() => {
  // Everything any child was sent: the handshake, and the two tools megareviewer reads with.
  const tools = new Set<string>(TOOLS_USED);
  for (const sent of written) {
    if (sent.method === "tools/call") {
      const name = (sent.params as { name?: unknown }).name;
      expect(typeof name === "string" && tools.has(name), `sent the ${String(name)} tool`).toBe(
        true,
      );
    } else {
      expect(["initialize", "notifications/initialized"]).toContain(sent.method);
    }
  }
  expect([...TOOLS_USED].sort()).toEqual(["list", "search"]);
  expect(written.some((sent) => sent.method === "tools/call")).toBe(true);
});
