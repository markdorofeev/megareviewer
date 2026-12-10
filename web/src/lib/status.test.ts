import { describe, expect, it } from "vitest";
import { POINT_TONE, SEVERITY_STATUS, SEVERITY_WORD } from "./status.ts";

describe("a finding's severity", () => {
  const severities = ["blocking", "major", "minor"] as const;

  it("is one color whatever the severity, told by its glyph", () => {
    const tones = severities.map((severity) => POINT_TONE[severity]);
    expect(new Set(tones.map((tone) => tone.text))).toEqual(new Set(["text-finding"]));
    expect(new Set(tones.map((tone) => tone.bar))).toEqual(new Set(["bg-finding"]));
    expect(severities.map((severity) => SEVERITY_STATUS[severity].glyph)).toEqual(["■", "▲", "●"]);
    expect(POINT_TONE.mismatch.text).not.toContain("finding");
  });

  it("fills blocking's chip and word, and leaves major's and minor's on the surface", () => {
    expect(SEVERITY_STATUS.blocking.className).toContain("bg-finding");
    expect(SEVERITY_STATUS.blocking.className).toContain("text-finding-foreground");
    expect(SEVERITY_WORD.blocking).toContain("bg-finding");
    for (const severity of ["major", "minor"] as const) {
      expect(SEVERITY_STATUS[severity].className).not.toContain("bg-");
      expect(SEVERITY_WORD[severity]).toBe("text-finding");
    }
  });
});
