import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { HarnessRead } from "../../../domain/review/index.ts";
import { readHarnessFile } from "../shared/harness-read.ts";

/** The one tool of a pass with something to read. megareviewer serves it, so it reaches no disk. */
export const READ_FILE: Anthropic.Beta.Messages.BetaTool = {
  name: "read_file",
  description:
    "Reads one of the files listed in <readable_files>, whole or by lines. Nothing else can be read.",
  input_schema: {
    type: "object",
    properties: {
      path: { type: "string", description: "The path its line in <readable_files> starts with." },
      first_line: {
        type: "integer",
        description: "The first line to read. Without it, from the start of the file.",
      },
      last_line: {
        type: "integer",
        description: "The last line to read. Without it, to the end of the file.",
      },
    },
    required: ["path"],
    additionalProperties: false,
  },
};

const PathInput = z.object({ path: z.string() });

export interface ToolUse {
  readonly id: string;
  readonly name: string;
  /** The model's, so untrusted. */
  readonly input: unknown;
}

export interface ServedUse {
  readonly result: Anthropic.Beta.Messages.BetaToolResultBlockParam;
  /** Null for a use that names no file. */
  readonly read: HarnessRead | null;
}

/**
 * One use of the tool in the call's `round`th round of reading, answered from the run's files:
 * what it asked for, or why it can't have it.
 */
export const serveRead = (
  use: ToolUse,
  files: ReadonlyMap<string, string>,
  round: number,
): ServedUse => {
  const asked = PathInput.safeParse(use.input);
  if (use.name !== READ_FILE.name || !asked.success) {
    return {
      result: {
        type: "tool_result",
        tool_use_id: use.id,
        is_error: true,
        content: `Use ${READ_FILE.name} with the path of a file to read.`,
      },
      read: null,
    };
  }
  const served = readHarnessFile(files, asked.data.path, use.input, round);
  return {
    result:
      "text" in served
        ? { type: "tool_result", tool_use_id: use.id, content: served.text }
        : { type: "tool_result", tool_use_id: use.id, is_error: true, content: served.refused },
    read: served.read,
  };
};
