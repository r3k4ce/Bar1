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

    // Sub-threshold moves that still round to 80% should not emit
    fireEvent.pointerMove(slider, { pointerId: 1, clientY: 100 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientY: 100.4 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientY: 99.6 });
    expect(onVolumeChange).not.toHaveBeenCalled();

    // Move to 79% (deltaY = 2px -> percentDelta = 1), then jitter within 79%
    fireEvent.pointerMove(slider, { pointerId: 1, clientY: 102 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientY: 102.4 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientY: 101.6 });
    expect(onVolumeChange).toHaveBeenCalledTimes(1);
    expect(onVolumeChange).toHaveBeenLastCalledWith(0.79);

    // Clamp at 0%: repeated moves further down should only emit 0 once
    fireEvent.pointerMove(slider, { pointerId: 1, clientY: 500 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientY: 600 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientY: 700 });
    expect(onVolumeChange).toHaveBeenCalledTimes(2);
    expect(onVolumeChange).toHaveBeenLastCalledWith(0);

    fireEvent.pointerUp(slider, { pointerId: 1 });
  });
});
