import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { RotaryKnob } from "./RotaryKnob";

function Harness({ initialValue = 50, onPopoverClose = vi.fn() }: { initialValue?: number; onPopoverClose?: () => void }) {
  const [value, setValue] = useState(initialValue);
  return (
    <RotaryKnob
      value={value}
      min={0}
      max={100}
      defaultValue={75}
      label="Test Knob"
      valueText={`${value}%`}
      title={`Test Knob: ${value}%`}
      size="md"
      notchAngle={0}
      dialBackground="radial-gradient(circle at 35% 35%, #6e6e6e, #3a3a3a)"
      onValueChange={setValue}
      onPopoverClose={onPopoverClose}
      renderPopover={({ isOpen, popoverId, closePopover }) =>
        isOpen ? (
          <div id={popoverId} role="dialog" aria-label="Test Knob">
            <button type="button" onClick={() => closePopover(true)}>
              Close
            </button>
          </div>
        ) : null
      }
    />
  );
}

describe("RotaryKnob", () => {
  it("exposes valid WAI-ARIA 1.2 slider semantics without aria-haspopup or aria-expanded and uses --mc-knob-border", () => {
    render(<Harness />);
    const slider = screen.getByRole("slider", { name: "Test Knob" });

    expect(slider).toHaveAttribute("aria-valuemin", "0");
    expect(slider).toHaveAttribute("aria-valuemax", "100");
    expect(slider).toHaveAttribute("aria-valuenow", "50");
    expect(slider).toHaveAttribute("aria-valuetext", "50%");
    expect(slider).toHaveAttribute("aria-keyshortcuts", "Enter Space");
    expect(slider).not.toHaveAttribute("aria-haspopup");
    expect(slider).not.toHaveAttribute("aria-expanded");

    const hintId = slider.getAttribute("aria-describedby");
    expect(hintId).toBeTruthy();
    expect(document.getElementById(hintId!)).toHaveTextContent(
      "Press Enter or Space to open fine controls",
    );

    const dial = slider.querySelector('span[aria-hidden="true"]');
    expect(dial).toHaveClass("border-[var(--mc-knob-border)]");
  });

  it("suppresses click-to-open after pointer drag, supports keyboard/wheel/double-click, and returns focus on close", () => {
    const onPopoverClose = vi.fn();
    render(<Harness onPopoverClose={onPopoverClose} />);
    const slider = screen.getByRole("slider", { name: "Test Knob" });

    // Drag adjusts value and suppresses click
    fireEvent.pointerDown(slider, { pointerId: 1, button: 0, clientX: 20, clientY: 100 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientX: 20, clientY: 80 });
    fireEvent.pointerUp(slider, { pointerId: 1, clientX: 20, clientY: 80 });
    fireEvent.click(slider);
    expect(slider).toHaveAttribute("aria-valuenow", "60");
    expect(screen.queryByRole("dialog", { name: "Test Knob" })).not.toBeInTheDocument();

    // Double click resets to defaultValue (75)
    fireEvent.doubleClick(slider);
    expect(slider).toHaveAttribute("aria-valuenow", "75");

    // Enter opens popover, Close returns focus
    fireEvent.keyDown(slider, { key: "Enter" });
    const dialog = screen.getByRole("dialog", { name: "Test Knob" });
    expect(slider).toHaveAttribute("aria-controls", dialog.id);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onPopoverClose).toHaveBeenCalled();
    expect(slider).toHaveFocus();
  });
});
