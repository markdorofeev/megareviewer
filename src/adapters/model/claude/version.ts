import { MODEL } from "./request.ts";

/**
 * Bump whenever a prompt, the input rendering, the output schema or the request settings
 * change, and set PROMPT_FINGERPRINT to the value the version test prints. The version is part
 * of the analysis cache key, so a stale one would serve analyses made with the old prompts.
 */
export const PROMPT_VERSION = 27;
export const PROMPT_FINGERPRINT = "e68ea667b6d3ae23";
/** The same, of a run with something to read, which the others send nothing of. */
export const READER_FINGERPRINT = "2e4233b900106259";
/** The same, of the steps pass, which only a run that asks for the tour sends. */
export const TOUR_FINGERPRINT = "05537048427d1f37";

export const apiVersion = (model: string): string => `${model}/p${PROMPT_VERSION}`;

export const VERSION = apiVersion(MODEL);

/**
 * The Claude Code transport's own prompt version: its system prompt and arguments differ from
 * the API's, so an analysis made on one transport isn't served for the other. Bump it as above,
 * with CLAUDE_CODE_FINGERPRINT.
 */
export const CLAUDE_CODE_PROMPT_VERSION = 26;
export const CLAUDE_CODE_FINGERPRINT = "c59bb92cf36011e4";
/** The same, of a run with something to read, which the others send nothing of. */
export const CLAUDE_CODE_READER_FINGERPRINT = "b186e67ad4e07ba6";
export const CLAUDE_CODE_TOUR_FINGERPRINT = "401596da5bce3bac";
/** The same, of a run that can search, without the tour and with it; no other run sends them. */
export const CLAUDE_CODE_SEARCH_FINGERPRINT = "2ec7f4734b3af81d";
export const CLAUDE_CODE_SEARCH_TOUR_FINGERPRINT = "9a2885c593691195";

/** An effort for every pass, in place of each pass's own, is named after the model. */
export const claudeCodeVersion = (model: string, effort?: string): string =>
  `claude-code/${model}${effort === undefined ? "" : `@${effort}`}/p${CLAUDE_CODE_PROMPT_VERSION}`;

export const CLAUDE_CODE_VERSION = claudeCodeVersion(MODEL);
