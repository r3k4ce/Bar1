import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChordAlternative } from "../types/music";
import {
  ChordBarAlternatives,
  type ChordBarAlternativesProps,
} from "./ChordBarAlternatives";

afterEach(cleanup);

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
    expect(screen.getByText(/finding alternatives/i)).toBeInTheDocument();

    rerender(
      <ChordBarAlternatives {...makeProps({ isLoading: false, alternatives: [] })} />,
    );
    expect(screen.getByText(/no alternatives/i)).toBeInTheDocument();
  });
});
