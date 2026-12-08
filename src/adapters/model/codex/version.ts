/**
 * Codex's own prompt version: its instructions and arguments differ from Claude's, so an analysis
 * made through one isn't served for another. Bump it whenever a prompt, the input rendering, the
 * output schema or the arguments change, and set CODEX_FINGERPRINT to the value the version test
 * prints. The version is part of the analysis cache key.
 */
export const CODEX_PROMPT_VERSION = 22;
export const CODEX_FINGERPRINT = "7943cdd30c3b860e";
/** The same, of a run that asks for the tour. */
export const CODEX_TOUR_FINGERPRINT = "8ee1b8e0c03272e1";
/** The same, of a run that can search, without the tour and with it; no other run sends them. */
export const CODEX_SEARCH_FINGERPRINT = "67bd06c379c9f621";
export const CODEX_SEARCH_TOUR_FINGERPRINT = "b73f53eaa626be9a";

/** An effort for every pass, in place of each pass's own, is named after the model. */
export const codexVersion = (model: string, effort?: string): string =>
  `codex/${model}${effort === undefined ? "" : `@${effort}`}/p${CODEX_PROMPT_VERSION}`;
