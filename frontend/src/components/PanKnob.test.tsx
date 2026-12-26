import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { PanKnob } from "./PanKnob";

const LABEL = "Pan for Warm Rhodes";

function Harness({ initialPan = 0 }: { initialPan?: number }) {
  const [pan, setPan] = useState(initialPan);
  return <PanKnob pan={pan} label={LABEL} onPanChange={setPan} />;
}

describe("PanKnob", () => {
  it("applies --mc-knob-border when centered and orange accent when panned off-center", () => {
    const { rerender } = render(<PanKnob pan={0} label={LABEL} onPanChange={vi.fn()} />);
    const knob = screen.getByRole("slider", { name: LABEL });
    const dial = knob.querySelector('span[aria-hidden="true"]');
    expect(dial).toHaveClass("border-[var(--mc-knob-border)]");

    rerender(<PanKnob pan={0.5} label={LABEL} onPanChange={vi.fn()} />);
    expect(dial).toHaveClass("border-[var(--mc-orange)]/75");
  });

  it("opens accessible popover with Center label-in-name, 24px controls, step buttons, and Escape focus return", () => {
    render(<Harness initialPan={0.3} />);
    const knob = screen.getByRole("slider", { name: LABEL });

    expect(knob).toHaveAttribute("aria-valuenow", "30");
    expect(knob).toHaveAttribute("aria-valuetext", "30% Right");
    expect(knob).not.toHaveAttribute("aria-haspopup");
    expect(knob).not.toHaveAttribute("aria-expanded");

    fireEvent.click(knob);
    const dialog = screen.getByRole("dialog", { name: LABEL });
    expect(dialog).toHaveAttribute("aria-labelledby");

    const range = screen.getByRole("slider", { name: `${LABEL} slider` });
    const centerBtn = screen.getByRole("button", { name: `Center, reset ${LABEL}` });
    const leftBtn = screen.getByRole("button", { name: `Pan left ${LABEL}` });
    const rightBtn = screen.getByRole("button", { name: `Pan right ${LABEL}` });

    expect(range).toHaveFocus();
    expect(range).toHaveClass("mc-hit-target", "h-6");
    expect(centerBtn).toHaveClass("mc-hit-target", "min-h-6");
    expect(leftBtn).toHaveClass("mc-hit-target", "h-6");
    expect(rightBtn).toHaveClass("mc-hit-target", "h-6");

    fireEvent.click(rightBtn);
    expect(knob).toHaveAttribute("aria-valuenow", "35");
    fireEvent.click(leftBtn);
    expect(knob).toHaveAttribute("aria-valuenow", "30");

    fireEvent.click(centerBtn);
    expect(knob).toHaveAttribute("aria-valuenow", "0");
    expect(knob).toHaveAttribute("aria-valuetext", "Center");

    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: LABEL })).not.toBeInTheDocument();
    expect(knob).toHaveFocus();
  });

  it("flips popover above the knob on short viewports", () => {
    const originalInnerHeight = window.innerHeight;
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 400 });
    try {
      render(<Harness initialPan={0} />);
      const knob = screen.getByRole("slider", { name: LABEL });
      vi.spyOn(knob, "getBoundingClientRect").mockReturnValue({
        top: 260,
        bottom: 284,
        left: 100,
        right: 124,
        width: 24,
        height: 24,
        x: 100,
        y: 260,
        toJSON: () => ({}),
      });

      fireEvent.click(knob);
      const dialog = screen.getByRole("dialog", { name: LABEL });
      expect(dialog.style.top).toBe("128px");
    } finally {
      Object.defineProperty(window, "innerHeight", {
        configurable: true,
        value: originalInnerHeight,
      });
    }
  });
});
