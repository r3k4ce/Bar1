import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { VolumeKnob } from "./VolumeKnob";

const LABEL = "Volume for Warm Rhodes";

function Harness({ initialVolume }: { initialVolume: number }) {
  const [volume, setVolume] = useState(initialVolume);
  return <VolumeKnob volume={volume} label={LABEL} onVolumeChange={setVolume} />;
}

describe("VolumeKnob", () => {
  it("renders role=slider with percent aria values", () => {
    render(<Harness initialVolume={0.8} />);

    const slider = screen.getByRole("slider", { name: LABEL });

    expect(slider).toHaveAttribute("aria-valuemin", "0");
    expect(slider).toHaveAttribute("aria-valuemax", "100");
    expect(slider).toHaveAttribute("aria-valuenow", "80");
    expect(slider).toHaveAttribute("tabindex", "0");
  });

  it("pointer drag down lowers volume and clamps at 0", () => {
    render(<Harness initialVolume={0.8} />);
    const slider = screen.getByRole("slider", { name: LABEL });

    fireEvent.pointerDown(slider, { pointerId: 1, button: 0, clientY: 100 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientY: 120 });
    expect(slider).toHaveAttribute("aria-valuenow", "70");

    fireEvent.pointerMove(slider, { pointerId: 1, clientY: 500 });
    expect(slider).toHaveAttribute("aria-valuenow", "0");

    fireEvent.pointerUp(slider, { pointerId: 1 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientY: 80 });
    expect(slider).toHaveAttribute("aria-valuenow", "0");
  });

  it("arrow keys adjust by 1 percent", () => {
    render(<Harness initialVolume={0.5} />);
    const slider = screen.getByRole("slider", { name: LABEL });

    fireEvent.keyDown(slider, { key: "ArrowUp" });
    expect(slider).toHaveAttribute("aria-valuenow", "51");

    fireEvent.keyDown(slider, { key: "ArrowDown" });
    expect(slider).toHaveAttribute("aria-valuenow", "50");

    fireEvent.keyDown(slider, { key: "ArrowDown" });
    expect(slider).toHaveAttribute("aria-valuenow", "49");
  });

  it("wheel adjusts and clamps at 100 without scrolling the rack", () => {
    render(<Harness initialVolume={0.98} />);
    const slider = screen.getByRole("slider", { name: LABEL });

    expect(fireEvent.wheel(slider, { deltaY: -100 })).toBe(false);
    expect(slider).toHaveAttribute("aria-valuenow", "99");

    fireEvent.wheel(slider, { deltaY: -100 });
    expect(slider).toHaveAttribute("aria-valuenow", "100");

    fireEvent.wheel(slider, { deltaY: -100 });
    expect(slider).toHaveAttribute("aria-valuenow", "100");

    fireEvent.wheel(slider, { deltaY: 100 });
    expect(slider).toHaveAttribute("aria-valuenow", "99");
  });

  it("shows percent tooltip and resets to defaultVolume on double-click", () => {
    const { rerender } = render(<Harness initialVolume={0.45} />);
    const slider = screen.getByRole("slider", { name: LABEL });

    expect(slider).toHaveAttribute("title", `${LABEL}: 45% (double-click to reset)`);
    fireEvent.doubleClick(slider);
    expect(slider).toHaveAttribute("aria-valuenow", "80");

    rerender(<VolumeKnob volume={0.3} label="Drum volume" defaultVolume={0.75} onVolumeChange={(v) => {
      expect(v).toBe(0.75);
    }} />);
    const drumSlider = screen.getByRole("slider", { name: "Drum volume" });
    expect(drumSlider).toHaveAttribute("title", "Drum volume: 30% (double-click to reset)");
    fireEvent.doubleClick(drumSlider);
  });

  it("registers the wheel listener once on mount across volume updates", () => {
    const addSpy = vi.spyOn(HTMLDivElement.prototype, "addEventListener");
    try {
      render(<Harness initialVolume={0.5} />);
      const slider = screen.getByRole("slider", { name: LABEL });

      const countNonPassiveWheelListeners = () =>
        addSpy.mock.calls.filter(
          ([type, , opts]) =>
            type === "wheel" && typeof opts === "object" && opts !== null && opts.passive === false,
        ).length;

      expect(countNonPassiveWheelListeners()).toBe(1);

      fireEvent.wheel(slider, { deltaY: -100 });
      fireEvent.wheel(slider, { deltaY: -100 });
      fireEvent.wheel(slider, { deltaY: -100 });

      expect(slider).toHaveAttribute("aria-valuenow", "53");
      expect(countNonPassiveWheelListeners()).toBe(1);
    } finally {
      addSpy.mockRestore();
    }
  });

  it("supports full ARIA slider keyboard navigation and aria-valuetext", () => {
    render(<Harness initialVolume={0.5} />);
    const slider = screen.getByRole("slider", { name: LABEL });

    expect(slider).toHaveAttribute("aria-valuetext", "50%");

    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(slider).toHaveAttribute("aria-valuenow", "51");
    expect(slider).toHaveAttribute("aria-valuetext", "51%");

    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    expect(slider).toHaveAttribute("aria-valuenow", "50");

    fireEvent.keyDown(slider, { key: "PageUp" });
    expect(slider).toHaveAttribute("aria-valuenow", "60");
    expect(slider).toHaveAttribute("aria-valuetext", "60%");

    fireEvent.keyDown(slider, { key: "PageDown" });
    expect(slider).toHaveAttribute("aria-valuenow", "50");

    fireEvent.keyDown(slider, { key: "End" });
    expect(slider).toHaveAttribute("aria-valuenow", "100");
    expect(slider).toHaveAttribute("aria-valuetext", "100%");

    fireEvent.keyDown(slider, { key: "Home" });
    expect(slider).toHaveAttribute("aria-valuenow", "0");
    expect(slider).toHaveAttribute("aria-valuetext", "0%");
  });

  it("opens anchored popover on single click without dragging, supports range/steppers/numeric/reset, and returns focus on Escape", () => {
    render(<Harness initialVolume={0.5} />);
    const knob = screen.getByRole("slider", { name: LABEL });

    expect(knob).not.toHaveAttribute("aria-expanded");
    expect(knob).not.toHaveAttribute("aria-haspopup");
    expect(knob).not.toHaveAttribute("aria-controls");
    expect(knob).toHaveAttribute("aria-keyshortcuts", "Enter Space");
    const describedBy = knob.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy!)).toHaveTextContent(/Enter or Space/i);
    expect(screen.queryByRole("dialog", { name: LABEL })).not.toBeInTheDocument();

    // Dragging beyond threshold should adjust volume without opening popover on click
    fireEvent.pointerDown(knob, { pointerId: 1, button: 0, clientX: 50, clientY: 100 });
    fireEvent.pointerMove(knob, { pointerId: 1, clientX: 50, clientY: 90 });
    fireEvent.pointerUp(knob, { pointerId: 1, clientX: 50, clientY: 90 });
    fireEvent.click(knob);
    expect(knob).toHaveAttribute("aria-valuenow", "55");
    expect(screen.queryByRole("dialog", { name: LABEL })).not.toBeInTheDocument();

    // Single click without dragging opens popover and focuses range input
    fireEvent.pointerDown(knob, { pointerId: 2, button: 0, clientX: 50, clientY: 100 });
    fireEvent.pointerUp(knob, { pointerId: 2, clientX: 50, clientY: 100 });
    fireEvent.click(knob);

    const dialog = screen.getByRole("dialog", { name: LABEL });
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveAttribute("aria-labelledby");
    expect(knob).not.toHaveAttribute("aria-expanded");
    expect(knob).not.toHaveAttribute("aria-haspopup");
    expect(knob).toHaveAttribute("aria-controls", dialog.id);

    const range = screen.getByRole("slider", { name: `${LABEL} slider` });
    const increaseBtn = screen.getByRole("button", { name: `Increase ${LABEL}` });
    const decreaseBtn = screen.getByRole("button", { name: `Decrease ${LABEL}` });
    const resetBtn = screen.getByRole("button", { name: `Reset, ${LABEL}` });

    expect(range).toHaveFocus();
    expect(range).toHaveClass("mc-hit-target", "h-6");
    expect(resetBtn).toHaveClass("mc-hit-target", "min-h-6");
    expect(decreaseBtn).toHaveClass("mc-hit-target", "h-6");
    expect(increaseBtn).toHaveClass("mc-hit-target", "h-6");

    // Adjust via native range slider
    fireEvent.change(range, { target: { value: "62" } });
    expect(knob).toHaveAttribute("aria-valuenow", "62");

    // Adjust via + and - buttons
    fireEvent.click(increaseBtn);
    expect(knob).toHaveAttribute("aria-valuenow", "63");
    fireEvent.click(decreaseBtn);
    expect(knob).toHaveAttribute("aria-valuenow", "62");

    // Adjust via numeric input
    const numeric = screen.getByRole("textbox", { name: `${LABEL} percentage` });
    fireEvent.focus(numeric);
    fireEvent.change(numeric, { target: { value: "35" } });
    fireEvent.keyDown(numeric, { key: "Enter" });
    expect(knob).toHaveAttribute("aria-valuenow", "35");

    // Reset button restores defaultVolume (0.8 -> 80%)
    fireEvent.click(resetBtn);
    expect(knob).toHaveAttribute("aria-valuenow", "80");

    // Escape closes popover and returns focus to knob
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: LABEL })).not.toBeInTheDocument();
    expect(knob).not.toHaveAttribute("aria-expanded");
    expect(knob).not.toHaveAttribute("aria-controls");
    expect(knob).toHaveFocus();
  });

  it("flips popover above the knob when there is not enough viewport space below", () => {
    const originalInnerHeight = window.innerHeight;
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 400 });
    try {
      render(<Harness initialVolume={0.5} />);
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

      // 284 + 6 + 126 = 416 > 400 - 8 (392), so popover must flip above: 260 - 126 - 6 = 128px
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

  it("opens popover via Enter or Space and dismisses on outside pointerdown", () => {
    render(<Harness initialVolume={0.4} />);
    const knob = screen.getByRole("slider", { name: LABEL });

    fireEvent.keyDown(knob, { key: "Enter" });
    expect(screen.getByRole("dialog", { name: LABEL })).toBeInTheDocument();

    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog", { name: LABEL })).not.toBeInTheDocument();

    fireEvent.keyDown(knob, { key: " ", code: "Space" });
    expect(screen.getByRole("dialog", { name: LABEL })).toBeInTheDocument();
  });

  it("emits onVolumeChange only when the rounded integer percentage changes during pointermove", () => {
    const onVolumeChange = vi.fn();
    function SpyHarness() {
      const [volume, setVolume] = useState(0.8);
      return (
        <VolumeKnob
          volume={volume}
          label={LABEL}
          onVolumeChange={(next) => {
            onVolumeChange(next);
            setVolume(next);
          }}
        />
      );
    }

    render(<SpyHarness />);
    const slider = screen.getByRole("slider", { name: LABEL });

    fireEvent.pointerDown(slider, { pointerId: 1, button: 0, clientY: 100 });

    // Sub-threshold moves (< 4px drag threshold) should not emit
    fireEvent.pointerMove(slider, { pointerId: 1, clientY: 100 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientY: 102 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientY: 98 });
    expect(onVolumeChange).not.toHaveBeenCalled();

    // Cross the 4px drag threshold to 78% (deltaY = 4px -> percentDelta = 2), then jitter within 78%
    fireEvent.pointerMove(slider, { pointerId: 1, clientY: 104 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientY: 104.4 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientY: 103.6 });
    expect(onVolumeChange).toHaveBeenCalledTimes(1);
    expect(onVolumeChange).toHaveBeenLastCalledWith(0.78);

    // Clamp at 0%: repeated moves further down should only emit 0 once
    fireEvent.pointerMove(slider, { pointerId: 1, clientY: 500 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientY: 600 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientY: 700 });
    expect(onVolumeChange).toHaveBeenCalledTimes(2);
    expect(onVolumeChange).toHaveBeenLastCalledWith(0);

    fireEvent.pointerUp(slider, { pointerId: 1 });
  });
});
