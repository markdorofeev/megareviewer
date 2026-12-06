import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type APIRequestContext, test as base, expect } from "@playwright/test";
import { z } from "zod";
import { TOKEN_HEADER } from "../contracts/index.ts";

export const TOKEN = "e2e-token";

const root = fileURLToPath(new URL("..", import.meta.url));

export interface FakeServer {
  /** http://127.0.0.1:<port> */
  readonly url: string;
  /** Sends the session token, for the API and the fake host's /__fake/ control routes. */
  readonly request: APIRequestContext;
}

/**
 * Starts the server's fake mode on a free port, serving the built UI, with the model or without,
 * playing a scenario of Claude's run when one is named, and downloading what no clone has or not.
 */
const start = async (
  ai: boolean,
  scenario: string | null,
  download: boolean,
): Promise<{ child: ChildProcess; url: string }> => {
  if (!existsSync(`${root}/dist/web/index.html`)) {
    throw new Error("No built UI in dist/web. Run `pnpm build` first.");
  }
  const child = spawn(
    process.execPath,
    [
      "src/cli/dev/fake-main.ts",
      "--port",
      "0",
      "--token",
      TOKEN,
      "--static",
      "dist/web",
      ...(ai ? [] : ["--no-ai"]),
      ...(scenario === null ? [] : ["--scenario", scenario]),
      ...(download ? ["--download"] : []),
    ],
    { cwd: root, stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  const url = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Fake mode didn't start:\n${output}`)), 30_000);
    const read = (chunk: Buffer) => {
      output += chunk.toString();
      const match = /Open (http:\/\/127\.0\.0\.1:\d+)\//.exec(output);
      if (match?.[1] !== undefined) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    };
    child.stdout?.on("data", read);
    child.stderr?.on("data", read);
    child.on("exit", (code) => reject(new Error(`Fake mode exited with ${code}:\n${output}`)));
  });
  return { child, url };
};

export const test = base.extend<{
  ai: boolean;
  scenario: string | null;
  download: boolean;
  server: FakeServer;
}>({
  /** Whether Request AI review can run; `test.use({ ai: false })` serves it as unavailable. */
  ai: [true, { option: true }],
  /** The scenario Claude's run plays, as `--scenario` names it; `test.use({ scenario: "many" })`. */
  scenario: [null, { option: true }],
  /** Whether a commit no clone has is downloaded; `test.use({ download: true })`. */
  download: [false, { option: true }],
  server: async ({ playwright, ai, scenario, download }, use) => {
    const { child, url } = await start(ai, scenario, download);
    const request = await playwright.request.newContext({
      baseURL: url,
      extraHTTPHeaders: { [TOKEN_HEADER]: TOKEN },
    });
    await use({ url, request });
    await request.dispose();
    child.kill();
  },
  baseURL: async ({ server }, use) => use(server.url),
});

export { expect };

export const PR = {
  smallFeature: "https://github.com/acme/shop/pull/101",
  refactorMove: "https://github.com/acme/shop/pull/102",
  /** small-feature again; Claude's first run on it fails at the intent stage. */
  intentFailsOnce: "https://github.com/acme/shop/pull/104",
  /** small-feature in a repository with guideline files and two of the reviewer's preferences. */
  receiptsGuided: "https://github.com/acme/storefront/pull/7",
  /** small-feature in a repository whose guideline files import, link and mention others. */
  receiptsHarness: "https://github.com/acme/warehouse/pull/8",
  /** small-feature in a repository with a biome.json, whose finding a Biome rule could catch. */
  receiptsChecked: "https://github.com/acme/checkout/pull/31",
  /** small-feature whose steps pass writes a tour of three steps. */
  receiptsTour: "https://github.com/acme/shop/pull/106",
  /** small-feature with a changed function that code outside the PR calls, in no clone. */
  receiptsDownloaded: "https://github.com/acme/shop/pull/107",
  /** small-feature whose review has a finding of each type, one of each severity. */
  receiptsTyped: "https://github.com/acme/shop/pull/108",
  /** small-feature in a repository whose clone says a Bug's fix wrote the rate limit it raises. */
  receiptsHistory: "https://github.com/acme/billing/pull/12",
} as const;

/** What the fake hosts received, as GET /__fake/publications reports it. */
const PublishAttempts = z.object({
  attempts: z.array(
    z.object({
      publication: z.object({
        verdict: z.string(),
        summary: z.string(),
        comments: z.array(z.object({ key: z.string(), body: z.string() })),
      }),
      postedKeys: z.array(z.string()),
      outcome: z.enum(["published", "failed"]),
    }),
  ),
});
export type PublishAttempt = z.infer<typeof PublishAttempts>["attempts"][number];

export const publishAttempts = async (server: FakeServer): Promise<PublishAttempt[]> => {
  const response = await server.request.get("/__fake/publications");
  expect(response.ok()).toBe(true);
  return PublishAttempts.parse(await response.json()).attempts;
};
