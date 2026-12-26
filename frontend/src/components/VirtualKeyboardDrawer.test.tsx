import { fireEvent, render, screen } from "@testing-library/react";
import axe from "axe-core";
import { describe, expect, it, vi } from "vitest";
import { MAX_TYPING_OCTAVE, MIN_TYPING_OCTAVE, QWERTY_KEY_MAPPINGS } from "../audio/liveInput";
import { VirtualKeyboardDrawer } from "./VirtualKeyboardDrawer";

const GUARDED_AXE_RULES = [
  "aria-allowed-attr",
  "aria-valid-attr",
  "aria-valid-attr-value",
  "button-name",
  "label-content-name-mismatch",
];

describe("VirtualKeyboardDrawer", () => {
  it("renders all 18 QWERTY key caps, octave root labels, target track, and passes axe a11y checks", async () => {
    const { container } = render(
      <VirtualKeyboardDrawer
        typingOctave={4}
        activeLivePitches={new Set([60, 61])}
        targetTrackName="Warm Rhodes"
        targetInstrumentLabel="Electric Piano"
        onShiftTypingOctave={vi.fn()}
        onNoteOn={vi.fn()}
        onNoteOff={vi.fn()}
        onReleasePointerNotes={vi.fn()}
        onCollapse={vi.fn()}
      />,
    );

    expect(screen.getByTestId("virtual-keyboard-drawer")).toBeInTheDocument();
    expect(screen.getByTestId("virtual-keyboard-target")).toHaveTextContent(
      "Warm Rhodes · Electric Piano",
    );
    expect(screen.getByTestId("virtual-keyboard-octave")).toHaveTextContent("C4");
    expect(screen.getByTestId("octave-root-C4")).toHaveTextContent("C4");
    expect(screen.getByTestId("octave-root-C5")).toHaveTextContent("C5");

    for (const mapping of QWERTY_KEY_MAPPINGS) {
      const keyButton = container.querySelector(
        `[data-qwerty-key="${mapping.label}"]`,
      ) as HTMLButtonElement | null;
      expect(keyButton).not.toBeNull();
      expect(keyButton).toHaveTextContent(mapping.label);
    }

    // Active pitches (C4=60, C#4=61) are illuminated; inactive pitch (D4=62) is not
    expect(screen.getByRole("button", { name: "C4 (key A)" })).toHaveAttribute(
      "data-live-active",
      "true",
    );
    expect(screen.getByRole("button", { name: "C#4 (key W)" })).toHaveAttribute(
      "data-live-active",
      "true",
    );
    expect(screen.getByRole("button", { name: "D4 (key S)" })).toHaveAttribute(
      "data-live-active",
      "false",
    );

    // Strip has touch-action: none to prevent scrolling during touch glissando
    expect(screen.getByTestId("virtual-keyboard-strip")).toHaveStyle({ touchAction: "none" });

    const results = await axe.run(container, {
      runOnly: {
        type: "rule",
        values: GUARDED_AXE_RULES,
      },
    });
    expect(results.violations).toEqual([]);
  });

  it("plays sustained pointer notes, supports mouse/touch glissando, and releases cleanly on up, cancel, leave, blur, and unmount", () => {
    const onNoteOn = vi.fn();
    const onNoteOff = vi.fn();
    const onReleasePointerNotes = vi.fn();

    const { unmount } = render(
      <VirtualKeyboardDrawer
        typingOctave={4}
        activeLivePitches={new Set()}
        targetTrackName="Synth Lead"
        onShiftTypingOctave={vi.fn()}
        onNoteOn={onNoteOn}
        onNoteOff={onNoteOff}
        onReleasePointerNotes={onReleasePointerNotes}
        onCollapse={vi.fn()}
      />,
    );

    const keyC4 = screen.getByRole("button", { name: "C4 (key A)" });
    const keyD4 = screen.getByRole("button", { name: "D4 (key S)" });
    const keyE4 = screen.getByRole("button", { name: "E4 (key D)" });
    const strip = screen.getByTestId("virtual-keyboard-strip");

    // Right-click is ignored
    fireEvent.pointerDown(keyC4, { pointerId: 1, pointerType: "mouse", button: 2 });
    expect(onNoteOn).not.toHaveBeenCalled();

    // Mouse down on C4 -> drag enter D4 -> pointer up on window
    fireEvent.pointerDown(keyC4, { pointerId: 1, pointerType: "mouse", button: 0 });
    expect(onNoteOn).toHaveBeenCalledWith(1, 60);

    fireEvent.pointerEnter(keyD4, { pointerId: 1, pointerType: "mouse" });
    expect(onNoteOn).toHaveBeenCalledWith(1, 62);

    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(onNoteOff).toHaveBeenCalledWith(1);

    // Touch glissando via elementFromPoint on pointerMove + pointerLeave release
    onNoteOn.mockClear();
    onNoteOff.mockClear();
    const originalElementFromPoint = document.elementFromPoint;
    document.elementFromPoint = vi.fn().mockReturnValue(keyE4);
    try {
      fireEvent.pointerDown(keyC4, { pointerId: 7, pointerType: "touch", button: 0 });
      expect(onNoteOn).toHaveBeenCalledWith(7, 60);

      fireEvent.pointerMove(strip, { pointerId: 7, pointerType: "touch", clientX: 50, clientY: 20 });
      expect(onNoteOn).toHaveBeenCalledWith(7, 64);

      fireEvent.pointerLeave(strip, { pointerId: 7 });
      expect(onNoteOff).toHaveBeenCalledWith(7);
    } finally {
      document.elementFromPoint = originalElementFromPoint;
    }

    // Window blur releases held pointers
    onReleasePointerNotes.mockClear();
    fireEvent.pointerDown(keyC4, { pointerId: 9, pointerType: "mouse", button: 0 });
    fireEvent.blur(window);
    expect(onReleasePointerNotes).toHaveBeenCalledTimes(1);

    // Unmount calls onReleasePointerNotes to prevent stuck notes on collapse
    onReleasePointerNotes.mockClear();
    unmount();
    expect(onReleasePointerNotes).toHaveBeenCalledTimes(1);
  });

  it("handles octave stepper boundaries, out-of-range keys at C9, record badges, and collapse action", () => {
    const onShiftTypingOctave = vi.fn();
    const onCollapse = vi.fn();
    const onNoteOn = vi.fn();

    const { rerender } = render(
      <VirtualKeyboardDrawer
        typingOctave={MIN_TYPING_OCTAVE}
        activeLivePitches={new Set()}
        targetTrackName={null}
        isRecordArmed={true}
        isRecording={false}
        onShiftTypingOctave={onShiftTypingOctave}
        onNoteOn={onNoteOn}
        onNoteOff={vi.fn()}
        onReleasePointerNotes={vi.fn()}
        onCollapse={onCollapse}
      />,
    );

    expect(screen.getByTestId("virtual-keyboard-target")).toHaveTextContent("Acoustic Grand Piano");
    expect(screen.getByTestId("virtual-keyboard-rec-badge")).toHaveTextContent("Armed");
    expect(screen.getByRole("button", { name: "Virtual keyboard octave down" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Virtual keyboard octave up" }));
    expect(onShiftTypingOctave).toHaveBeenCalledWith(1);

    fireEvent.click(screen.getByRole("button", { name: "Hide virtual keyboard" }));
    expect(onCollapse).toHaveBeenCalledTimes(1);

    // At MAX_TYPING_OCTAVE (C9), pitches > 127 (e.g. G#9 / key Y) are disabled
    rerender(
      <VirtualKeyboardDrawer
        typingOctave={MAX_TYPING_OCTAVE}
        activeLivePitches={new Set()}
        targetTrackName="Lead"
        isRecordArmed={true}
        isRecording={true}
        onShiftTypingOctave={onShiftTypingOctave}
        onNoteOn={onNoteOn}
        onNoteOff={vi.fn()}
        onReleasePointerNotes={vi.fn()}
        onCollapse={onCollapse}
      />,
    );

    expect(screen.getByTestId("virtual-keyboard-rec-badge")).toHaveTextContent("Recording");
    expect(screen.getByRole("button", { name: "Virtual keyboard octave up" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "G9 (key G)" })).toBeEnabled();
    const outOfRangeKey = screen.getByRole("button", { name: "Out of range (key Y)" });
    expect(outOfRangeKey).toBeDisabled();
    fireEvent.pointerDown(outOfRangeKey, { pointerId: 3, pointerType: "mouse", button: 0 });
    expect(onNoteOn).not.toHaveBeenCalled();
  });
});
