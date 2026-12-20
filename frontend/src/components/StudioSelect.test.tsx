import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { StudioSelect } from "./StudioSelect";

describe("StudioSelect", () => {
  it("renders a native select with .mc-select, chevron fallback, and forwards change events", () => {
    const onChange = vi.fn();
    const { container } = render(
      <StudioSelect
        aria-label="Test picker"
        value="a"
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="a">Option A</option>
        <option value="b">Option B</option>
      </StudioSelect>,
    );

    const select = screen.getByLabelText("Test picker");
    expect(select.tagName).toBe("SELECT");
    expect(select).toHaveClass("mc-select");
    expect(select).toHaveClass("min-h-[var(--mc-control-h-compact)]");
    expect(select).toHaveClass("rounded-[var(--mc-radius-compact)]");
    expect(container.querySelector(".mc-select-chevron")).toBeInTheDocument();

    fireEvent.change(select, { target: { value: "b" } });
    expect(onChange).toHaveBeenCalledWith("b");
  });

  it("supports standard size and caption/bare variants", () => {
    const { rerender } = render(
      <StudioSelect aria-label="Standard picker" size="standard" variant="bare" value="x" onChange={() => {}}>
        <option value="x">X</option>
      </StudioSelect>,
    );

    const standardSelect = screen.getByLabelText("Standard picker");
    expect(standardSelect).toHaveClass("min-h-[var(--mc-control-h-standard)]");
    expect(standardSelect).toHaveClass("rounded-[var(--mc-radius-standard)]");
    expect(standardSelect).toHaveClass("bg-transparent");

    rerender(
      <StudioSelect aria-label="Caption picker" size="compact" variant="caption" value="x" onChange={() => {}}>
        <option value="x">X</option>
      </StudioSelect>,
    );

    const captionSelect = screen.getByLabelText("Caption picker");
    expect(captionSelect).toHaveClass("border-[var(--mc-control-border-caption)]");
  });
});
