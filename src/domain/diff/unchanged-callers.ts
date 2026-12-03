import { type FileSymbols, isType, typeAround } from "./call-graph.ts";
import { importReach, languageFamily, resolvesImports, sharesPackage } from "./imports.ts";
import { type DefinitionSpan, type FileDefinitions, partsByHunk, piecesOf } from "./parts.ts";
import { type ReceiverScope, receiverReaches } from "./receivers.ts";
import { isTestFile } from "./test-files.ts";
import type { FileChange, HunkPart, PartId, UnchangedCallers, UnchangedUse } from "./types.ts";

/** At most this many uses per changed definition; the rest are counted. */
export const MAX_UNCHANGED_USES = 50;
const EXCERPT_LINES_AROUND = 2;

/** A definition the PR changes that existed before it: what an unchanged caller may call. */
export interface ChangedDefinition {
  readonly partId: PartId;
  readonly path: string;
  readonly name: string;
  /** The class or type it's in, for a member reached through a receiver. */
  readonly owner: string | null;
}

/** A file the PR doesn't change, in a language whose imports are read, parsed at the head commit. */
export interface UnchangedFile {
  readonly path: string;
  readonly language: string;
  readonly content: string;
  readonly symbols: FileSymbols;
}

const holds = (definition: DefinitionSpan, line: number): boolean =>
  line >= definition.startLine && line <= definition.endLine;

const innermost = (
  definitions: readonly DefinitionSpan[],
  line: number,
): DefinitionSpan | undefined =>
  definitions
    .filter((definition) => holds(definition, line))
    .sort((a, b) => a.endLine - a.startLine - (b.endLine - b.startLine))[0];

/**
 * Definitions in the base file whose own lines the PR adds or deletes: a class that only gains
 * methods isn't one. Blank lines and comments don't count: a comment above a method is inside its
 * class, not the method. One per file and name.
 */
export const changedDefinitions = (
  files: readonly FileChange[],
  definitions: ReadonlyMap<string, FileDefinitions>,
  parts: readonly HunkPart[] = [],
): ChangedDefinition[] => {
  const byHunk = partsByHunk(parts);
  const changed: ChangedDefinition[] = [];
  for (const file of files) {
    const spans = definitions.get(file.path);
    if (file.status === "added" || spans === undefined) continue;
    const before = new Set(spans.base.map((definition) => definition.name));
    for (const piece of piecesOf(file, byHunk)) {
      for (const line of piece.hunk.lines) {
        if (line.kind === "context" || line.text.trim() === "") continue;
        const side = line.kind === "add" ? "head" : "base";
        const at = line.kind === "add" ? line.newLine : line.oldLine;
        if (at === null || spans.comments?.[side].has(at)) continue;
        const definition = innermost(spans[side], at);
        if (
          definition !== undefined &&
          before.has(definition.name) &&
          !changed.some((known) => known.path === file.path && known.name === definition.name)
        ) {
          changed.push({
            partId: piece.id,
            path: file.path,
            name: definition.name,
            owner: typeAround(definition, spans.head)?.name ?? null,
          });
        }
      }
    }
  }
  return changed;
};

/** Whether a file could call into another: one language family, and never into tests. */
const canCall = (from: { path: string; language: string }, to: FileChange): boolean =>
  to.language !== null &&
  languageFamily(from.language) === languageFamily(to.language) &&
  !isTestFile(to.path);

/**
 * Uses outside the PR of the definitions it changes, linked by `buildCallGraphHints`' rules.
 * Languages whose imports aren't read are skipped: names alone match mostly unrelated code. Tests
 * are never callers: a test's use says nothing about where a regression would reach users. At most
 * 50 per definition; the rest are counted in `more`.
 */
export const findUnchangedCallers = (
  files: readonly FileChange[],
  changed: readonly ChangedDefinition[],
  unchanged: readonly UnchangedFile[],
  generated: ReadonlySet<string>,
): UnchangedCallers[] => {
  const changedPaths = new Set(files.map((file) => file.path));
  const fileOf = new Map(files.map((file) => [file.path, file]));
  const byName = new Map<string, { definition: ChangedDefinition; file: FileChange }[]>();
  for (const definition of changed) {
    const file = fileOf.get(definition.path);
    if (file === undefined) continue;
    byName.set(definition.name, [...(byName.get(definition.name) ?? []), { definition, file }]);
  }

  // The pull request's own classes, which a receiver can name.
  const types = new Set(changed.flatMap((definition) => definition.owner ?? []));
  const usesOf = new Map<ChangedDefinition, Map<string, UnchangedUse>>();
  for (const caller of unchanged) {
    if (
      changedPaths.has(caller.path) ||
      isTestFile(caller.path) ||
      !resolvesImports(caller.language)
    )
      continue;
    const reached = caller.symbols.imports.map((symbolImport) =>
      importReach(caller.path, caller.language, symbolImport),
    );
    const reaches = reached.flatMap((reach) => reach ?? []);
    const scope: ReceiverScope = {
      language: caller.language,
      types: new Set([
        ...types,
        ...caller.symbols.definitions.flatMap((one) => (isType(one) ? [one.name] : [])),
      ]),
      imports: caller.symbols.imports,
      reaches: reached,
    };
    const own = new Set(caller.symbols.definitions.map((definition) => definition.name));
    const lines = caller.content.split(/\r?\n/);
    for (const { name, line, kind, receiver } of caller.symbols.references) {
      if (kind !== "member" && own.has(name)) continue;
      for (const { definition, file } of byName.get(name) ?? []) {
        const visible =
          canCall(caller, file) &&
          (sharesPackage(caller.language, caller.path, file.path) ||
            reaches.some((reach) =>
              kind === "member"
                ? reach.member(file.path)
                : (reach.names === null || reach.names.includes(name)) && reach.name(file.path),
            ));
        if (
          !visible ||
          (kind === "type" && generated.has(file.path)) ||
          (kind === "member" && !receiverReaches(receiver, scope, file.path, definition.owner))
        )
          continue;
        const uses = usesOf.get(definition) ?? new Map<string, UnchangedUse>();
        const key = `${caller.path}:${line}`;
        const use = kind === "type" ? "type" : "call";
        // A line that calls a definition and names it as a type is a call.
        if (uses.get(key)?.use !== "call") {
          uses.set(key, { path: caller.path, line, use, excerpt: excerpt(lines, line) });
        }
        usesOf.set(definition, uses);
      }
    }
  }

  return changed.flatMap((definition) => {
    const uses = [...(usesOf.get(definition)?.values() ?? [])].sort((a, b) =>
      a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line,
    );
    return uses.length === 0
      ? []
      : [
          {
            partId: definition.partId,
            symbol: definition.name,
            uses: uses.slice(0, MAX_UNCHANGED_USES),
            more: Math.max(0, uses.length - MAX_UNCHANGED_USES),
          },
        ];
  });
};

/** The lines around a use, at most two either side. */
const excerpt = (lines: readonly string[], line: number): UnchangedUse["excerpt"] => {
  const start = Math.max(1, line - EXCERPT_LINES_AROUND);
  const end = Math.min(lines.length, line + EXCERPT_LINES_AROUND);
  return { start, lines: lines.slice(start - 1, end) };
};

/** Whether a file's text names any of the definitions, so it's worth parsing. */
export const mentionsAny = (content: string, names: ReadonlySet<string>): boolean => {
  for (const word of content.matchAll(/[A-Za-z_$][\w$]*/g)) {
    if (names.has(word[0])) return true;
  }
  return false;
};
