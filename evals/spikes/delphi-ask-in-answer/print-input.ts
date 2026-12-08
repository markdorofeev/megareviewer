// Prints the rendered PR a variant's passes read: node evals/spikes/delphi-ask-in-answer/print-input.ts <variant>
import { renderInput } from "../../../src/adapters/model/shared/render-input.ts";
import { analysisInput, type VariantName } from "./fixture.ts";

const input = await analysisInput((process.argv[2] ?? "rename") as VariantName);
console.log(renderInput(input));
