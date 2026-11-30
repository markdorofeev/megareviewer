/**
 * Codex's own prompt version: its instructions and arguments differ from Claude's, so an analysis
 * made through one isn't served for another. Bump it whenever a prompt, the input rendering, the
 * output schema or the arguments change, and set CODEX_FINGERPRINT to the value the version test
 * prints. The version is part of the analysis cache key.
 */
export const CODEX_PROMPT_VERSION = 19;
export const CODEX_FINGERPRINT = "8b0422c357fc5698";
/** The same, of a run that asks for the tour. */
export const CODEX_TOUR_FINGERPRINT = "b9f73e3b21e1eb85";

/** An effort for every pass, in place of each pass's own, is named after the model. */
export const codexVersion = (model: string, effort?: string): string =>
  `codex/${model}${effort === undefined ? "" : `@${effort}`}/p${CODEX_PROMPT_VERSION}`;
