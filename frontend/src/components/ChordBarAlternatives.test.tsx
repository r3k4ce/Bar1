import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { ChordAlternative } from "../types/music";
import {
  ChordBarAlternatives,
  type ChordBarAlternativesProps,
} from "./ChordBarAlternatives";

const SAMPLE_ALTERNATIVES: ChordAlternative[] = [
  { symbol: "Fm11", category: "color", label: "Add 11th color extension" },
  { symbol: "Abmaj7", category: "substitute", label: "Relative major sub" },
  { symbol: "Bbm7", category: "borrowed", label: "Borrowed iv minor" },
  { symbol: "Db7", category: "leading", label: "Tritone lead into G7" },
];

function makeProps(
  overrides: Partial<ChordBarAlternativesProps> = {},
): ChordBarAlternativesProps {
  return {
    barIndex: 1,
    currentSymbol: "Fm9",
    nextSymbol: "G7",
    alternatives: SAMPLE_ALTERNATIVES,
    isLoading: false,
    onPreviewChord: vi.fn(),
    onSelectAlternative: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
}

describe("ChordBarAlternatives", () => {
  it("renders a dialog with bar context, category badges, chord symbols, and rationale labels", () => {
    render(<ChordBarAlternatives {...makeProps()} />);

    const dialog = screen.getByRole("dialog", { name: /bar 2/i });
    expect(dialog).toBeInTheDocument();
    expect(screen.getByText(/Bar 2/)).toBeInTheDocument();
    expect(screen.getByText("Fm9")).toBeInTheDocument();
    expect(screen.getByText(/→ G7/)).toBeInTheDocument();

    expect(screen.getByText("Fm11")).toBeInTheDocument();
    expect(screen.getByText(/Add 11th color extension/)).toBeInTheDocument();
    expect(screen.getByText("Color")).toBeInTheDocument();

    expect(screen.getByText("Abmaj7")).toBeInTheDocument();
    expect(screen.getByText("Substitute")).toBeInTheDocument();

    expect(screen.getByText("Bbm7")).toBeInTheDocument();
    expect(screen.getByText("Borrowed")).toBeInTheDocument();

    expect(screen.getByText("Db7")).toBeInTheDocument();
    expect(screen.getByText("Leading")).toBeInTheDocument();
  });

  it("fires onPreviewChord without selecting or closing when audition button is clicked", () => {
    const props = makeProps();
    render(<ChordBarAlternatives {...props} />);

    const previewBtn = screen.getByRole("button", { name: /preview fm11/i });
    fireEvent.click(previewBtn);

    expect(props.onPreviewChord).toHaveBeenCalledTimes(1);
    expect(props.onPreviewChord).toHaveBeenCalledWith("Fm11");
    expect(props.onSelectAlternative).not.toHaveBeenCalled();
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it("fires onSelectAlternative when an alternative is clicked", () => {
    const props = makeProps();
    render(<ChordBarAlternatives {...props} />);

    fireEvent.click(screen.getByText("Abmaj7"));

    expect(props.onSelectAlternative).toHaveBeenCalledTimes(1);
    expect(props.onSelectAlternative).toHaveBeenCalledWith("Abmaj7");
  });

  it("fires onClose on Escape key and outside click, but not inside click", () => {
    const props = makeProps();
    render(
      <div>
        <button type="button">Outside target</button>
        <ChordBarAlternatives {...props} />
      </div>,
    );

    const dialog = screen.getByRole("dialog");
    fireEvent.mouseDown(dialog);
    expect(props.onClose).not.toHaveBeenCalled();

    fireEvent.mouseDown(screen.getByRole("button", { name: "Outside target" }));
    expect(props.onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(props.onClose).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole("button", { name: /close alternatives/i }));
    expect(props.onClose).toHaveBeenCalledTimes(3);
  });

  it("renders loading and empty states cleanly", () => {
    const { rerender } = render(
      <ChordBarAlternatives {...makeProps({ isLoading: true, alternatives: [] })} />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(/finding alternatives/i);

    rerender(
      <ChordBarAlternatives {...makeProps({ isLoading: false, alternatives: [] })} />,
    );
    expect(screen.getByText(/no alternatives/i)).toBeInTheDocument();
  });

  it("moves focus inside on open, traps Tab/Shift+Tab, and restores focus to trigger on close", () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Alternatives for bar 2
          </button>
          {open && (
            <ChordBarAlternatives
              {...makeProps({
                onClose: () => setOpen(false),
                onSelectAlternative: () => setOpen(false),
              })}
            />
          )}
        </div>
      );
    }

    render(<Harness />);
    const trigger = screen.getByRole("button", { name: "Alternatives for bar 2" });
    trigger.focus();
    fireEvent.click(trigger);

    const closeBtn = screen.getByRole("button", { name: /close alternatives/i });
    expect(closeBtn).toHaveFocus();

    // Shift+Tab from first focusable wraps to the last button inside the dialog.
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    const lastSelectBtn = screen.getByText("Db7").closest("button")!;
    expect(lastSelectBtn).toHaveFocus();

    // Tab from last focusable wraps back to the first button inside the dialog.
    fireEvent.keyDown(document, { key: "Tab" });
    expect(closeBtn).toHaveFocus();

    // Escape closes and returns focus to the triggering button.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    // Selecting an alternative also restores focus to the triggering button.
    fireEvent.click(trigger);
    fireEvent.click(screen.getByText("Abmaj7"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});
