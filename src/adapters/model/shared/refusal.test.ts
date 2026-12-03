import { describe, expect, it } from "vitest";
import { describeRefusal } from "./refusal.ts";

describe("describeRefusal", () => {
  // The messages Claude Code 2.1.303 and opencode 2.3.0 gave in evals/spikes/harness-read-tool.
  it.each([
    [
      "File does not exist. Note: your current working directory is /work.",
      "the file doesn't exist",
    ],
    ["<tool_use_error>File does not exist.</tool_use_error>", "the file doesn't exist"],
    ["File not found: /work/docs/none.md", "the file doesn't exist"],
    ["EISDIR: illegal operation on a directory, read", "it's a folder, not a file"],
    [
      "/outside/canary.md is outside /work; --restricted confines the file tools to the working directory.",
      "it's outside the harness, which is all the tool may read",
    ],
    [
      "/work/link.md resolves through a symlink to /outside/canary.md, which is outside /work; --restricted confines the file tools to the working directory.",
      "it's a link to /outside/canary.md, outside the harness",
    ],
    [
      "Claude requested permissions to read from /etc/hosts, but you haven't granted it yet.",
      "it's outside the harness, which is all the tool may read",
    ],
    [
      "Permission denied: external_directory",
      "it's outside the harness, which is all the tool may read",
    ],
    ["Permission denied: read", "it isn't one of the harness's files"],
    [
      "File content (29315 tokens) exceeds maximum allowed tokens (25000). Use offset and limit to read it in parts.",
      "it's 29,315 tokens, over the 25,000 the tool gives at once, so it has to be read in parts",
    ],
  ])("says %j as %j", (message, description) => {
    expect(describeRefusal(message)).toBe(description);
  });

  it("keeps a message it doesn't know whole, without Claude Code's tags", () => {
    expect(
      describeRefusal(
        "<tool_use_error>InputValidationError: limit must be\n a number</tool_use_error>",
      ),
    ).toBe("InputValidationError: limit must be a number");
  });

  it("says when the tool gave no reason", () => {
    expect(describeRefusal(" <tool_use_error></tool_use_error> ")).toBe("the tool gave no reason");
  });
});
