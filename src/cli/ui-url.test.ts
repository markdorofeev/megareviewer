import { describe, expect, it } from "vitest";
import { uiUrl } from "./ui-url.ts";

describe("uiUrl", () => {
  it("opens the picker without a PR", () => {
    expect(uiUrl({ port: 4823, token: "s3cret", pullRequest: null })).toBe(
      "http://127.0.0.1:4823/?token=s3cret",
    );
  });

  it("opens the address that starts a PR's analysis", () => {
    const pullRequest = {
      repo: { host: "bitbucket", owner: "acme-team", repo: "billing.api" },
      number: 57,
    } as const;
    expect(uiUrl({ port: 4823, token: "s3cret", pullRequest })).toBe(
      "http://127.0.0.1:4823/pr/bitbucket/acme-team/billing.api/57?token=s3cret",
    );
  });
});
