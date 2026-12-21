import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { DragNumber, type DragNumberProps } from "./DragNumber";

type HarnessProps = Omit<Partial<DragNumberProps>, "value" | "onValueChange"> & {
  initialValue: number;
};

function Harness({ initialValue, ...props }: HarnessProps) {
  const [value, setValue] = useState(initialValue);
  return (
    <DragNumber
      id="drag-number"
      label="BPM"
      min={60}
      max={200}
      {...props}
      value={value}
      onValueChange={setValue}
    />
  );
}

describe("DragNumber", () => {
  it("renders role=slider with aria values and label", () => {
    render(
      <Harness initialValue={50} label="Swing" min={0} max={100} decimals={1} suffix="%" />,
    );

    const slider = screen.getByRole("slider", { name: "Swing" });

    expect(slider).toHaveAttribute("id", "drag-number");
    expect(slider).toHaveAttribute("aria-valuemin", "0");
    expect(slider).toHaveAttribute("aria-valuemax", "100");
    expect(slider).toHaveAttribute("aria-valuenow", "50");
    expect(slider).toHaveTextContent("50.0%");
    expect(slider).toHaveAttribute("tabindex", "0");
    expect(slider).toHaveClass("mc-mono");
  });

  it("wheel up increases by step without default scroll and clamps at max", () => {
    render(<Harness initialValue={198} />);
    const slider = screen.getByRole("slider", { name: "BPM" });

    expect(fireEvent.wheel(slider, { deltaY: -100 })).toBe(false);
    expect(slider).toHaveAttribute("aria-valuenow", "199");

    fireEvent.wheel(slider, { deltaY: -100 });
    expect(slider).toHaveAttribute("aria-valuenow", "200");

    fireEvent.wheel(slider, { deltaY: -100 });
    expect(slider).toHaveAttribute("aria-valuenow", "200");
  });

  it("pointer drag downward decreases the value and clamps at min", () => {
    render(<Harness initialValue={120} />);
    const slider = screen.getByRole("slider", { name: "BPM" });

    fireEvent.pointerDown(slider, { pointerId: 1, button: 0, clientY: 100 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientY: 108 });
    expect(slider).toHaveAttribute("aria-valuenow", "118");

    fireEvent.pointerMove(slider, { pointerId: 1, clientY: 500 });
    expect(slider).toHaveAttribute("aria-valuenow", "60");

    fireEvent.pointerUp(slider, { pointerId: 1 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientY: 92 });
    expect(slider).toHaveAttribute("aria-valuenow", "60");
  });

  it("double-click enters typing mode; Enter commits a typed value", () => {
    render(<Harness initialValue={120} />);
    const slider = screen.getByRole("slider", { name: "BPM" });

    fireEvent.doubleClick(slider);

    expect(screen.queryByRole("slider")).not.toBeInTheDocument();
    const input = screen.getByRole("textbox", { name: "BPM" });
    expect(input).toHaveValue("120");

    fireEvent.change(input, { target: { value: "140" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    const committed = screen.getByRole("slider", { name: "BPM" });
    expect(committed).toHaveAttribute("aria-valuenow", "140");
    expect(committed).toHaveTextContent("140");
  });

  it("reverts to last valid value when typing is abandoned", () => {
    render(<Harness initialValue={120} />);
    const slider = screen.getByRole("slider", { name: "BPM" });

    fireEvent.doubleClick(slider);
    fireEvent.change(screen.getByRole("textbox", { name: "BPM" }), {
      target: { value: "" },
    });
    fireEvent.blur(screen.getByRole("textbox", { name: "BPM" }));

    const afterEmpty = screen.getByRole("slider", { name: "BPM" });
    expect(afterEmpty).toHaveAttribute("aria-valuenow", "120");
    expect(afterEmpty).toHaveTextContent("120");

    fireEvent.doubleClick(afterEmpty);
    fireEvent.change(screen.getByRole("textbox", { name: "BPM" }), {
      target: { value: "abc" },
    });
    fireEvent.blur(screen.getByRole("textbox", { name: "BPM" }));

    const afterJunk = screen.getByRole("slider", { name: "BPM" });
    expect(afterJunk).toHaveAttribute("aria-valuenow", "120");
    expect(afterJunk).toHaveTextContent("120");
  });

  it("arrow keys change the value by step", () => {
    render(<Harness initialValue={120} step={2} />);
    const slider = screen.getByRole("slider", { name: "BPM" });

    fireEvent.keyDown(slider, { key: "ArrowUp" });
    expect(slider).toHaveAttribute("aria-valuenow", "122");

    fireEvent.keyDown(slider, { key: "ArrowDown" });
    expect(slider).toHaveAttribute("aria-valuenow", "120");

    fireEvent.keyDown(slider, { key: "ArrowDown" });
    expect(slider).toHaveAttribute("aria-valuenow", "118");
  });

  it("renders optional decrement and increment stepper buttons that respect step and bounds", () => {
    render(<Harness initialValue={61} min={60} max={200} step={1} showSteppers />);

    const decrease = screen.getByRole("button", { name: "Decrease BPM" });
    const increase = screen.getByRole("button", { name: "Increase BPM" });
    const slider = screen.getByRole("slider", { name: "BPM" });

    expect(decrease).toBeEnabled();
    expect(increase).toBeEnabled();

    fireEvent.click(decrease);
    expect(slider).toHaveAttribute("aria-valuenow", "60");
    expect(decrease).toBeDisabled();

    fireEvent.click(increase);
    expect(slider).toHaveAttribute("aria-valuenow", "61");
    expect(decrease).toBeEnabled();

    cleanup();
    render(<Harness initialValue={200} min={60} max={200} step={1} showSteppers />);
    expect(screen.getByRole("button", { name: "Increase BPM" })).toBeDisabled();
  });

  it("merges custom className onto slider and typing input", () => {
    render(<Harness initialValue={120} className="text-orange-400" />);
    const slider = screen.getByRole("slider", { name: "BPM" });
    expect(slider).toHaveClass("mc-mono", "text-orange-400");

    fireEvent.doubleClick(slider);
    const input = screen.getByRole("textbox", { name: "BPM" });
    expect(input).toHaveClass("mc-mono");
  });

  it("registers the wheel listener once on mount across value updates", () => {
    const addSpy = vi.spyOn(HTMLDivElement.prototype, "addEventListener");
    try {
      render(<Harness initialValue={120} />);
      const slider = screen.getByRole("slider", { name: "BPM" });

      const countNonPassiveWheelListeners = () =>
        addSpy.mock.calls.filter(
          ([type, , opts]) =>
            type === "wheel" && typeof opts === "object" && opts !== null && opts.passive === false,
        ).length;

      expect(countNonPassiveWheelListeners()).toBe(1);

      fireEvent.wheel(slider, { deltaY: -100 });
      fireEvent.wheel(slider, { deltaY: -100 });
      fireEvent.wheel(slider, { deltaY: -100 });

      expect(slider).toHaveAttribute("aria-valuenow", "123");
      expect(countNonPassiveWheelListeners()).toBe(1);
    } finally {
      addSpy.mockRestore();
    }
  });

  it("renders stepper buttons by default and sets aria-valuetext", () => {
    render(<Harness initialValue={35} label="Swing" min={0} max={100} suffix="%" />);

    const slider = screen.getByRole("slider", { name: "Swing" });
    expect(slider).toHaveAttribute("aria-valuetext", "35%");
    expect(screen.getByRole("button", { name: "Decrease Swing" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Increase Swing" })).toBeEnabled();
  });

  it("enters inline typing on single click without drag or Enter key, and does not enter typing after dragging", () => {
    render(<Harness initialValue={120} />);
    const slider = screen.getByRole("slider", { name: "BPM" });

    // Dragging beyond threshold updates value and suppresses click typing
    fireEvent.pointerDown(slider, { pointerId: 1, button: 0, clientX: 20, clientY: 100 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientX: 20, clientY: 92 });
    fireEvent.pointerUp(slider, { pointerId: 1, clientX: 20, clientY: 92 });
    fireEvent.click(slider);
    expect(screen.queryByRole("textbox", { name: "BPM" })).not.toBeInTheDocument();
    expect(slider).toHaveAttribute("aria-valuenow", "122");

    // Single click without drag enters typing mode
    fireEvent.pointerDown(slider, { pointerId: 2, button: 0, clientX: 20, clientY: 100 });
    fireEvent.pointerUp(slider, { pointerId: 2, clientX: 20, clientY: 100 });
    fireEvent.click(slider);
    const input = screen.getByRole("textbox", { name: "BPM" });
    expect(input).toHaveValue("122");

    // Escape exits typing and refocuses slider
    fireEvent.keyDown(input, { key: "Escape" });
    const refocused = screen.getByRole("slider", { name: "BPM" });
    expect(refocused).toHaveFocus();

    // Enter opens inline typing directly
    fireEvent.keyDown(refocused, { key: "Enter" });
    const enterInput = screen.getByRole("textbox", { name: "BPM" });
    fireEvent.change(enterInput, { target: { value: "135" } });
    fireEvent.keyDown(enterInput, { key: "Enter" });
    const committed = screen.getByRole("slider", { name: "BPM" });
    expect(committed).toHaveAttribute("aria-valuenow", "135");
    expect(committed).toHaveFocus();
  });

  it("supports ArrowRight, ArrowLeft, PageUp, PageDown, Home, and End keys", () => {
    render(<Harness initialValue={120} min={60} max={200} step={2} />);
    const slider = screen.getByRole("slider", { name: "BPM" });

    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(slider).toHaveAttribute("aria-valuenow", "122");

    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    expect(slider).toHaveAttribute("aria-valuenow", "120");

    fireEvent.keyDown(slider, { key: "PageUp" });
    expect(slider).toHaveAttribute("aria-valuenow", "140");

    fireEvent.keyDown(slider, { key: "PageDown" });
    expect(slider).toHaveAttribute("aria-valuenow", "120");

    fireEvent.keyDown(slider, { key: "Home" });
    expect(slider).toHaveAttribute("aria-valuenow", "60");

    fireEvent.keyDown(slider, { key: "End" });
    expect(slider).toHaveAttribute("aria-valuenow", "200");
  });
});
