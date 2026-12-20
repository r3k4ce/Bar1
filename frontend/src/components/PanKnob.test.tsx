import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { PanKnob } from "./PanKnob";

const LABEL = "Pan for Warm Rhodes";

function Harness({ initialPan }: { initialPan: number }) {
  const [pan, setPan] = useState(initialPan);
  return <PanKnob pan={pan} label={LABEL} onPanChange={setPan} />;
}

describe("PanKnob", () => {
  it("renders role=slider with bipolar aria values and human-readable valuetext", () => {
    const { rerender } = render(<PanKnob pan={0} label={LABEL} onPanChange={vi.fn()} />);

    const slider = screen.getByRole("slider", { name: LABEL });
    expect(slider).toHaveAttribute("aria-valuemin", "-100");
    expect(slider).toHaveAttribute("aria-valuemax", "100");
    expect(slider).toHaveAttribute("aria-valuenow", "0");
    expect(slider).toHaveAttribute("aria-valuetext", "Center");
    expect(slider).toHaveAttribute("tabindex", "0");
    expect(slider).toHaveAttribute("title", `${LABEL}: Center (double-click to reset)`);

    rerender(<PanKnob pan={-0.45} label={LABEL} onPanChange={vi.fn()} />);
    expect(slider).toHaveAttribute("aria-valuenow", "-45");
    expect(slider).toHaveAttribute("aria-valuetext", "45% L");

    rerender(<PanKnob pan={0.7} label={LABEL} onPanChange={vi.fn()} />);
    expect(slider).toHaveAttribute("aria-valuenow", "70");
    expect(slider).toHaveAttribute("aria-valuetext", "70% R");
  });

  it("pointer drag adjusts pan and clamps to -100..100", () => {
    render(<Harness initialPan={0} />);
    const slider = screen.getByRole("slider", { name: LABEL });

    fireEvent.pointerDown(slider, { pointerId: 1, button: 0, clientY: 100 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientY: 135 });
    expect(slider).toHaveAttribute("aria-valuenow", "-35");

    fireEvent.pointerMove(slider, { pointerId: 1, clientY: 400 });
    expect(slider).toHaveAttribute("aria-valuenow", "-100");

    fireEvent.pointerMove(slider, { pointerId: 1, clientY: -200 });
    expect(slider).toHaveAttribute("aria-valuenow", "100");

    fireEvent.pointerUp(slider, { pointerId: 1 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientY: 120 });
    expect(slider).toHaveAttribute("aria-valuenow", "100");
  });

  it("arrow keys adjust by 1 percent in both axes", () => {
    render(<Harness initialPan={0} />);
    const slider = screen.getByRole("slider", { name: LABEL });

    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(slider).toHaveAttribute("aria-valuenow", "1");

    fireEvent.keyDown(slider, { key: "ArrowUp" });
    expect(slider).toHaveAttribute("aria-valuenow", "2");

    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    expect(slider).toHaveAttribute("aria-valuenow", "1");

    fireEvent.keyDown(slider, { key: "ArrowDown" });
    expect(slider).toHaveAttribute("aria-valuenow", "0");

    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    expect(slider).toHaveAttribute("aria-valuenow", "-1");
  });

  it("wheel adjusts and clamps without scrolling, registering listener once on mount", () => {
    const addSpy = vi.spyOn(HTMLDivElement.prototype, "addEventListener");
    try {
      render(<Harness initialPan={0.99} />);
      const slider = screen.getByRole("slider", { name: LABEL });

      const countNonPassiveWheelListeners = () =>
        addSpy.mock.calls.filter(
          ([type, , opts]) =>
            type === "wheel" && typeof opts === "object" && opts !== null && opts.passive === false,
        ).length;

      expect(countNonPassiveWheelListeners()).toBe(1);
      expect(fireEvent.wheel(slider, { deltaY: -100 })).toBe(false);
      expect(slider).toHaveAttribute("aria-valuenow", "100");

      fireEvent.wheel(slider, { deltaY: -100 });
      expect(slider).toHaveAttribute("aria-valuenow", "100");

      fireEvent.wheel(slider, { deltaY: 100 });
      expect(slider).toHaveAttribute("aria-valuenow", "99");
      expect(countNonPassiveWheelListeners()).toBe(1);
    } finally {
      addSpy.mockRestore();
    }
  });

  it("double-click resets pan to center (0.0)", () => {
    const onPanChange = vi.fn();
    render(<PanKnob pan={-0.6} label={LABEL} onPanChange={onPanChange} />);
    const slider = screen.getByRole("slider", { name: LABEL });

    fireEvent.doubleClick(slider);
    expect(onPanChange).toHaveBeenCalledWith(0);
  });
});
