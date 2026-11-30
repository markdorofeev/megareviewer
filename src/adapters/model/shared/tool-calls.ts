import type { Logger } from "../../../application/ports/index.ts";

/** A tool the model called, as its transport showed it: allowed, refused or the one it was stopped on. */
export interface ToolCall {
  readonly tool: string;
  /** The model's, so untrusted. */
  readonly input: unknown;
}

/** Where a call was made: a pass, or a call of its own ("guardrails", "suggestion"). */
export interface ToolCallPlace {
  readonly transport: "claude-code" | "api" | "codex" | "opencode";
  readonly pass?: string;
  readonly call?: string;
}

/** A line for each call, so the log shows everything a model run tried to use. */
export const toolCallLogger =
  (logger: Logger, place: ToolCallPlace) =>
  ({ tool, input }: ToolCall): void =>
    logger.info("Model tool call", { ...place, tool, input });
