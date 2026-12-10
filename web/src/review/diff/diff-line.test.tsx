import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HunkId } from "../../../../src/domain/diff/index.ts";
import type { PointTone } from "../../lib/status.ts";
import { DiffLine, type LineMark, type LineMarkKind, segments } from "./diff-line.tsx";
import type { ViewLine } from "./rows.ts";

const line = (overrides: Partial<ViewLine> = {}): ViewLine => ({
  key: "h:0",
  hunkId: HunkId.parse("h_0000000000000001"),
  kind: "add",
  oldNo: null,
  newNo: 7,
  text: "  return save(host);",
  tokens: [
    { text: "  ", type: null },
    { text: "return", type: "keyword" },
    { text: " sa", type: null },
    { text: "ve", type: "function" },
    { text: "(host);", type: null },
  ],
  wordRanges: [],
  notes: [],
  ...overrides,
});

const mark = (start: number, end: number): LineMark => ({
  start,
  end,
  render: (code) => <u data-mark={start}>{code}</u>,
});

describe("segments", () => {
  it("cuts at the edges of marks, without counting them as changed", () => {
    expect(
      segments(
        "ab cd",
        [{ text: "ab cd", type: null }],
        [{ start: 0, end: 1 }],
        [{ start: 3, end: 5 }],
      ),
    ).toEqual([
      { text: "a", type: null, changed: true, start: 0 },
      { text: "b ", type: null, changed: false, start: 1 },
      { text: "cd", type: null, changed: false, start: 3 },
    ]);
  });
});

describe("DiffLine marks", () => {
  it("wraps a mark's range across syntax tokens and changed words", () => {
    const { container } = render(
      <DiffLine line={line({ wordRanges: [{ start: 9, end: 11 }] })} marks={[mark(9, 13)]} />,
    );
    const marked = container.querySelector("u[data-mark='9']");
    expect(marked?.textContent).toBe("save");
    expect(marked?.querySelector("[data-changed]")?.textContent).toBe("sa");
    expect(marked?.querySelector(".text-syntax-function")?.textContent).toBe("ve");
    expect(container.querySelector("[role=gridcell]:last-child")?.textContent).toContain(
      "  return save(host);",
    );
  });

  it("wraps each mark apart, leaving the rest of the line as it was", () => {
    const { container } = render(
      <DiffLine line={line({ tokens: null, text: "f(g(x))" })} marks={[mark(0, 1), mark(2, 3)]} />,
    );
    expect([...container.querySelectorAll("u")].map((one) => one.textContent)).toEqual(["f", "g"]);
    const unmarked = render(<DiffLine line={line({ tokens: null, text: "f(g(x))" })} />);
    expect(unmarked.container.querySelector("u")).toBeNull();
    expect(unmarked.container.textContent).toBe(container.textContent);
  });
});

