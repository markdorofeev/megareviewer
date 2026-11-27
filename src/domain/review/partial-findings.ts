import { type RefNames, withoutRefs } from "./guidance-refs.ts";
import { z } from "zod";
import { FindingDraft, FindingType, Severity } from "./point.ts";

/** What the scanner expects next. */
type Expect = "value" | "key-or-end" | "key" | "colon" | "after";

const NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/;
const LITERALS: ReadonlySet<string> = new Set(["true", "false", "null"]);
const ESCAPES = '"\\/bfnrt';
const HEX = /^[0-9a-fA-F]$/;
const WHITESPACE = " \t\n\r";
/** A number's or a literal's characters, to where it ends. */
const BARE = /^[-+.0-9a-zA-Z]$/;

/**
 * The findings of a findings pass's answer that are whole in `partial`, the answer's text so far:
 * the elements of its `findings` array that have closed, each parsed as a draft is, in the
 * answer's order. The text is read from its first `{`, so a sentence or a code fence before it is
 * no matter; the first object it opens is the answer. Reading stops where the text stops being
 * JSON, and an element that closes after that isn't read, so nothing comes of a malformed answer
 * but what came before it went wrong. An element the draft doesn't take is left out. Never throws.
 */
export const closedFindings = (partial: string): FindingDraft[] => {
  const start = partial.indexOf("{");
  if (start === -1) return [];
  const found: FindingDraft[] = [];
  // The open containers: "{" or "[".
  const stack: string[] = [];
  let expect: Expect = "value";
  /** The key of the value about to be read, in an object. */
  let key: string | null = null;
  /** How many containers are open inside the findings array, once it has; -1 after it closes. */
  let inFindings = 0;
  let elementStart = -1;

  let at = start;
  const take = (element: string) => {
    try {
      const draft = FindingDraft.safeParse(JSON.parse(element));
      if (draft.success) found.push(draft.data);
    } catch {
      // Valid by the scan; JSON.parse is the check that it's whole.
    }
  };
  /** The string starting at `at`, past its closing quote, or null when it's cut or malformed. */
  const readString = (): { end: number; value: string } | null => {
    let i = at + 1;
    while (i < partial.length) {
      const c = partial.charAt(i);
      if (c === '"') {
        try {
          const value: unknown = JSON.parse(partial.slice(at, i + 1));
          return typeof value === "string" ? { end: i + 1, value } : null;
        } catch {
          return null;
        }
      }
      if (c.charCodeAt(0) < 0x20) return null;
      if (c === "\\") {
        const next = partial.charAt(i + 1);
        if (next === "") return null;
        if (next === "u") {
          const hex = partial.slice(i + 2, i + 6);
          if (hex.length < 4) return null;
          if (![...hex].every((digit) => HEX.test(digit))) return null;
          i += 6;
          continue;
        }
        if (!ESCAPES.includes(next)) return null;
        i += 2;
        continue;
      }
      i += 1;
    }
    return null;
  };
  while (at < partial.length) {
    const c = partial.charAt(at);
    if (WHITESPACE.includes(c)) {
      at += 1;
      continue;
    }
    // The answer has been read whole.
    if (stack.length === 0 && expect === "after") break;
    if (c === '"') {
      if (expect !== "value" && expect !== "key" && expect !== "key-or-end") break;
      const read = readString();
      if (read === null) break;
      if (expect === "value") {
        expect = "after";
        key = null;
      } else {
        key = read.value;
        expect = "colon";
      }
      at = read.end;
      continue;
    }
    if (c === ":") {
      if (expect !== "colon") break;
      expect = "value";
      at += 1;
      continue;
    }
    if (c === ",") {
      if (expect !== "after" || stack.length === 0) break;
      expect = stack.at(-1) === "{" ? "key" : "value";
      at += 1;
      continue;
    }
    if (c === "{" || c === "[") {
      if (expect !== "value") break;
      const opensFindings =
        c === "[" && inFindings === 0 && stack.at(-1) === "{" && key === "findings";
      if (c === "{" && inFindings > 0 && stack.length === inFindings) elementStart = at;
      stack.push(c);
      if (opensFindings) inFindings = stack.length;
      expect = c === "{" ? "key-or-end" : "value";
      key = null;
      at += 1;
      continue;
    }
    if (c === "}" || c === "]") {
      const open = stack.at(-1);
      const empty =
        c === "}"
          ? expect === "key-or-end"
          : expect === "value" && partial.charAt(lastNonSpace(partial, at)) === "[";
      if (open !== (c === "}" ? "{" : "[") || (expect !== "after" && !empty)) break;
      stack.pop();
      if (c === "}" && inFindings > 0 && stack.length === inFindings && elementStart !== -1) {
        take(partial.slice(elementStart, at + 1));
        elementStart = -1;
      }
      if (c === "]" && inFindings > 0 && stack.length === inFindings - 1) inFindings = -1;
      // A value has been read whole: its container expects a comma or its end.
      expect = "after";
      key = null;
      at += 1;
      continue;
    }
    if (BARE.test(c) && expect === "value") {
      let end = at;
      while (end < partial.length && BARE.test(partial.charAt(end))) end += 1;
      // A number or a literal cut at the text's end may still be one.
      if (end === partial.length) break;
      const token = partial.slice(at, end);
      if (!LITERALS.has(token) && !NUMBER.test(token)) break;
      expect = "after";
      key = null;
      at = end;
      continue;
    }
    break;
  }
  return found;
};

/** Where the last character before `at` that isn't whitespace is. */
const lastNonSpace = (text: string, at: number): number => {
  let i = at - 1;
  while (i >= 0 && WHITESPACE.includes(text.charAt(i))) i -= 1;
  return i;
};

/** A finding as the bar lists it while the findings pass writes: the model's words, unchecked. */
export const WrittenFinding = z
  .object({ title: z.string(), type: FindingType, severity: Severity })
  .readonly();
export type WrittenFinding = z.infer<typeof WrittenFinding>;

/**
 * The findings the bar counts from a partial answer: those whole in it, but the ones a Don't flag
 * preference leaves out, which are no point until shown, with the run's refs taken out of each
 * title as from a landed finding's.
 */
export const findingsSoFar = (partial: string, names: RefNames): WrittenFinding[] =>
  closedFindings(partial)
    .filter((draft) => draft.guidance?.effect !== "left-out")
    .map(({ title, type, severity }) => ({
      title: withoutRefs(title, names).text,
      type,
      severity,
    }));
