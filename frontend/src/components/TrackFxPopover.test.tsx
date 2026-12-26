import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { TrackFxPopover } from "./TrackFxPopover";

function Harness({
  initialReverb = 0.25,
  initialLow = -2,
  initialHigh = 3.5,
}: {
  initialReverb?: number;
  initialLow?: number;
  initialHigh?: number;
}) {
  const [reverb, setReverb] = useState(initialReverb);
  const [low, setLow] = useState(initialLow);
  const [high, setHigh] = useState(initialHigh);

  return (
    <TrackFxPopover
      trackName="Warm Rhodes"
      reverbSend={reverb}
      eqLowDb={low}
      eqHighDb={high}
      onReverbSendChange={setReverb}
      onEqLowChange={setLow}
      onEqHighChange={setHigh}
    />
  );
}

describe("TrackFxPopover", () => {
  it("renders accessible labeled sliders preserving frequencies, 24px hit targets, Reset button, and Escape focus return", () => {
    render(<Harness />);
    const trigger = screen.getByRole("button", { name: "FX for Warm Rhodes" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog");

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");

    const dialog = screen.getByRole("dialog", { name: "FX · Warm Rhodes" });
    expect(dialog).toHaveAttribute("aria-labelledby");
    expect(trigger).toHaveAttribute("aria-controls", dialog.id);

    const reverb = screen.getByRole("slider", { name: "Reverb Send for Warm Rhodes" });
    const lowEq = screen.getByRole("slider", { name: "Low EQ (250 Hz) for Warm Rhodes" });
    const highEq = screen.getByRole("slider", { name: "High EQ (4 kHz) for Warm Rhodes" });
    const resetBtn = screen.getByRole("button", { name: "Reset, FX for Warm Rhodes" });

    expect(reverb).toHaveFocus();
    expect(reverb).toHaveClass("mc-hit-target", "h-6");
    expect(lowEq).toHaveClass("mc-hit-target", "h-6");
    expect(highEq).toHaveClass("mc-hit-target", "h-6");
    expect(resetBtn).toHaveClass("mc-hit-target", "min-h-6");
    expect(resetBtn).not.toBeDisabled();

    fireEvent.click(resetBtn);
    expect(reverb).toHaveAttribute("aria-valuetext", "0%");
    expect(lowEq).toHaveAttribute("aria-valuetext", "0 dB");
    expect(highEq).toHaveAttribute("aria-valuetext", "0 dB");
    expect(resetBtn).toBeDisabled();

    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "FX · Warm Rhodes" })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("flips above trigger when near bottom of a short viewport", () => {
    const originalInnerHeight = window.innerHeight;
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 400 });
    try {
      render(<Harness />);
      const trigger = screen.getByRole("button", { name: "FX for Warm Rhodes" });
      vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue({
        top: 280,
        bottom: 304,
        left: 100,
        right: 124,
        width: 24,
        height: 24,
        x: 100,
        y: 280,
        toJSON: () => ({}),
      });

      // Fallback height 236: 304 + 6 + 236 = 546 > 392 -> flips above: 280 - 236 - 6 = 38px
      fireEvent.click(trigger);
      const dialog = screen.getByRole("dialog", { name: "FX · Warm Rhodes" });
      expect(dialog.style.top).toBe("38px");
    } finally {
      Object.defineProperty(window, "innerHeight", {
        configurable: true,
        value: originalInnerHeight,
      });
    }
  });
});
