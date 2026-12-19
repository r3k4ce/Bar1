import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { useVerticalSlider } from "./useVerticalSlider";

interface HarnessProps {
  initialValue?: number;
  min?: number;
  max?: number;
  step?: number;
  pixelsPerStep?: number;
  disabled?: boolean;
  onValueChangeSpy?: (value: number) => void;
}

function SliderHarness({
  initialValue = 50,
  min = 0,
  max = 100,
  step = 1,
  pixelsPerStep = 4,
  disabled = false,
  onValueChangeSpy,
}: HarnessProps) {
  const [value, setValue] = useState(initialValue);
  const {
    elementRef,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onKeyDown,
  } = useVerticalSlider({
    value,
    min,
    max,
    step,
    pixelsPerStep,
    disabled,
    onValueChange: (next) => {
      setValue(next);
      onValueChangeSpy?.(next);
    },
  });

  return (
    <div
      ref={elementRef}
      role="slider"
      tabIndex={0}
      aria-label="Test Slider"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onKeyDown={onKeyDown}
    >
      {value}
    </div>
  );
}

describe("useVerticalSlider", () => {
  it("toggles wheel, pointer, and keyboard handling when disabled changes", () => {
    const addSpy = vi.spyOn(HTMLDivElement.prototype, "addEventListener");
    const removeSpy = vi.spyOn(HTMLDivElement.prototype, "removeEventListener");
    const onValueChangeSpy = vi.fn();

    try {
      const { rerender } = render(
        <SliderHarness initialValue={50} disabled={false} onValueChangeSpy={onValueChangeSpy} />,
      );
      const slider = screen.getByRole("slider", { name: "Test Slider" });

      const countNonPassiveWheelAdds = () =>
        addSpy.mock.calls.filter(
          ([type, , opts]) =>
            type === "wheel" && typeof opts === "object" && opts !== null && opts.passive === false,
        ).length;

      expect(countNonPassiveWheelAdds()).toBe(1);

      expect(fireEvent.wheel(slider, { deltaY: -100 })).toBe(false);
      expect(slider).toHaveAttribute("aria-valuenow", "51");

      // Disable the slider: wheel listener is removed and interactions are ignored.
      rerender(
        <SliderHarness initialValue={50} disabled={true} onValueChangeSpy={onValueChangeSpy} />,
      );
      expect(removeSpy.mock.calls.filter(([type]) => type === "wheel").length).toBe(1);

      onValueChangeSpy.mockClear();
      expect(fireEvent.wheel(slider, { deltaY: -100 })).toBe(true);
      fireEvent.pointerDown(slider, { pointerId: 1, button: 0, clientY: 100 });
      fireEvent.pointerMove(slider, { pointerId: 1, clientY: 80 });
      fireEvent.keyDown(slider, { key: "ArrowUp" });
      expect(onValueChangeSpy).not.toHaveBeenCalled();
      expect(slider).toHaveAttribute("aria-valuenow", "51");

      // Re-enable the slider: wheel listener is re-registered and interactions resume.
      rerender(
        <SliderHarness initialValue={50} disabled={false} onValueChangeSpy={onValueChangeSpy} />,
      );
      expect(countNonPassiveWheelAdds()).toBe(2);

      expect(fireEvent.wheel(slider, { deltaY: -100 })).toBe(false);
      expect(slider).toHaveAttribute("aria-valuenow", "52");
    } finally {
      addSpy.mockRestore();
      removeSpy.mockRestore();
    }
  });

  it("ignores non-primary pointer buttons", () => {
    const onValueChangeSpy = vi.fn();
    render(<SliderHarness initialValue={50} onValueChangeSpy={onValueChangeSpy} />);
    const slider = screen.getByRole("slider", { name: "Test Slider" });

    // Right-click (button: 2) and middle-click (button: 1) should not initiate drag.
    fireEvent.pointerDown(slider, { pointerId: 1, button: 2, clientY: 100 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientY: 60 });
    fireEvent.pointerDown(slider, { pointerId: 2, button: 1, clientY: 100 });
    fireEvent.pointerMove(slider, { pointerId: 2, clientY: 60 });

    expect(onValueChangeSpy).not.toHaveBeenCalled();
    expect(slider).toHaveAttribute("aria-valuenow", "50");
  });

  it("ignores wheel events with zero deltaY", () => {
    const onValueChangeSpy = vi.fn();
    render(<SliderHarness initialValue={50} onValueChangeSpy={onValueChangeSpy} />);
    const slider = screen.getByRole("slider", { name: "Test Slider" });

    // fireEvent.wheel returns true when preventDefault() was NOT called.
    expect(fireEvent.wheel(slider, { deltaY: 0 })).toBe(true);
    expect(onValueChangeSpy).not.toHaveBeenCalled();
    expect(slider).toHaveAttribute("aria-valuenow", "50");
  });

  it("ends an active drag on pointerCancel", () => {
    render(<SliderHarness initialValue={50} pixelsPerStep={4} />);
    const slider = screen.getByRole("slider", { name: "Test Slider" });

    fireEvent.pointerDown(slider, { pointerId: 7, button: 0, clientY: 100 });
    fireEvent.pointerMove(slider, { pointerId: 7, clientY: 92 });
    expect(slider).toHaveAttribute("aria-valuenow", "52");

    fireEvent.pointerCancel(slider, { pointerId: 7 });
    fireEvent.pointerMove(slider, { pointerId: 7, clientY: 60 });
    expect(slider).toHaveAttribute("aria-valuenow", "52");
  });

  it("keeps the wheel listener registered once across value updates with inline callbacks", () => {
    const addSpy = vi.spyOn(HTMLDivElement.prototype, "addEventListener");
    try {
      render(<SliderHarness initialValue={50} />);
      const slider = screen.getByRole("slider", { name: "Test Slider" });

      const countNonPassiveWheelAdds = () =>
        addSpy.mock.calls.filter(
          ([type, , opts]) =>
            type === "wheel" && typeof opts === "object" && opts !== null && opts.passive === false,
        ).length;

      expect(countNonPassiveWheelAdds()).toBe(1);
      fireEvent.wheel(slider, { deltaY: -100 });
      fireEvent.wheel(slider, { deltaY: -100 });
      expect(slider).toHaveAttribute("aria-valuenow", "52");
      expect(countNonPassiveWheelAdds()).toBe(1);
    } finally {
      addSpy.mockRestore();
    }
  });
});
