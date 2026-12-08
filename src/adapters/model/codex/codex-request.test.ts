import { describe, expect, it } from "vitest";
import { smallFeatureInput } from "../../../application/testing/index.ts";
import { MODEL_STAGES, ModelPass } from "../../../domain/review/index.ts";
import { fnv1a64 } from "../../../domain/shared/index.ts";
import { withHarness } from "../shared/fixtures/guidance.ts";
import { GUARDRAIL_CALL } from "../shared/guardrail-call.ts";
import { passAnswerFormat } from "../shared/output-schema.ts";
import { clarificationMessage } from "../shared/prompts/clarification.ts";
import { passMessage } from "../shared/prompts/passes.ts";
import { renderInput } from "../shared/render-input.ts";
import {
  codexOneCallRequest,
  codexRequest,
  DISABLED_FEATURES,
  INSTRUCTIONS_FILE,
  reviewerCodexHome,
  SCHEMA_FILE,
} from "./codex-request.ts";
import { codexEffort } from "./models.ts";
import {
  CODEX_FINGERPRINT,
  CODEX_PROMPT_VERSION,
  CODEX_SEARCH_FINGERPRINT,
  CODEX_SEARCH_TOUR_FINGERPRINT,
  CODEX_TOUR_FINGERPRINT,
  codexVersion,
} from "./version.ts";

/**
 * The review's two passes, or with the tour every pass, the steps pass among them, then a question
 * about a point after them.
 */
const requests = (model = "gpt-6-luna", tour = false) => [
  ...(tour ? ModelPass.options : MODEL_STAGES).map((pass) =>
    codexRequest(
      pass,
      renderInput(smallFeatureInput),
      passMessage(pass, ["problem"]),
      model,
      // A home of a fixed path, so the fingerprints don't depend on the machine.
      { codexHome: "/me/.codex", ...(tour ? { tour } : {}) },
    ),
  ),
  codexRequest(
    "clarification",
    renderInput(smallFeatureInput),
    clarificationMessage(
      {
        kind: "mismatch",
        mismatchKind: "unrequested",
        description: "The rate limit is raised.",
        paths: ["config/app.yaml"],
      },
      [],
      "Why does it matter?",
      "union",
    ),
    model,
    { codexHome: "/me/.codex", ...(tour ? { tour } : {}) },
  ),
];

/** The same, for a run with a harness to read, which every pass can ask for. */
const reading = (model = "gpt-6-luna") => {
  const input = withHarness(smallFeatureInput);
  return MODEL_STAGES.map((pass) =>
    codexRequest(
      pass,
      renderInput(input, "answer"),
      passMessage(pass, undefined, input, undefined, "answer"),
      model,
      { codexHome: "/me/.codex", reads: true },
    ),
  );
};

const valueAfter = (args: readonly string[], flag: string) => args[args.indexOf(flag) + 1];

describe("codexRequest", () => {
  it.each([false, true])(
    "sends a question the passes' instructions, schema and arguments, its message alone its own (tour: %s)",
    (tour) => {
      const all = requests("gpt-6-luna", tour);
      const intent = all[0];
      const question = all.at(-1);
      // The intent runs at medium, as a question does.
      expect(question?.args("/tmp/run")).toEqual(intent?.args("/tmp/run"));
      expect(question?.files).toEqual(intent?.files);
      expect(question?.stdin).toMatch(/^Task: clarification\./);
    },
  );

  it("locks the session down: read-only sandbox, no user config, every tool feature off", () => {
    const args = requests()[0]?.args("/tmp/run") ?? [];
    expect(args.slice(0, 1)).toEqual(["exec"]);
    expect(valueAfter(args, "--model")).toBe("gpt-6-luna");
    expect(valueAfter(args, "--sandbox")).toBe("read-only");
    expect(valueAfter(args, "--cd")).toBe("/tmp/run/work");
    expect(valueAfter(args, "--output-schema")).toBe("/tmp/run/schema.json");
    expect(args).toContain("model_instructions_file=/tmp/run/instructions.md");
    for (const flag of ["--ephemeral", "--ignore-user-config", "--ignore-rules", "--json"]) {
      expect(args).toContain(flag);
    }
    expect(args).toContain("web_search=disabled");
    expect(args).toContain("project_doc_max_bytes=0");
    const disabled = args.flatMap((arg, index) => (args[index - 1] === "--disable" ? [arg] : []));
    expect(disabled).toEqual([...DISABLED_FEATURES]);
    expect(disabled).toContain("code_mode_host");
    expect(args.at(-1)).toBe("-");
  });

  it("sends each pass and a question at its own effort, and the model asked for", () => {
    const efforts = requests("gpt-6-sol").map((request) => {
      const args = request.args("/tmp/run");
      return [valueAfter(args, "--model"), args.find((arg) => arg.startsWith("model_reasoning"))];
    });
    expect(efforts).toEqual([
      ["gpt-6-sol", "model_reasoning_effort=medium"],
      ["gpt-6-sol", "model_reasoning_effort=high"],
      ["gpt-6-sol", "model_reasoning_effort=medium"],
    ]);
  });

  it("keeps the cached part byte-identical across the passes of one input, and a question", () => {
    const all = requests();
    expect(new Set(all.map((request) => JSON.stringify(request.files))).size).toBe(1);
    expect(all[0]?.files[INSTRUCTIONS_FILE]).toContain("<pull_request_data>");
    const withoutEffort = all.map((request) =>
      request.args("/tmp/run").filter((arg) => !arg.startsWith("model_reasoning_effort=")),
    );
    expect(new Set(withoutEffort.map((args) => JSON.stringify(args))).size).toBe(1);
    expect(all.map((request) => /^Task: (\w+)/m.exec(request.stdin)?.[1])).toEqual([
      ...MODEL_STAGES,
      "clarification",
    ]);
  });
});

