/** Why a read had no answer: the pass ended while the tool was still on it. */
export const NO_ANSWER = "the pass ended before the tool answered";

export const NOT_IN_HARNESS = "it isn't one of the harness's files";

const OUTSIDE = "it's outside the harness, which is all the tool may read";

const count = (digits: string): string => Number(digits).toLocaleString("en-US");

/**
 * What a transport's read tool said when it refused, as Run details says it: the tool's message is
 * written for the model, names the session's directory, and differs between transports.
 */
const KNOWN: readonly (readonly [RegExp, (match: RegExpExecArray) => string])[] = [
  // Claude Code's Read and Grep, and opencode's read.
  [/^File does not exist\b|^File not found\b|\bENOENT\b/i, () => "the file doesn't exist"],
  [/\bEISDIR\b|\bis a directory\b/i, () => "it's a folder, not a file"],
  [
    /resolves through a symlink to (\S+), which is outside/,
    ([, target]) => `it's a link to ${target}, outside the harness`,
  ],
  [
    / is outside \S+; --restricted\b|haven't granted it yet|^Permission denied: external_directory$/,
    () => OUTSIDE,
  ],
  [/^Permission denied: read$/, () => NOT_IN_HARNESS],
  [
    /File content \((\d+) tokens\) exceeds maximum allowed tokens \((\d+)\)/,
    ([, size = "", limit = ""]) =>
      `it's ${count(size)} tokens, over the ${count(limit)} the tool gives at once, so it has to be read in parts`,
  ],
];

/**
 * Why a read was refused, from what the tool told the model. A message that isn't known is the
 * tool's own, without the tags Claude Code wraps it in, so nothing it said is lost.
 */
export const describeRefusal = (message: string): string => {
  const text = message
    .replace(/<\/?tool_use_error>/g, "")
    .replace(/\s+/g, " ")
    .trim();
  for (const [pattern, describe] of KNOWN) {
    const match = pattern.exec(text);
    if (match !== null) return describe(match);
  }
  return text === "" ? "the tool gave no reason" : text;
};
