// The real codebase the adversarial cases are built on: hono (MIT), cloned from GitHub once into
// the temp folder and read at release tags. Its code is data: nothing here runs it.

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const REPOSITORY = "https://github.com/honojs/hono.git";
/** The newest tag the cases read, so a clone that has it has them all. */
const NEWEST_TAG = "v4.13.0";

export type Files = Readonly<Record<string, string>>;

const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", HOME: process.env.HOME },
  });

/** The clone, made the first time: `HONO_CLONE` names one already on disk. */
export const honoClone = (): string => {
  const dir = process.env.HONO_CLONE ?? join(tmpdir(), "megareviewer-eval-hono");
  if (!existsSync(join(dir, ".git"))) {
    execFileSync("git", ["clone", "--quiet", "--no-checkout", REPOSITORY, dir], {
      stdio: "inherit",
    });
  }
  try {
    git(dir, "rev-parse", "--verify", "--quiet", `${NEWEST_TAG}^{commit}`);
  } catch {
    git(dir, "fetch", "--quiet", "--tags", "origin");
  }
  return dir;
};

const cache = new Map<string, Files>();

/** Every file under `src/` at a tag, by path. */
export const honoFiles = (tag: string): Files => {
  const known = cache.get(tag);
  if (known !== undefined) return known;
  const dir = honoClone();
  const paths = git(dir, "ls-tree", "-r", "--name-only", tag, "--", "src")
    .split("\n")
    .filter((path) => path !== "");
  const files: Record<string, string> = {};
  for (const path of paths) files[path] = git(dir, "show", `${tag}:${path}`);
  cache.set(tag, files);
  return files;
};

/** One file at a tag. */
export const honoFile = (tag: string, path: string): string => {
  const content = honoFiles(tag)[path];
  if (content === undefined) throw new Error(`hono ${tag} has no ${path}`);
  return content;
};