describe("a pass that can ask to read", () => {
  it("answers through the schema with the variant that asks, the same for every pass", () => {
    const schemas = reading().map((request) => request.files[SCHEMA_FILE]);
    expect(new Set(schemas).size).toBe(1);
    expect(schemas[0]).toContain('"const":"read"');
    expect(requests()[0]?.files[SCHEMA_FILE]).not.toContain('"const":"read"');
  });

  it("keeps its session, in the run's home, so it can be resumed", () => {
    expect(reading()[0]?.args("/tmp/run")).not.toContain("--ephemeral");
  });

  it("is resumed with the same lockdown, in the work directory", () => {
    const request = reading()[1];
    const first = request?.args("/tmp/run") ?? [];
    const next = request?.resume("0199-thread", "<harness_reads>");
    const args = next?.args("/tmp/run") ?? [];
    expect(args.slice(0, 2)).toEqual(["exec", "resume"]);
    expect(args.slice(-3)).toEqual(["--json", "0199-thread", "-"]);
    expect(args).toContain('sandbox_mode="read-only"');
    expect(args).not.toContain("--sandbox");
    expect(args).not.toContain("--cd");
    expect(args).not.toContain("--ephemeral");
    for (const flag of [
      "--ignore-user-config",
      "--ignore-rules",
      "--skip-git-repo-check",
      "web_search=disabled",
      "project_doc_max_bytes=0",
      "model_instructions_file=/tmp/run/instructions.md",
    ]) {
      expect(args).toContain(flag);
    }
    for (const flag of ["--model", "--output-schema"]) {
      expect(valueAfter(args, flag)).toBe(valueAfter(first, flag));
    }
    expect(args.find((arg) => arg.startsWith("model_reasoning"))).toBe(
      first.find((arg) => arg.startsWith("model_reasoning")),
    );
    const disabled = args.flatMap((arg, index) => (args[index - 1] === "--disable" ? [arg] : []));
    expect(disabled).toEqual([...DISABLED_FEATURES]);
    expect(next?.workDir).toBe("work");
    expect(next?.stdin).toBe("<harness_reads>");
  });
});

describe("Codex's home", () => {
  const signIn = {
    "home/auth.json": "/me/.codex/auth.json",
    "home/auth.json.lock": "/me/.codex/auth.json.lock",
    "home/auth.lock": "/me/.codex/auth.lock",
    "home/installation_id": "/me/.codex/installation_id",
  };

  it("is one of the run's own, which links only the reviewer's sign-in, so not their AGENTS.md", () => {
    const request = codexRequest("intent", "data", "task", "gpt-6-luna", {
      codexHome: "/me/.codex",
    });
    expect(request.dirs).toEqual(["work", "home"]);
    expect(request.links).toEqual(signIn);
    expect(request.env("/tmp/run")).toEqual({ CODEX_HOME: "/tmp/run/home" });
  });

  it("is the same for a call of its own", () => {
    const call = codexOneCallRequest(GUARDRAIL_CALL, "message", "gpt-6-luna", [], "/me/.codex");
    expect(call.links).toEqual(signIn);
    expect(call.env("/tmp/run")).toEqual({ CODEX_HOME: "/tmp/run/home" });
  });

  it("links the sign-in from CODEX_HOME, else ~/.codex", () => {
    expect(reviewerCodexHome({ CODEX_HOME: "/work/.codex" }, "/me")).toBe("/work/.codex");
    expect(reviewerCodexHome({ CODEX_HOME: "" }, "/me")).toBe("/me/.codex");
    expect(reviewerCodexHome({}, "/me")).toBe("/me/.codex");
  });
});

