import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { InstrumentOption, TrackData } from "../types/music";
import { ChannelRack, type ChannelRackProps } from "./ChannelRack";

afterEach(cleanup);

const KEYS: InstrumentOption = {
  id: "electric_piano_1",
  label: "Electric Piano",
  category: "Keys",
  gm_program: 4,
  soundfont_name: "GeneralUser",
  octave_range: "2-6",
  role_hint: "",
};

const BASS: InstrumentOption = {
  id: "electric_bass_finger",
  label: "Fingerstyle Bass",
  category: "Bass",
  gm_program: 33,
  soundfont_name: "GeneralUser",
  octave_range: "1-4",
  role_hint: "",
};

const INSTRUMENTS: Record<string, InstrumentOption> = {
  electric_piano_1: KEYS,
  electric_bass_finger: BASS,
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
    bars: 4,
    muted: false,
    solo: false,
    volume: 0.8,
    ...overrides,
  };
}

const TRACK_A = makeTrack();
const TRACK_B = makeTrack({
  id: "track-2",
  name: "Finger Bass",
  instrument_id: "electric_bass_finger",
  musical_summary: "Root-fifth pocket",
  notes: [
    { midi: 36, pitch: "C2", start_beat: 0, duration_beats: 1, velocity: 104 },
    { midi: 43, pitch: "G2", start_beat: 1, duration_beats: 0.5, velocity: 98 },
    { midi: 36, pitch: "C2", start_beat: 1.5, duration_beats: 0.5, velocity: 92 },
  ],
  volume: 0.7,
});

function makeProps(overrides: Partial<ChannelRackProps> = {}): ChannelRackProps {
  return {
    displayBars: 4,
    chords: [],
    isSuggesting: false,
    tracks: [TRACK_A],
    selectedTrackId: null,
    undoByTrackId: {},
    refiningTrackIds: new Set<string>(),
    isPlaying: false,
    currentBeat: 0,
    instrumentById: (id) => INSTRUMENTS[id],
    onUpdateChordBar: vi.fn(),
    onSuggestChords: vi.fn(),
    onClearChords: vi.fn(),
    onToggleMute: vi.fn(),
    onToggleSolo: vi.fn(),
    onVolumeChange: vi.fn(),
    onUndo: vi.fn(),
    onDelete: vi.fn(),
    onDownloadMidi: vi.fn(),
    onSelect: vi.fn(),
    onShiftOctave: vi.fn(),
    onRegenerate: vi.fn(),
    onExtend: vi.fn(),
    ...overrides,
  };
}

