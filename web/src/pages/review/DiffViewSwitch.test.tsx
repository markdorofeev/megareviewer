import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DiffViewSwitch } from "./DiffViewSwitch.tsx";

describe("DiffViewSwitch", () => {
  it("presses the current view and reports the other one", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<DiffViewSwitch value="unified" onChange={onChange} />);
    expect(screen.getByRole("button", { name: "Unified" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    await user.click(screen.getByRole("button", { name: "Side by side" }));
    expect(onChange).toHaveBeenCalledWith("split");
    await user.click(screen.getByRole("button", { name: "Unified" }));
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});
