import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { StudioSwitch } from "./StudioSwitch";

describe("StudioSwitch", () => {
  it("renders role=switch with aria-checked, mc-focus-ring, mc-hit-target, and high-contrast unchecked border", () => {
    const onCheckedChange = vi.fn();
    const { rerender } = render(
      <StudioSwitch
        checked={false}
        onCheckedChange={onCheckedChange}
        aria-label="Single-character shortcuts"
        showStateLabel
      />,
    );

    const toggle = screen.getByRole("switch", { name: "Single-character shortcuts" });
    expect(toggle).toHaveAttribute("type", "button");
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(toggle.className).toContain("mc-focus-ring");
    expect(toggle.className).toContain("mc-hit-target");
    expect(toggle.className).toContain("border-[var(--mc-control-border)]");
    expect(screen.getByText("Off")).toHaveAttribute("aria-hidden", "true");

    fireEvent.click(toggle);
    expect(onCheckedChange).toHaveBeenCalledWith(true);

    rerender(
      <StudioSwitch
        checked={true}
        onCheckedChange={onCheckedChange}
        aria-label="Single-character shortcuts"
        showStateLabel
      />,
    );
    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("On")).toHaveAttribute("aria-hidden", "true");

    fireEvent.click(toggle);
    expect(onCheckedChange).toHaveBeenCalledWith(false);
  });

  it("does not fire onCheckedChange when disabled", () => {
    const onCheckedChange = vi.fn();
    render(
      <StudioSwitch
        checked={false}
        disabled
        onCheckedChange={onCheckedChange}
        aria-label="Disabled toggle"
      />,
    );

    const toggle = screen.getByRole("switch", { name: "Disabled toggle" });
    expect(toggle).toBeDisabled();
    fireEvent.click(toggle);
    expect(onCheckedChange).not.toHaveBeenCalled();
  });
});
