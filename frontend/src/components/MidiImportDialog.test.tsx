import { fireEvent, render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import { describe, expect, it, vi } from "vitest";
import { MOCK_INSTRUMENT_MAP, MODE_LABELS, makeNote, makeTrack } from "../test/fixtures";
import type { ImportMidiResponse } from "../types/music";
import { MidiImportDialog } from "./MidiImportDialog";

function makeImportResult(overrides: Partial<ImportMidiResponse> = {}): ImportMidiResponse {
  return {
    filename: "session-demo.mid",
    tracks: [
      makeTrack({
        id: "t-1",
        name: "Rhodes Chords",
        instrument_id: "electric_piano_1",
        notes: [makeNote(60, 0, 2, 90), makeNote(64, 0, 2, 85)],
        bars: 4,
      }),
      makeTrack({
        id: "t-2",
        name: "Finger Bass",
        instrument_id: "electric_bass_finger",
        notes: [makeNote(45, 0, 1, 96)],
        bars: 4,
      }),
      makeTrack({
        id: "t-3",
        name: "Warm Pad",
        instrument_id: "pad_2_warm",
        notes: [makeNote(57, 0, 4, 72)],
        bars: 4,
      }),
      makeTrack({
        id: "t-4",
        name: "Saw Lead",
        instrument_id: "lead_2_sawtooth",
        notes: [makeNote(72, 2, 1, 100)],
        bars: 4,
      }),
      makeTrack({
        id: "t-5",
        name: "Counter Melody",
        instrument_id: "electric_piano_1",
        notes: [makeNote(67, 1, 1, 84)],
        bars: 4,
      }),
    ],
    bpm: 118,
    bpm_detected: true,
    key_root: "A",
    key_mode: "minor",
    bars: 4,
    chords: ["Am7", "Dm7", "G7", "Cmaj7"],
    warnings: [],
    ...overrides,
  };
}

describe("MidiImportDialog accessibility and layout", () => {
  it("gives all three metadata checkbox labels 24px minimum hit targets and 16px checkboxes", () => {
    render(
      <MidiImportDialog
        result={makeImportResult()}
        hasExistingTracks={true}
        modeLabels={MODE_LABELS}
        instrumentById={(id) => MOCK_INSTRUMENT_MAP[id]}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: /Import MIDI/i });
    const checkboxes = within(dialog).getAllByRole("checkbox");
    expect(checkboxes).toHaveLength(3);

    for (const checkbox of checkboxes) {
      expect(checkbox).toHaveClass("h-4", "w-4", "shrink-0");
      const label = checkbox.closest("label");
      expect(label).not.toBeNull();
      expect(label).toHaveClass("mc-hit-target", "min-h-6", "py-0.5");
    }
  });

  it("keeps the inferred chords checkbox disabled with minimum hit target height when no chords are detected", () => {
    render(
      <MidiImportDialog
        result={makeImportResult({ chords: [] })}
        hasExistingTracks={false}
        modeLabels={MODE_LABELS}
        instrumentById={(id) => MOCK_INSTRUMENT_MAP[id]}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: /Import MIDI/i });
    const chordsCheckbox = within(dialog).getByLabelText(/Apply inferred chords \(none detected\)/i);
    expect(chordsCheckbox).toBeDisabled();
    expect(chordsCheckbox).toHaveClass("h-4", "w-4", "shrink-0", "disabled:cursor-not-allowed");

    const chordsLabel = chordsCheckbox.closest("label");
    expect(chordsLabel).not.toBeNull();
    expect(chordsLabel).toHaveClass("mc-hit-target", "min-h-6", "py-0.5");
  });

  it("exposes a keyboard-focusable labelled region wrapping a valid track list", () => {
    render(
      <MidiImportDialog
        result={makeImportResult()}
        hasExistingTracks={true}
        modeLabels={MODE_LABELS}
        instrumentById={(id) => MOCK_INSTRUMENT_MAP[id]}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: /Import MIDI/i });
    const tracksRegion = within(dialog).getByRole("region", { name: "Detected tracks (5)" });
    expect(tracksRegion).toHaveAttribute("tabindex", "0");
    expect(tracksRegion).toHaveAttribute("aria-labelledby", "midi-import-tracks-heading");
    expect(tracksRegion).toHaveClass("mc-focus-ring", "max-h-40", "overflow-y-auto");
    expect(tracksRegion.tagName).toBe("DIV");

    const heading = document.getElementById("midi-import-tracks-heading");
    expect(heading).toHaveTextContent("Detected tracks (5)");

    const list = within(tracksRegion).getByRole("list");
    expect(list.tagName).toBe("UL");
    expect(within(list).getAllByRole("listitem")).toHaveLength(5);
  });

  it("reports zero axe-core violations with chords, warnings, and multiple tracks", async () => {
    render(
      <MidiImportDialog
        result={makeImportResult({
          warnings: ["Skipped 4 percussion notes on MIDI channel 9."],
        })}
        hasExistingTracks={true}
        modeLabels={MODE_LABELS}
        instrumentById={(id) => MOCK_INSTRUMENT_MAP[id]}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: /Import MIDI/i });
    const results = await axe.run(dialog);
    expect(results.violations).toEqual([]);
  });

  it("reports zero axe-core violations when no chords are detected and submits updated options", async () => {
    const onConfirm = vi.fn();
    render(
      <MidiImportDialog
        result={makeImportResult({ chords: [] })}
        hasExistingTracks={true}
        modeLabels={MODE_LABELS}
        instrumentById={(id) => MOCK_INSTRUMENT_MAP[id]}
        onClose={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: /Import MIDI/i });
    const results = await axe.run(dialog);
    expect(results.violations).toEqual([]);

    fireEvent.click(within(dialog).getByLabelText(/Apply detected tempo/i));
    fireEvent.click(within(dialog).getByRole("button", { name: /Import 5 Tracks/i }));

    expect(onConfirm).toHaveBeenCalledWith({
      mode: "replace",
      applyBpm: false,
      applyKey: true,
      applyChords: false,
    });
  });
});
