import { describe, expect, it } from "vitest";
import { tableOf } from "./clipboard-table.ts";

describe("tableOf", () => {
  it("reads a spreadsheet's table, its style and line breaks aside", () => {
    const html =
      "<meta charset='utf-8'><style>td { color: red }</style><table><tr><th>Name</th><th>Note</th></tr><tr><td>a</td><td>one<br>two</td></tr></table>";
    expect(tableOf(html)).toEqual([
      ["Name", "Note"],
      ["a", "one two"],
    ]);
  });

  it("reads nothing but a table alone", () => {
    expect(tableOf("<p>words</p>")).toBeNull();
    expect(tableOf("<p>Code:</p><table><tr><td>1</td><td>x</td></tr></table>")).toBeNull();
    expect(
      tableOf("<table><tr><td>a</td></tr></table><table><tr><td>b</td></tr></table>"),
    ).toBeNull();
    expect(tableOf("<table></table>")).toBeNull();
  });
});