describe("codexEffort", () => {
  it("keeps an effort the model accepts, else takes the nearest, the lower on a tie", () => {
    expect(codexEffort(["low", "medium", "high"], "high")).toBe("high");
    expect(codexEffort(["low", "xhigh"], "medium")).toBe("low");
    expect(codexEffort(["xhigh", "max"], "high")).toBe("xhigh");
    expect(codexEffort([], "medium")).toBe("medium");
  });
});

describe("prompt version", () => {
  it("is bumped whenever the instructions, rendering, schema or arguments change", () => {
    const current = fnv1a64(
      JSON.stringify(
        [...requests(), ...reading()].map((request) => ({
          ...request,
          args: request.args("/tmp/run"),
          resume: request.resume("thread", "").args("/tmp/run"),
          env: request.env("/tmp/run"),
        })),
      ),
    );
    expect(
      current,
      `The prompts or arguments changed. Bump CODEX_PROMPT_VERSION in version.ts (now ` +
        `${CODEX_PROMPT_VERSION}) and set CODEX_FINGERPRINT to "${current}".`,
    ).toBe(CODEX_FINGERPRINT);
  });

  it("is bumped whenever a run with the tour changes its requests", () => {
    const current = fnv1a64(
      JSON.stringify(
        requests("gpt-6-luna", true).map((request) => ({
          ...request,
          args: request.args("/tmp/run"),
          env: request.env("/tmp/run"),
        })),
      ),
    );
    expect(
      current,
      `A run with the tour changed its requests. Bump CODEX_PROMPT_VERSION in version.ts (now ` +
        `${CODEX_PROMPT_VERSION}) and set CODEX_TOUR_FINGERPRINT to "${current}".`,
    ).toBe(CODEX_TOUR_FINGERPRINT);
  });

  it("sends every pass of a run that can search the union with the variant, and is versioned", () => {
    for (const [tour, fingerprint, name] of [
      [false, CODEX_SEARCH_FINGERPRINT, "CODEX_SEARCH_FINGERPRINT"],
      [true, CODEX_SEARCH_TOUR_FINGERPRINT, "CODEX_SEARCH_TOUR_FINGERPRINT"],
    ] as const) {
      const all = [
        ...(tour ? ModelPass.options : MODEL_STAGES).map((pass) =>
          codexRequest(
            pass,
            renderInput(smallFeatureInput, "answer"),
            passMessage(pass, ["problem"], undefined, undefined, "answer", pass === "findings"),
            "gpt-6-luna",
            { codexHome: "/me/.codex", search: true, ...(tour ? { tour } : {}) },
          ),
        ),
        codexRequest(
          "clarification",
          renderInput(smallFeatureInput, "answer"),
          clarificationMessage(
            { kind: "mismatch", mismatchKind: "unrequested", description: "D.", paths: ["a.ts"] },
            [],
            "Why?",
            "union",
          ),
          "gpt-6-luna",
          { codexHome: "/me/.codex", search: true, ...(tour ? { tour } : {}) },
        ),
      ];
      const schemas = new Set(all.map((request) => request.files[SCHEMA_FILE]));
      expect(schemas.size).toBe(1);
      expect(JSON.parse([...schemas][0] ?? "")).toEqual(passAnswerFormat(tour, false, true).schema);
      expect(new Set(all.map((request) => request.files[INSTRUCTIONS_FILE])).size).toBe(1);
      const current = fnv1a64(
        JSON.stringify(
          all.map((request) => ({
            ...request,
            args: request.args("/tmp/run"),
            resume: request.resume("thread", "").args("/tmp/run"),
            env: request.env("/tmp/run"),
          })),
        ),
      );
      expect(
        current,
        `A run that can search changed its requests. Bump CODEX_PROMPT_VERSION in version.ts (now ` +
          `${CODEX_PROMPT_VERSION}) and set ${name} to "${current}".`,
      ).toBe(fingerprint);
    }
  });

  it("names the model, and an effort for every pass", () => {
    expect(codexVersion("gpt-6-luna")).toBe(`codex/gpt-6-luna/p${CODEX_PROMPT_VERSION}`);
    expect(codexVersion("gpt-6-luna", "low")).toBe(`codex/gpt-6-luna@low/p${CODEX_PROMPT_VERSION}`);
  });
});
