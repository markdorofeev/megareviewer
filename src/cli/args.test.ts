import { describe, expect, it } from "vitest";
import { parseCliArgs } from "./args.ts";

describe("parseCliArgs", () => {
  it.each([
    [
      [],
      {
        kind: "serve",
        pullRequest: null,
        port: 0,
        open: true,
        checkout: null,
        search: true,
        download: true,
      },
    ],
    [
      ["--port", "4823"],
      {
        kind: "serve",
        pullRequest: null,
        port: 4823,
        open: true,
        checkout: null,
        search: true,
        download: true,
      },
    ],
    [
      ["--port=0", "--no-open"],
      {
        kind: "serve",
        pullRequest: null,
        port: 0,
        open: false,
        checkout: null,
        search: true,
        download: true,
      },
    ],
    [["doctor"], { kind: "doctor", checkout: null, search: true, download: true }],
    [
      ["doctor", "--checkout", "../shop"],
      { kind: "doctor", checkout: "../shop", search: true, download: true },
    ],
    [
      ["--checkout=/src/shop"],
      {
        kind: "serve",
        pullRequest: null,
        port: 0,
        open: true,
        checkout: "/src/shop",
        search: true,
        download: true,
      },
    ],
    [
      ["--no-search"],
      {
        kind: "serve",
        pullRequest: null,
        port: 0,
        open: true,
        checkout: null,
        search: false,
        download: true,
      },
    ],
    [["doctor", "--no-search"], { kind: "doctor", checkout: null, search: false, download: true }],
    [
      ["--no-download"],
      {
        kind: "serve",
        pullRequest: null,
        port: 0,
        open: true,
        checkout: null,
        search: true,
        download: false,
      },
    ],
    [
      ["doctor", "--no-download"],
      { kind: "doctor", checkout: null, search: true, download: false },
    ],
    [
      ["https://github.com/Acme/Shop/pull/128/files", "--no-open"],
      {
        kind: "serve",
        pullRequest: { repo: { host: "github", owner: "acme", repo: "shop" }, number: 128 },
        port: 0,
        open: false,
        checkout: null,
        search: true,
        download: true,
      },
    ],
    [
      ["--port", "4823", "bitbucket.org/acme-team/billing.api/pull-requests/57"],
      {
        kind: "serve",
        pullRequest: {
          repo: { host: "bitbucket", owner: "acme-team", repo: "billing.api" },
          number: 57,
        },
        port: 4823,
        open: true,
        checkout: null,
        search: true,
        download: true,
      },
    ],
    [["--version"], { kind: "version" }],
    [["--help"], { kind: "help" }],
    [["-h"], { kind: "help" }],
    [["doctor", "--help"], { kind: "help" }],
  ])("parses %j", (argv, command) => {
    expect(parseCliArgs(argv)).toEqual({ ok: true, value: command });
  });

  it.each([
    [["--verbose"], "Unknown option '--verbose'"],
    [["--port"], "--port"],
    [["--port", "80a"], "--port must be a number from 0 to 65535"],
    [["--port", "65536"], "--port must be a number from 0 to 65535"],
    [["--port", "-1"], "--port"],
    [["serve"], "Unknown command: serve"],
    [
      ["https://gitlab.com/acme/shop/-/merge_requests/1"],
      "Not a GitHub or Bitbucket Cloud pull request link: https://gitlab.com/acme/shop/-/merge_requests/1",
    ],
    [["https://github.com/acme/shop"], "Not a GitHub or Bitbucket Cloud pull request link"],
    [["https://github.com/acme/shop/pull/1", "now"], "Unexpected argument: now"],
    [["--version", "https://github.com/acme/shop/pull/1"], "--version takes no other arguments"],
    [["doctor", "https://github.com/acme/shop/pull/1"], "Unexpected argument"],
    [["doctor", "now"], "Unexpected argument: now"],
    [
      ["doctor", "--no-open"],
      "doctor takes no options but --checkout, --no-search and --no-download",
    ],
    [["--checkout"], "--checkout"],
    [["--checkout="], "--checkout needs a directory"],
    [["--version", "--checkout", "."], "--version takes no other arguments"],
    [["--ai"], "Unknown option '--ai'"],
    [["--ai-via", "api"], "Unknown option '--ai-via'"],
    [["--version", "--no-search"], "--version takes no other arguments"],
    [["--no-search=yes"], "--no-search"],
    [["--version", "--no-download"], "--version takes no other arguments"],
    [["--no-download=yes"], "--no-download"],
    [["--version", "--port", "1"], "--version takes no other arguments"],
    [["doctor", "--version"], "--version takes no other arguments"],
    [["--no-open=yes"], "--no-open"],
  ])("rejects %j", (argv, message) => {
    const result = parseCliArgs(argv);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain(message);
  });
});
