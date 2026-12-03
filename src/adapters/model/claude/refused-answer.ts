const SCHEMA_REFUSAL = /^Output does not match required schema:\s*/;

/** Where one of Claude Code's schema errors ends and the next begins: ", /answer/pass: …". */
const NEXT_ERROR = /,\s(?=(?:root|\/[^\s:]*): )/;

/** "/answer/steps/3/excerpts" as "answer.steps[3].excerpts", and "root" as "the answer". */
const placeOf = (pointer: string): string => {
  if (pointer === "root" || pointer === "") return "the answer";
  return pointer
    .slice(1)
    .split("/")
    .map((part, at) => (/^\d+$/.test(part) ? `[${part}]` : at === 0 ? part : `.${part}`))
    .join("");
};

const listed = (items: readonly string[]): string =>
  items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

const TYPES: Readonly<Record<string, string>> = {
  string: "a string",
  number: "a number",
  integer: "a whole number",
  boolean: "true or false",
  array: "a list",
  object: "an object",
  null: "null",
};

/** One of Claude Code's schema errors in words, or null for one that's a key the next groups. */
const phrased = (where: string, message: string): string => {
  const rules: readonly (readonly [RegExp, (match: RegExpExecArray) => string])[] = [
    [
      /^must be equal to constant:?\s*(.*)$/,
      ([, value]) => `${where} must be ${value || "a fixed value"}`,
    ],
    [
      /^must be equal to one of the allowed values:?\s*\[(.*)\]$/,
      ([, values = ""]) => `${where} must be one of ${values.split(",").join(", ")}`,
    ],
    [
      /^must be ([a-z]+(?:,[a-z]+)*)$/,
      ([, types = ""]) =>
        `${where} must be ${listed(types.split(",").map((type) => TYPES[type] ?? type)).replace(/ and ([^,]+)$/, " or $1")}`,
    ],
    [/^must NOT have more than (\d+) items$/, ([, n]) => `${where} has more than ${n} items`],
    [/^must NOT have fewer than (\d+) items$/, ([, n]) => `${where} has fewer than ${n} items`],
    [
      /^must NOT have more than (\d+) characters$/,
      ([, n]) => `${where} is longer than ${n} characters`,
    ],
    [
      /^must NOT have fewer than (\d+) characters$/,
      ([, n]) => `${where} is shorter than ${n} characters`,
    ],
    [
      /^must match pattern "(.*)"$/,
      ([, pattern]) => `${where} doesn't match the pattern ${pattern}`,
    ],
    [/^must be >= (\S+)$/, ([, n]) => `${where} must be at least ${n}`],
    [/^must be <= (\S+)$/, ([, n]) => `${where} must be at most ${n}`],
    [
      /^must match (?:a schema in anyOf|exactly one schema in oneOf)$/,
      () => `${where} fits none of the shapes it can have`,
    ],
  ];
  for (const [pattern, say] of rules) {
    const match = pattern.exec(message);
    if (match !== null) return say(match);
  }
  return `${where}: ${message}`;
};

const REQUIRED = /^must have required property '(.+)'$/;
const ADDITIONAL = /^must NOT have additional properties(?: \('(.+)' is not allowed\))?$/;

/** The longest a description runs before the rest is counted rather than listed. */
export const MAX_DESCRIBED = 600;

/**
 * Why Claude Code refused an answer, in words: its schema errors are JSON pointers and validator
 * messages, one per key, and an answer of several shapes has errors from every shape. Each place's
 * missing and extra keys are said once, and what's past `MAX_DESCRIBED` is counted, never cut
 * mid-word. A message that isn't a schema error is the tool's own.
 */
export const describeRefusedAnswer = (text: string): string | null => {
  if (!SCHEMA_REFUSAL.test(text)) return null;
  const errors = text
    .replace(SCHEMA_REFUSAL, "")
    .split(NEXT_ERROR)
    .map((one) => {
      const at = one.indexOf(": ");
      return at === -1
        ? { where: "the answer", message: one.trim() }
        : { where: placeOf(one.slice(0, at)), message: one.slice(at + 2).trim() };
    });
  // In the order Claude Code gave them, with each place's missing and extra keys gathered.
  const entries: { readonly says: string; readonly depth: number; readonly keys?: string[] }[] = [];
  const grouped = new Map<string, string[]>();
  const gather = (says: string, depth: number, key: string) => {
    const keys = grouped.get(says);
    if (keys === undefined) {
      const fresh = [key];
      grouped.set(says, fresh);
      entries.push({ says, depth, keys: fresh });
    } else if (!keys.includes(key)) keys.push(key);
  };
  for (const { where, message } of errors) {
    const depth = (where.match(/[.[]/g) ?? []).length;
    const required = REQUIRED.exec(message);
    const additional = ADDITIONAL.exec(message);
    if (required !== null) gather(`${where} is missing `, depth, required[1] ?? "");
    else if (additional !== null) gather(`${where} has `, depth, additional[1] ?? "a key");
    else entries.push({ says: phrased(where, message), depth });
  }
  const shapes =
    entries.some(({ says }) => says.includes("fits none of the shapes")) ||
    errors.filter(({ message }) => message.startsWith("must be equal to constant")).length > 1;
  // Only the shape an answer means checks inside the keys it has, so its errors are the deepest.
  const ordered = shapes ? [...entries].sort((a, b) => b.depth - a.depth) : entries;
  const items = [
    ...new Set(
      ordered.map(({ says, keys }) => {
        if (keys === undefined) return says;
        return says.endsWith(" has ")
          ? `${says}${listed(keys)}, which it can't have`
          : `${says}${listed(keys)}`;
      }),
    ),
  ];
  const opening = shapes
    ? "It fit none of the shapes an answer can have; Claude Code lists what each found wrong, the deepest first: "
    : "It didn't match the answer's schema: ";
  const shown: string[] = [];
  for (const item of items) {
    const next = [...shown, item].join("; ");
    if (shown.length > 0 && opening.length + next.length > MAX_DESCRIBED) break;
    shown.push(item);
  }
  const left = items.length - shown.length;
  return `${opening}${shown.join("; ")}${left === 0 ? "" : `; and ${left} more`}`;
};
