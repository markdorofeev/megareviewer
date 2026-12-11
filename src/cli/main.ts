import "./warnings.ts";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import packageJson from "../../package.json" with { type: "json" };
import { findDelphiCode } from "../adapters/delphi/index.ts";
import { type CloneSearch, createCloneSearch, inspectCheckout } from "../adapters/git/index.ts";
import type { Logger } from "../application/ports/index.ts";
import type { PullRequestRef } from "../domain/review/index.ts";
import { EXIT, parseCliArgs, USAGE } from "./args.ts";
import { compose, copiesFolder, systemClock } from "./compose.ts";
import { loadConfig } from "./config.ts";
import { createDoctorDeps, formatCheck, runDoctor } from "./doctor.ts";
import { createLogger } from "./logger.ts";
import { openBrowser } from "./open-browser.ts";
import { serve } from "./serve.ts";
import { startSummary } from "./summary.ts";
import { uiUrl } from "./ui-url.ts";

const { version } = packageJson;

/**
 * Bundled, dist/server.js has grammars/ and web/ next to it. From source, the grammars are the
 * tree-sitter adapter's and there is no built UI: Vite serves it.
 */
const locateAssets = (): { grammarsDir: string; staticDir: string | null } => {
  const here = dirname(fileURLToPath(import.meta.url));
  const bundled = join(here, "grammars");
  if (!existsSync(bundled)) {
    return { grammarsDir: join(here, "../adapters/treesitter/grammars"), staticDir: null };
  }
  const web = join(here, "web");
  return { grammarsDir: bundled, staticDir: existsSync(join(web, "index.html")) ? web : null };
};

const printProblems = (problems: readonly string[]): void => {
  console.error("megareviewer can't start:");
  for (const problem of problems) console.error(`  ✗ ${problem}`);
  console.error("\nRun `megareviewer doctor` for details.");
};

/** The search for clones in the home folder, already walking; null when it's off. */
const startSearch = (on: boolean, logger: Logger): CloneSearch | null => {
  if (!on) return null;
  const search = createCloneSearch({ home: homedir(), clock: systemClock, logger });
  void search.walked();
  return search;
};

/** The directory given with --checkout, or the one megareviewer runs in. */
const checkoutDir = (given: string | null): string => resolve(given ?? process.cwd());

const doctor = async (options: {
  checkout: string | null;
  search: boolean;
  download: boolean;
}): Promise<number> => {
  const { config, problems } = await loadConfig();
  // Adapters' own logs would interleave with the checks; their failures are in the checks.
  const logger = createLogger({ level: "error" });
  const checks = await runDoctor(
    await createDoctorDeps({
      config,
      problems,
      checkoutDir: checkoutDir(options.checkout),
      search: startSearch(options.search, logger),
      download: options.download,
      version,
      logger,
    }),
  );
  for (const check of checks) console.log(formatCheck(check));
  return checks.some((check) => check.status === "fail") ? EXIT.config : EXIT.ok;
};

const stopOnSignal = (stop: () => Promise<void>, logger: Logger): void => {
  let stopping = false;
  const onSignal = (signal: NodeJS.Signals) => {
    // A second Ctrl+C doesn't wait for the first shutdown.
    if (stopping) process.exit(EXIT.config);
    stopping = true;
    logger.info("Shutting down", { signal });
    stop().then(
      () => process.exit(EXIT.ok),
      (error: unknown) => {
        logger.error("Shutdown failed", { error });
        process.exit(EXIT.config);
      },
    );
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
};

/** Resolves to an exit code, or null while the server runs. */
const start = async (options: {
  pullRequest: PullRequestRef | null;
  port: number;
  open: boolean;
  checkout: string | null;
  search: boolean;
  download: boolean;
}): Promise<number | null> => {
  const { config, problems } = await loadConfig();
  if (problems.length > 0) {
    printProblems(problems);
    return EXIT.config;
  }
  const logger = createLogger({ level: config.logLevel });
  const assets = locateAssets();
  const dir = checkoutDir(options.checkout);
  const search = startSearch(options.search, logger);
  const composed = await compose(config, {
    ...assets,
    checkoutDir: dir,
    search,
    download: options.download,
    version,
    logger,
  });
  if (!composed.ok) {
    printProblems([composed.error]);
    return EXIT.config;
  }
  const composition = composed.value;

  let server: Awaited<ReturnType<typeof serve>>;
  try {
    server = await serve(composition.app, options.port);
  } catch (error) {
    await composition.close();
    printProblems([`Can't listen on port ${options.port}: ${String(error)}`]);
    return EXIT.config;
  }
  stopOnSignal(async () => {
    await server.close();
    await composition.close();
  }, logger);

  const url = uiUrl({
    port: server.port,
    token: composition.sessionToken,
    pullRequest: options.pullRequest,
  });
  const [model, checkout, walk] = await Promise.all([
    composition.modelOptions(),
    inspectCheckout(dir),
    search?.walked() ?? null,
  ]);
  const ui = assets.staticDir !== null;
  const downloadFolder = options.download ? copiesFolder(config) : null;
  const delphiCode = findDelphiCode(homedir(), process.env.PATH);
  console.log(
    startSummary({ version, config, model, checkout, walk, downloadFolder, delphiCode, url, ui }),
  );
  if (options.open) openBrowser(url, logger);
  return null;
};

const main = async (argv: readonly string[]): Promise<number | null> => {
  const args = parseCliArgs(argv);
  if (!args.ok) {
    console.error(`${args.error}\n\n${USAGE}`);
    return EXIT.usage;
  }
  const command = args.value;
  switch (command.kind) {
    case "help":
      console.log(USAGE);
      return EXIT.ok;
    case "version":
      console.log(version);
      return EXIT.ok;
    case "doctor":
      return doctor(command);
    case "serve":
      return start(command);
  }
};

const code = await main(process.argv.slice(2));
if (code !== null) process.exitCode = code;
