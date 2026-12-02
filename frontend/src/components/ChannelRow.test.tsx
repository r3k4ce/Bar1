import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { InstrumentOption, TrackData } from "../types/music";
import { ChannelRow, type ChannelRowProps } from "./ChannelRow";

afterEach(cleanup);

const INSTRUMENT: InstrumentOption = {
  id: "electric_piano_1",
  label: "Electric Piano",
  category: "Keys",
  gm_program: 4,
  soundfont_name: "GeneralUser",
  octave_range: "2-6",
  role_hint: "",
};

function makeTrack(overrides: Partial<TrackData> = {}): TrackData {
  return {
    id: "track-1",
    name: "Warm Rhodes",
    instrument_id: "electric_piano_1",
    prompt: "lush neo-soul chords",
    musical_summary: "Cm9 · Fm9 · G13 · A7b9",
    notes: [
      { midi: 60, pitch: "C4", start_beat: 0, duration_beats: 0.5, velocity: 96 },
      { midi: 67, pitch: "G4", start_beat: 0.5, duration_beats: 0.5, velocity: 82 },
    ],
    muted: false,
    solo: false,
    volume: 0.8,
    ...overrides,
  };
}

function makeProps(overrides: Partial<ChannelRowProps> = {}): ChannelRowProps {
  return {
    track: makeTrack(),
    loopBars: 4,
    index: 0,
    instrument: INSTRUMENT,
    canUndo: false,
    isBusy: false,
    isSelected: false,
    isPlaying: false,
    currentBeat: 0,
    onToggleMute: vi.fn(),
    onToggleSolo: vi.fn(),
    onVolumeChange: vi.fn(),
    onUndo: vi.fn(),
    onDelete: vi.fn(),
    onDownloadMidi: vi.fn(),
    onSelect: vi.fn(),
    ...overrides,
  };
}

function MutedHarness({ onToggleMute }: { onToggleMute: (trackId: string) => void }) {
  const [muted, setMuted] = useState(false);
  return (
    <ChannelRow
      {...makeProps({
        track: makeTrack({ muted }),
        onToggleMute: (trackId) => {
          onToggleMute(trackId);
          setMuted((value) => !value);
        },
      })}
    />
  );
}

function SelectionHarness({ onSelect }: { onSelect: (trackId: string) => void }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  return (
    <ChannelRow
      {...makeProps({
        isSelected: selectedId === "track-1",
        onSelect: (trackId) => {
          onSelect(trackId);
          setSelectedId((current) => (current === trackId ? null : trackId));
        },
      })}
    />
  );
}

describe("ChannelRow", () => {
  it("mute led toggles with aria-pressed; strip dims when muted", () => {
    const onToggleMute = vi.fn();
    render(<MutedHarness onToggleMute={onToggleMute} />);

    const led = screen.getByLabelText("Mute Warm Rhodes");
    const strip = screen
      .getByLabelText("4-bar piano roll preview with 2 notes")
      .parentElement?.parentElement;

    expect(led).toHaveAttribute("aria-pressed", "false");
    expect(strip).not.toHaveClass("opacity-50");

    fireEvent.click(led);

    expect(onToggleMute).toHaveBeenCalledWith("track-1");
    expect(led).toHaveAttribute("aria-pressed", "true");
    expect(strip).toHaveClass("opacity-50");
  });

  it("solo square toggles with aria-pressed", () => {
    const props = makeProps();
    const { rerender } = render(<ChannelRow {...props} />);

    const solo = screen.getByRole("button", { name: "Solo Warm Rhodes" });
    expect(solo).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(solo);
    expect(props.onToggleSolo).toHaveBeenCalledWith("track-1");
    expect(props.onSelect).not.toHaveBeenCalled();

    rerender(<ChannelRow {...props} track={makeTrack({ solo: true })} />);
    expect(solo).toHaveAttribute("aria-pressed", "true");
  });

  it("volume knob relays 0..1 changes with aria values", () => {
    const props = makeProps();
    render(<ChannelRow {...props} />);

    const knob = screen.getByRole("slider", { name: "Volume for Warm Rhodes" });
    expect(knob).toHaveAttribute("aria-valuenow", "80");

    fireEvent.keyDown(knob, { key: "ArrowUp" });
    expect(props.onVolumeChange).toHaveBeenCalledWith("track-1", 0.81);

    fireEvent.click(knob);
    expect(props.onSelect).not.toHaveBeenCalled();
  });

  it("click and Enter select; second call toggles via parent", () => {
    const onSelect = vi.fn();
    render(<SelectionHarness onSelect={onSelect} />);

    const row = screen.getByLabelText("Select Warm Rhodes");
    expect(row).not.toHaveAttribute("role");
    expect(row).toHaveAttribute("tabindex", "0");
    expect(row).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(row);
    expect(onSelect).toHaveBeenNthCalledWith(1, "track-1");
    expect(row).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByLabelText("Mute Warm Rhodes"));
    expect(onSelect).toHaveBeenCalledTimes(1);

    fireEvent.click(row);
    expect(onSelect).toHaveBeenNthCalledWith(2, "track-1");
    expect(row).toHaveAttribute("aria-pressed", "false");

    fireEvent.keyDown(row, { key: "Enter" });
    expect(onSelect).toHaveBeenNthCalledWith(3, "track-1");
    expect(row).toHaveAttribute("aria-pressed", "true");
  });

  it("hover-or-selected reveals undo, download and delete with labels", () => {
    const props = makeProps({ canUndo: false });
    const { rerender } = render(<ChannelRow {...props} />);

    const undo = screen.getByRole("button", { name: "Undo Warm Rhodes" });
    const download = screen.getByRole("button", { name: "Download MIDI for Warm Rhodes" });
    const remove = screen.getByRole("button", { name: "Delete Warm Rhodes" });
    const controls = undo.parentElement;

    expect(controls).toHaveClass("opacity-0");
    expect(controls).toHaveClass("group-hover:opacity-100");
    expect(undo).toBeDisabled();
    expect(screen.getByTitle("Cm9 · Fm9 · G13 · A7b9")).toBeInTheDocument();

    rerender(<ChannelRow {...props} canUndo isSelected />);

    expect(controls).toHaveClass("opacity-100");
    expect(undo).toBeEnabled();

    fireEvent.click(undo);
    fireEvent.click(download);
    fireEvent.click(remove);
    expect(props.onUndo).toHaveBeenCalledWith("track-1");
    expect(props.onDownloadMidi).toHaveBeenCalledWith(props.track);
    expect(props.onDelete).toHaveBeenCalledWith("track-1");
    expect(props.onSelect).not.toHaveBeenCalled();
  });

  it("delete is disabled while busy", () => {
    const props = makeProps({ canUndo: true, isBusy: true });
    render(<ChannelRow {...props} isSelected />);

    expect(screen.getByRole("button", { name: "Delete Warm Rhodes" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Undo Warm Rhodes" })).toBeDisabled();
    expect(screen.getByRole("status", { name: "Refining Warm Rhodes" })).toBeInTheDocument();
  });
});
