import { describe, expect, it } from "vitest";
import {
  FakeGitHost,
  smallFeature,
  smallFeatureAnalysis,
  smallFeaturePushed,
} from "../testing/index.ts";
import { diffToCarryTo } from "./current-diff.ts";

const { headFiles: _, ...changes } = smallFeaturePushed;
const pushed = { ...smallFeature.pullRequest, ...changes };
const github = new FakeGitHost({ host: "github" });
const bitbucket = new FakeGitHost({ host: "bitbucket" });

describe("diffToCarryTo", () => {
  it("moves nothing while the head is the analyzed one", () => {
    for (const host of [github, bitbucket]) {
      expect(diffToCarryTo(smallFeatureAnalysis, smallFeature.pullRequest, host)).toEqual({
        ok: true,
        value: null,
      });
    }
  });

  it("moves to the new diff after any push on a host that takes comments only there", () => {
    expect(diffToCarryTo(smallFeatureAnalysis, pushed, github)).toEqual({ ok: true, value: null });
    expect(diffToCarryTo(smallFeatureAnalysis, pushed, bitbucket)).toMatchObject({
      ok: true,
      value: { headSha: smallFeaturePushed.headSha },
    });
  });

  it("moves to the new diff anywhere once the analyzed commit is gone", () => {
    const rewritten = { ...pushed, commits: pushed.commits.slice(-1) };
    expect(diffToCarryTo(smallFeatureAnalysis, rewritten, github)).toMatchObject({
      ok: true,
      value: { headSha: smallFeaturePushed.headSha },
    });
  });
});
