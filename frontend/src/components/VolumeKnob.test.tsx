import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { VolumeKnob } from "./VolumeKnob";

afterEach(cleanup);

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
    fireEvent.pointerMove(slider, { pointerId: 1, movementY: 20 });
    expect(slider).toHaveAttribute("aria-valuenow", "70");

    fireEvent.pointerMove(slider, { pointerId: 1, movementY: 400 });
    expect(slider).toHaveAttribute("aria-valuenow", "0");

    fireEvent.pointerUp(slider, { pointerId: 1 });
    fireEvent.pointerMove(slider, { pointerId: 1, movementY: -20 });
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

  it("wheel adjusts and clamps at 100", () => {
    render(<Harness initialVolume={0.98} />);
    const slider = screen.getByRole("slider", { name: LABEL });

    fireEvent.wheel(slider, { deltaY: -100 });
    expect(slider).toHaveAttribute("aria-valuenow", "99");

    fireEvent.wheel(slider, { deltaY: -100 });
    expect(slider).toHaveAttribute("aria-valuenow", "100");

    fireEvent.wheel(slider, { deltaY: -100 });
    expect(slider).toHaveAttribute("aria-valuenow", "100");

    fireEvent.wheel(slider, { deltaY: 100 });
    expect(slider).toHaveAttribute("aria-valuenow", "99");
  });
});