describe("ChannelRack", () => {
  it("renders caption, chord inputs labeled Bar 1..N, and suggest/clear buttons", () => {
    const props = makeProps({ chords: ["Cm9", "", "G7", ""] });
    const { rerender } = render(<ChannelRack {...props} />);

    expect(screen.getByText("CHANNEL RACK — 4 BARS")).toBeInTheDocument();
    expect(screen.getByLabelText("Bar 1")).toHaveValue("Cm9");
    expect(screen.getByLabelText("Bar 2")).toHaveValue("");
    expect(screen.getByLabelText("Bar 4")).toHaveAttribute("placeholder", "—");
    expect(screen.queryByLabelText("Bar 5")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Bar 2"), { target: { value: "Fm9" } });
    expect(props.onUpdateChordBar).toHaveBeenCalledWith(1, "Fm9");

    fireEvent.click(screen.getByRole("button", { name: "Shuffle Chords" }));
    expect(props.onSuggestChords).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Clear chord chart" }));
    expect(props.onClearChords).toHaveBeenCalledTimes(1);

    rerender(<ChannelRack {...props} chords={[]} />);
    expect(screen.getByRole("button", { name: "Suggest Chords" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clear chord chart" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Bar 3")).toHaveValue("");
  });

  it("shows a ghost row when empty", () => {
    render(<ChannelRack {...makeProps({ tracks: [], chords: [] })} />);

    expect(screen.getByTestId("ghost-row")).toHaveTextContent(
      "Rack is empty — describe your first part in the composer below",
    );
    expect(screen.queryByLabelText("Select Warm Rhodes")).not.toBeInTheDocument();
    expect(screen.getByText("CHANNEL RACK — 4 BARS")).toBeInTheDocument();
  });

  it("renders one row per track with instrument labels", () => {
    const props = makeProps({
      tracks: [TRACK_A, TRACK_B],
      selectedTrackId: TRACK_B.id,
      undoByTrackId: { [TRACK_A.id]: TRACK_A },
    });
    render(<ChannelRack {...props} />);

    const rowA = screen.getByLabelText("Select Warm Rhodes");
    const rowB = screen.getByLabelText("Select Finger Bass");
    expect(rowA).toHaveAttribute("aria-pressed", "false");
    expect(rowB).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/Electric Piano/)).toBeInTheDocument();
    expect(screen.getByText(/Fingerstyle Bass/)).toBeInTheDocument();
    expect(screen.getAllByLabelText(/piano roll preview/)).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Undo Warm Rhodes" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Undo Finger Bass" })).toBeDisabled();

    const [stripA, stripB] = screen.getAllByLabelText(/piano roll preview/);
    const fillsA = Array.from(stripA?.querySelectorAll("rect") ?? []).map((rect) =>
      rect.getAttribute("fill"),
    );
    const fillsB = Array.from(stripB?.querySelectorAll("rect") ?? []).map((rect) =>
      rect.getAttribute("fill"),
    );
    expect(new Set(fillsA).size).toBe(1);
    expect(new Set(fillsB).size).toBe(1);
    expect(fillsA[0]).not.toBe(fillsB[0]);

    fireEvent.click(rowA);
    expect(props.onSelect).toHaveBeenCalledWith("track-1");
  });

  it("forwards octave shift, regenerate, and regeneratingTrackIds busy state to rows", () => {
    const props = makeProps({
      tracks: [TRACK_A, TRACK_B],
      regeneratingTrackIds: new Set([TRACK_B.id]),
    });
    render(<ChannelRack {...props} />);

    expect(screen.getByRole("status", { name: "Regenerating Finger Bass" })).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Regenerating Warm Rhodes" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Octave up for Warm Rhodes" }));
    expect(props.onShiftOctave).toHaveBeenCalledWith("track-1", 1);

    fireEvent.click(screen.getByRole("button", { name: "Regenerate Warm Rhodes" }));
    expect(props.onRegenerate).toHaveBeenCalledWith(TRACK_A);
  });

  it("forwards extendingTrackIds, onExtend, mixed 4/8 bar tracks, and mirrored chord placeholders", () => {
    const track8 = makeTrack({ id: "track-8", name: "Lead 8B", bars: 8 });
    const props = makeProps({
      displayBars: 8,
      chords: ["Am9", "Fmaj7", "Dm9", "E7"],
      tracks: [track8, TRACK_B],
      extendingTrackIds: new Set([TRACK_B.id]),
    });
    render(<ChannelRack {...props} />);

    expect(screen.getByText("CHANNEL RACK — 8 BARS")).toBeInTheDocument();
    expect(screen.getByLabelText("Bar 5")).toHaveAttribute("placeholder", "Am9");
    expect(screen.getByLabelText("Bar 8")).toHaveAttribute("placeholder", "E7");
    expect(screen.getByRole("status", { name: "Extending Finger Bass" })).toBeInTheDocument();
    expect(screen.getByLabelText("8-bar track")).toBeInTheDocument();
    expect(screen.getByTestId("loop-repeat-overlay")).toBeInTheDocument();
  });

  it("renders chord preview toggle in CHORDS label cell and highlights active preview bar", () => {
    const onToggleChordPreview = vi.fn();
    const { rerender } = render(
      <ChannelRack
        {...makeProps({
          chords: ["   ", ""],
          onToggleChordPreview,
        })}
      />,
    );

    const previewBtn = screen.getByRole("button", { name: "Preview chord progression" });
    expect(previewBtn).toBeDisabled();

    rerender(
      <ChannelRack
        {...makeProps({
          chords: ["Cm9", "", "G7", ""],
          isPreviewingChords: false,
          previewChordBarIndex: null,
          onToggleChordPreview,
        })}
      />,
    );

    const enabledBtn = screen.getByRole("button", { name: "Preview chord progression" });
    expect(enabledBtn).toBeEnabled();
    expect(screen.getByLabelText("Bar 1")).not.toHaveClass("border-[var(--mc-orange)]");
    expect(screen.getByLabelText("Bar 2")).not.toHaveClass("border-[var(--mc-orange)]");

    fireEvent.click(enabledBtn);
    expect(onToggleChordPreview).toHaveBeenCalledTimes(1);

    rerender(
      <ChannelRack
        {...makeProps({
          chords: ["Cm9", "", "G7", ""],
          isPreviewingChords: true,
          previewChordBarIndex: 1,
          onToggleChordPreview,
        })}
      />,
    );

    const stopBtn = screen.getByRole("button", { name: "Stop chord preview" });
    expect(stopBtn).toBeEnabled();
    expect(screen.getByLabelText("Bar 2")).toHaveClass("border-[var(--mc-orange)]", "ring-1");
    expect(screen.getByLabelText("Bar 1")).not.toHaveClass("border-[var(--mc-orange)]");

    fireEvent.click(stopBtn);
    expect(onToggleChordPreview).toHaveBeenCalledTimes(2);
  });

  it("forwards editingTrackId and onEditNotes to the matching ChannelRow", () => {
    const onEditNotes = vi.fn();
    render(
      <ChannelRack
        {...makeProps({
          tracks: [TRACK_A, TRACK_B],
          editingTrackId: TRACK_B.id,
          onEditNotes,
        })}
      />,
    );

    const editA = screen.getByRole("button", { name: "Edit notes for Warm Rhodes" });
    const editB = screen.getByRole("button", { name: "Edit notes for Finger Bass" });
    expect(editA).toHaveAttribute("aria-pressed", "false");
    expect(editB).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(editA);
    expect(onEditNotes).toHaveBeenCalledWith(TRACK_A.id);
  });
});
