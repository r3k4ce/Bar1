import { fireEvent, render, screen } from "@testing-library/react";
import { useRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { AnchoredPopover } from "./AnchoredPopover";

function Harness({
  width = 224,
  fallbackHeight = 120,
}: {
  width?: number;
  fallbackHeight?: number;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const anchorRef = useRef<HTMLButtonElement | null>(null);
  const firstInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <div>
      <button
        ref={anchorRef}
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
      >
        Trigger
      </button>
      <AnchoredPopover
        id="test-popover"
        isOpen={isOpen}
        anchorRef={anchorRef}
        width={width}
        fallbackHeight={fallbackHeight}
        initialFocusRef={firstInputRef}
        ariaLabel="Test popover"
        onClose={(returnFocus) => {
          setIsOpen(false);
          if (returnFocus) {
            anchorRef.current?.focus();
          }
        }}
      >
        <input ref={firstInputRef} aria-label="First input" />
        <button type="button">Last button</button>
      </AnchoredPopover>
    </div>
  );
}

describe("AnchoredPopover", () => {
  it("renders into document.body, traps Tab/Shift+Tab focus, dismisses on outside pointerdown, and returns focus on Escape", () => {
    render(<Harness />);
    const trigger = screen.getByRole("button", { name: "Trigger" });

    expect(screen.queryByRole("dialog", { name: "Test popover" })).not.toBeInTheDocument();

    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Test popover" });
    expect(dialog.parentElement).toBe(document.body);

    const firstInput = screen.getByRole("textbox", { name: "First input" });
    const lastButton = screen.getByRole("button", { name: "Last button" });
    expect(firstInput).toHaveFocus();

    // Shift+Tab from first wraps to last
    fireEvent.keyDown(dialog, { key: "Tab", shiftKey: true });
    expect(lastButton).toHaveFocus();

    // Tab from last wraps to first
    fireEvent.keyDown(dialog, { key: "Tab" });
    expect(firstInput).toHaveFocus();

    // Escape closes and returns focus to trigger
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Test popover" })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    // Reopen and dismiss on outside pointerdown without returning focus
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog", { name: "Test popover" })).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog", { name: "Test popover" })).not.toBeInTheDocument();
  });

  it("uses measured popover height when available and clamps horizontally within viewport margins", () => {
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 300 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 400 });

    const rectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        if (this.getAttribute("role") === "dialog") {
          return {
            top: 0,
            bottom: 200,
            left: 0,
            right: 224,
            width: 224,
            height: 200,
            x: 0,
            y: 0,
            toJSON: () => ({}),
          };
        }
        return {
          top: 250,
          bottom: 274,
          left: 270,
          right: 294,
          width: 24,
          height: 24,
          x: 270,
          y: 250,
          toJSON: () => ({}),
        };
      },
    );

    try {
      render(<Harness width={224} fallbackHeight={100} />);
      fireEvent.click(screen.getByRole("button", { name: "Trigger" }));
      const dialog = screen.getByRole("dialog", { name: "Test popover" });

      // Measured height 200 -> 274 + 6 + 200 = 480 > 392, flips above: 250 - 200 - 6 = 44px
      expect(dialog.style.top).toBe("44px");
      // Max left = 300 - 224 - 8 = 68px
      expect(dialog.style.left).toBe("68px");
    } finally {
      rectSpy.mockRestore();
      Object.defineProperty(window, "innerWidth", { configurable: true, value: originalWidth });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: originalHeight });
    }
  });
});
