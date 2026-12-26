import { fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { ChannelPopover } from "./ChannelPopover";
import { ChannelPopoverSlider } from "./ChannelPopoverControls";
import { LabeledRangeField } from "./LabeledRangeField";

function SingleSliderHarness({ onReset = vi.fn() }: { onReset?: () => void }) {
  const anchorRef = useRef<HTMLButtonElement | null>(null);
  return (
    <div>
      <button ref={anchorRef} type="button">
        Anchor
      </button>
      <ChannelPopover
        id="single-popover"
        isOpen={true}
        anchorRef={anchorRef}
        width={224}
        fallbackHeight={126}
        title="Pan for Synth"
        titleHtmlFor="pan-range"
        resetVisibleLabel="Center"
        resetSrSuffix="reset Pan for Synth"
        onReset={onReset}
        onClose={vi.fn()}
      >
        <ChannelPopoverSlider id="pan-range" min={-100} max={100} value={0} onChange={vi.fn()} />
      </ChannelPopover>
    </div>
  );
}

describe("ChannelPopover and LabeledRangeField", () => {
  it("wires aria-labelledby, header <label htmlFor>, and 24px ButtonLabel reset button", () => {
    const onReset = vi.fn();
    render(<SingleSliderHarness onReset={onReset} />);

    const dialog = screen.getByRole("dialog", { name: "Pan for Synth" });
    const labelledBy = dialog.getAttribute("aria-labelledby");
    expect(labelledBy).toBeTruthy();
    expect(document.getElementById(labelledBy!)).toHaveTextContent("Pan for Synth");

    const slider = screen.getByRole("slider", { name: "Pan for Synth slider" });
    expect(slider).toHaveAttribute("id", "pan-range");
    expect(slider).toHaveClass("mc-hit-target", "block", "h-6");
    expect(document.querySelector('label[for="pan-range"]')).not.toBeNull();

    const resetBtn = screen.getByRole("button", { name: "Center, reset Pan for Synth" });
    expect(resetBtn).toHaveClass("mc-hit-target", "min-h-6");
    fireEvent.click(resetBtn);
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it("binds LabeledRangeField <label htmlFor> with optional srContext and valueDisplay", () => {
    const onChange = vi.fn();
    render(
      <LabeledRangeField
        label="Low EQ (250 Hz)"
        srContext="for Bass"
        valueDisplay="+3 dB"
        min={-12}
        max={12}
        step={0.5}
        value={3}
        onChange={onChange}
      />,
    );

    const slider = screen.getByRole("slider", { name: "Low EQ (250 Hz) for Bass" });
    expect(slider).toHaveClass("mc-hit-target", "block", "h-6");
    expect(slider.id).toBeTruthy();
    expect(document.querySelector(`label[for="${slider.id}"]`)).not.toBeNull();
    expect(screen.getByText("+3 dB")).toBeInTheDocument();

    fireEvent.change(slider, { target: { value: "6" } });
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});
