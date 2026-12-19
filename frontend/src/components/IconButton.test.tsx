import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { IconButton } from "./IconButton";

describe("IconButton", () => {
  it("renders a native button with 24x24 hit-target classes and forwards props", () => {
    const onClick = vi.fn();
    render(
      <IconButton aria-label="Toggle lock" aria-pressed={true} onClick={onClick}>
        <span data-testid="glyph" />
      </IconButton>,
    );

    const button = screen.getByRole("button", { name: "Toggle lock" });
    expect(button).toHaveAttribute("type", "button");
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(button).toHaveClass("mc-hit-target", "h-6", "w-6");
    expect(screen.getByTestId("glyph")).toBeInTheDocument();

    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("merges custom className and respects disabled", () => {
    const onClick = vi.fn();
    render(
      <IconButton aria-label="Disabled action" disabled className="text-rose-300" onClick={onClick}>
        X
      </IconButton>,
    );

    const button = screen.getByRole("button", { name: "Disabled action" });
    expect(button).toBeDisabled();
    expect(button).toHaveClass("mc-hit-target", "text-rose-300");

    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });
});
