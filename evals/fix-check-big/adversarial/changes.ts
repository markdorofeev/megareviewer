// What a case does to a snapshot of files: each edit's text must be there exactly once, so a case
// that no longer fits its codebase fails loudly instead of building another PR.

import type { Files } from "./hono.ts";

export type Change =
  | {
      readonly kind: "edit";
      readonly path: string;
      readonly find: string;
      readonly replace: string;
    }
  | { readonly kind: "write"; readonly path: string; readonly content: string }
  | { readonly kind: "delete"; readonly path: string }
  | { readonly kind: "append"; readonly path: string; readonly content: string }
  | {
      readonly kind: "cut";
      /** From the first text, through the second or to the end of the file, each there once. */
      readonly path: string;
      readonly from: string;
      readonly through: string | null;
      readonly replace: string;
    }
  | {
      readonly kind: "everywhere";
      /** A mechanical change: every match in every file `paths` takes. */
      readonly pattern: RegExp;
      readonly replace: string;
      readonly paths: (path: string) => boolean;
    };

export const edit = (path: string, find: string, replace: string): Change => ({
  kind: "edit",
  path,
  find,
  replace,
});
export const write = (path: string, content: string): Change => ({ kind: "write", path, content });
export const remove = (path: string): Change => ({ kind: "delete", path });
export const append = (path: string, content: string): Change => ({
  kind: "append",
  path,
  content,
});
export const cut = (
  path: string,
  from: string,
  through: string | null,
  replace: string,
): Change => ({ kind: "cut", path, from, through, replace });

const once = (path: string, content: string, text: string): number => {
  const at = content.indexOf(text);
  if (at === -1 || content.indexOf(text, at + 1) !== -1) {
    throw new Error(`${path}: the text to change isn't there once: ${text}`);
  }
  return at;
};

export const apply = (files: Files, changes: readonly Change[]): Files => {
  const out: Record<string, string> = { ...files };
  for (const change of changes) {
    switch (change.kind) {
      case "edit": {
        const content = out[change.path];
        if (content === undefined) throw new Error(`No ${change.path} to edit`);
        const at = once(change.path, content, change.find);
        out[change.path] =
          content.slice(0, at) + change.replace + content.slice(at + change.find.length);
        break;
      }
      case "write":
        out[change.path] = change.content;
        break;
      case "delete":
        if (out[change.path] === undefined) throw new Error(`No ${change.path} to delete`);
        delete out[change.path];
        break;
      case "append": {
        const content = out[change.path];
        if (content === undefined) throw new Error(`No ${change.path} to append to`);
        out[change.path] = content + change.content;
        break;
      }
      case "cut": {
        const content = out[change.path];
        if (content === undefined) throw new Error(`No ${change.path} to cut`);
        const start = once(change.path, content, change.from);
        const end =
          change.through === null
            ? content.length
            : once(change.path, content, change.through) + change.through.length;
        if (end < start) throw new Error(`${change.path}: the cut ends before it starts`);
        out[change.path] = content.slice(0, start) + change.replace + content.slice(end);
        break;
      }
      case "everywhere":
        for (const [path, content] of Object.entries(out)) {
          if (change.paths(path)) out[path] = content.replace(change.pattern, change.replace);
        }
        break;
    }
  }
  return out;
};