describe("a point's mark", () => {
  const cells = (container: HTMLElement) => [
    ...container.querySelectorAll<HTMLElement>("[role=gridcell]"),
  ];
  const marked = (container: HTMLElement) =>
    cells(container).filter((cell) => cell.dataset.pointMark !== undefined);

  it("is on the number beside the code, and no other cell", () => {
    const { container } = render(
      <DiffLine line={line({ kind: "context", oldNo: 6, newNo: 7 })} pointKind="step" />,
    );
    const [old, current] = cells(container);
    expect(marked(container)).toEqual([current]);
    expect(current?.dataset.pointMark).toBe("step");
    expect(old?.dataset.pointMark).toBeUndefined();
  });

  it("is on the old number in the old side of a split", () => {
    const { container } = render(
      <DiffLine
        line={line({ kind: "del", oldNo: 6, newNo: null })}
        layout="split-old"
        pointKind="major"
      />,
    );
    expect(marked(container).map((cell) => cell.textContent)).toEqual(["6"]);
  });

  it("takes the finding's amber whatever its severity, and grey for a mismatch", () => {
    const of = (kind: LineMarkKind) =>
      marked(render(<DiffLine line={line()} pointKind={kind} />).container)[0]?.className ?? "";
    for (const severity of ["blocking", "major", "minor"] as const) {
      expect(of(severity)).toContain("text-finding");
      expect(of(severity)).toContain("before:bg-finding-bg");
    }
    expect(of("mismatch")).not.toContain("finding");
    expect(of("mismatch")).toContain("before:bg-muted");
  });

  it("flags the end of the lines with the severity's glyph, and a mismatch with the bug", () => {
    const flag = (tone: PointTone | null) =>
      render(<DiffLine line={line()} flag={tone} />).container.querySelector(
        "[data-slot=finding-flag]",
      );
    expect(flag("blocking")?.textContent).toBe("■");
    expect(flag("major")?.textContent).toBe("▲");
    expect(flag("minor")?.textContent).toBe("●");
    expect(flag("major")?.getAttribute("class")).toContain("text-finding");
    expect(flag("mismatch")?.tagName.toLowerCase()).toBe("svg");
    expect(flag("mismatch")?.getAttribute("class")).toContain("text-muted-foreground");
    expect(flag(null)).toBeNull();
  });

  it("leaves the edge bar to the focus, the open comment box and selected lines", () => {
    const row = (props: { focused?: boolean; marked?: boolean; selected?: boolean }) =>
      render(<DiffLine line={line()} pointKind="major" {...props} />).container.querySelector(
        "[role=row]",
      )?.className ?? "";
    expect(row({})).not.toMatch(/after:w-\[3px\]/);
    expect(row({ focused: true })).toMatch(/after:bg-ring/);
    expect(row({ marked: true })).toMatch(/after:bg-ring/);
    expect(row({ selected: true })).toMatch(/after:bg-ring/);
  });

  it("leaves a selected line's background the diff's: a rail, no wash", () => {
    const row = render(<DiffLine line={line()} selected />).container.querySelector("[role=row]");
    expect(row?.getAttribute("aria-selected")).toBe("true");
    expect(row?.className).toContain("bg-diff-add-bg");
    expect(row?.className).not.toMatch(/before:bg-primary/);
  });
});

describe("the comment button on a line's number", () => {
  const numbered = (overrides: Partial<ViewLine> = {}, flagged = false) => {
    const { container } = render(
      <DiffLine
        line={line(overrides)}
        flag={flagged ? "major" : null}
        numberButton={{ side: "new", label: "Comment on line 7", onClick: () => {} }}
      />,
    );
    const button = container.querySelector("button");
    if (button === null) throw new Error("no number button");
    return {
      row: container.querySelector("[role=row]"),
      classes: button.className.split(" "),
      flag: container.querySelector("[data-slot=finding-flag]"),
    };
  };
  const plusOnRow = "group-hover/line:before:content-['+']";

  it("shows only a quiet plus while the pointer is on the row, and fills on its own hover or focus", () => {
    const { row, classes } = numbered();
    expect(row?.className).not.toMatch(/cursor-pointer|hover:before/);
    expect(classes).toContain(plusOnRow);
    expect(classes).toContain("before:text-muted-foreground");
    expect(classes.filter((one) => one.startsWith("group-hover/line:bg"))).toEqual([]);
    for (const on of ["hover", "focus-visible"]) {
      expect(classes).toContain(`${on}:bg-primary`);
      expect(classes).toContain(`${on}:text-primary-foreground`);
      expect(classes).toContain(`${on}:before:content-['+']`);
      expect(classes).toContain(`${on}:before:text-primary-foreground`);
    }
  });

  it("has no plus from 10,000, where the cell has no room for it", () => {
    expect(numbered({ newNo: 10_000 }).classes.filter((one) => one.includes("content"))).toEqual(
      [],
    );
    expect(numbered({ newNo: 9_999 }).classes).toContain(plusOnRow);
  });

  it("keeps a finding's bug on the row's hover, and gives way to the plus on the number's", () => {
    const { classes, flag } = numbered({}, true);
    expect(classes).not.toContain(plusOnRow);
    expect(classes).toContain("hover:before:content-['+']");
    expect(flag?.getAttribute("class")).toContain("peer-hover/number:hidden");
    expect(flag?.getAttribute("class")).not.toContain("group-hover/line:hidden");
    // Past three digits the bug isn't drawn, so the plus is.
    expect(numbered({ newNo: 1_000 }, true).classes).toContain(plusOnRow);
  });
});
