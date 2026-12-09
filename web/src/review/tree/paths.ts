import { isTestFile } from "../../../../src/domain/diff/index.ts";
import { type FolderKind, folderKind } from "./file-kind.ts";

// The changed files as a directory tree, for the rail beside the code. Pure, so the overview can
// share its order.

/**
 * A path without a Java module's repeat of its name: `com.oracle.svm.core/src/com/oracle/svm/core/pgo/`
 * reads `com.oracle.svm.core/pgo/`. For the overview's labels; the tree shows every directory.
 */
export const withoutModuleRepeat = (path: string): string => {
  const segments = path.split("/");
  for (let at = 0; at < segments.length - 2; at++) {
    const module = segments[at] ?? "";
    if (!module.includes(".") || segments[at + 1] !== "src") continue;
    const parts = module.split(".");
    if (segments.slice(at + 2, at + 2 + parts.length).join(".") !== module) continue;
    if (at + 2 + parts.length >= segments.length) continue;
    segments.splice(at + 1, 1 + parts.length);
    break;
  }
  return segments.join("/");
};

/**
 * Paths as the tree lists them: at each level, directories before files, then by name, ignoring
 * case first. The page shows its file cards in this order too.
 */
export const byTreePath = (a: string, b: string): number => {
  const left = a.split("/");
  const right = b.split("/");
  for (let at = 0; at < Math.min(left.length, right.length); at++) {
    const x = left[at] ?? "";
    const y = right[at] ?? "";
    if (x === y) continue;
    const xIsDirectory = at < left.length - 1;
    const yIsDirectory = at < right.length - 1;
    if (xIsDirectory !== yIsDirectory) return xIsDirectory ? -1 : 1;
    const folded = x.toLowerCase().localeCompare(y.toLowerCase(), "en");
    return folded !== 0 ? folded : x < y ? -1 : 1;
  }
  return left.length - right.length;
};

/** A path's directory, "" at the top level. Repository paths are always "/"-separated. */
export const directoryOf = (path: string): string =>
  path.slice(0, Math.max(path.lastIndexOf("/"), 0));

export const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

export interface TreeFile {
  readonly kind: "file";
  readonly path: string;
  readonly name: string;
}

export interface TreeDirectory {
  readonly kind: "directory";
  /** Its path, without a trailing slash. */
  readonly path: string;
  /** Its path below its parent heading: `web/src` for a chain. */
  readonly label: string;
  readonly folder: FolderKind;
  readonly children: readonly TreeEntry[];
}

export type TreeEntry = TreeFile | TreeDirectory;

interface Building {
  readonly directories: Map<string, Building>;
  readonly files: string[];
}

/**
 * The files as their directories hold them, in `byTreePath` order: directories before files at
 * each level. A directory with no files and one directory in it is one heading with that
 * directory, so a chain like `web/src` takes one row.
 */
export const fileTree = (paths: readonly string[]): readonly TreeEntry[] => {
  const root: Building = { directories: new Map(), files: [] };
  for (const path of paths) {
    let at = root;
    for (const segment of path.split("/").slice(0, -1)) {
      const next = at.directories.get(segment) ?? { directories: new Map(), files: [] };
      at.directories.set(segment, next);
      at = next;
    }
    at.files.push(path);
  }
  const heading = (segment: string, child: Building, parent: string): TreeDirectory => {
    let label = segment;
    let inner = child;
    for (
      let [only] = inner.directories;
      inner.files.length === 0 && inner.directories.size === 1 && only !== undefined;
      [only] = inner.directories
    ) {
      label = `${label}/${only[0]}`;
      inner = only[1];
    }
    const path = parent === "" ? label : `${parent}/${label}`;
    return {
      kind: "directory",
      path,
      label,
      folder: folderKind(path, paths),
      children: entries(inner, path),
    };
  };
  const entries = (node: Building, parent: string): TreeEntry[] =>
    [
      ...[...node.directories].map(([segment, child]) => heading(segment, child, parent)),
      ...node.files.map((path): TreeFile => ({ kind: "file", path, name: nameOf(path) })),
    ].sort((a, b) =>
      byTreePath(
        a.kind === "file" ? a.path : `${a.path}/x`,
        b.kind === "file" ? b.path : `${b.path}/x`,
      ),
    );
  return entries(root, "");
};

/** The tree's files in its order, which is the order the page shows them. */
export const treeOrder = (tree: readonly TreeEntry[]): string[] =>
  tree.flatMap((entry) => (entry.kind === "file" ? [entry.path] : treeOrder(entry.children)));

/**
 * The outermost directories whose every file is a test, which the tree opens closed: tests are
 * read after the code they test.
 */
export const testDirectories = (tree: readonly TreeEntry[]): string[] =>
  tree.flatMap((entry) => {
    if (entry.kind === "file") return [];
    return treeOrder(entry.children).every(isTestFile)
      ? [entry.path]
      : testDirectories(entry.children);
  });
