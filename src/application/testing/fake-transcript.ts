import type { Result } from "../../domain/shared/index.ts";
import type { CallOptions } from "../ports/index.ts";

/** What a fake hands over as a call's transcript: what it was asked, and what it answered. */
export const fakeTranscript = (
  options: CallOptions | undefined,
  asked: string,
  answer: Result<unknown, { readonly message: string }>,
): void => {
  options?.onTranscript?.({
    transport: "Fake",
    entries: [
      { kind: "user", text: asked },
      answer.ok
        ? { kind: "text", text: JSON.stringify(answer.value) }
        : { kind: "transport", label: "Error", text: answer.error.message },
    ],
  });
};
