import { act, fireEvent, render, screen } from "@testing-library/react";
import { Profiler, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { createPlayheadStore } from "../audio/playheadStore";
import type { NoteClipboard } from "../music/pianoRollOps";
import {
  setCharacterShortcutOverride,
  setSingleKeyShortcutsEnabled,
} from "../state/shortcutPreferences";
import { MOCK_INSTRUMENT_MAP, makeTrack as makeBaseTrack } from "../test/fixtures";
import type { TrackData } from "../types/music";
import { PianoRoll, type PianoRollProps } from "./PianoRoll";

const INSTRUMENTS = MOCK_INSTRUMENT_MAP;

function makeTrack(overrides: Partial<TrackData> = {}): TrackData {
  return makeBaseTrack({
    id: "t1",
    musical_summary: "Am9",
    notes: [
      { midi: 60, pitch: "C4", start_beat: 0.11, duration_beats: 0.5, velocity: 90 },
      { midi: 64, pitch: "E4", start_beat: 1.38, duration_beats: 0.5, velocity: 95 },
    ],
    ...overrides,
  });
}

function makeProps(overrides: Partial<PianoRollProps> = {}): PianoRollProps {
  const track = overrides.track ?? makeTrack();
  return {
    track,
    tracks: [track],
    trackIndex: 0,
    instrument: INSTRUMENTS[track.instrument_id],
    instrumentById: (id) => INSTRUMENTS[id],
    keyRoot: "C",
    keyMode: "major",
    canUndo: false,
    isBusy: false,
    isPlaying: false,
    currentBeat: 0,
    isExpanded: true,
    isDialogOpen: false,
    onCommitNotes: vi.fn(),
    onUndo: vi.fn(),
    onPreviewNote: vi.fn(),
    onSelectEditTrack: vi.fn(),
    onToggleExpanded: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
}

function mockGridRect(grid: HTMLElement) {
  vi.spyOn(grid, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    width: 800,
    height: 1168,
    right: 800,
    bottom: 1168,
    toJSON: () => ({}),
  });
}

describe("PianoRoll", () => {
  it("renders header controls, scale shading, note blocks, and live playhead", () => {
    const props = makeProps({ isPlaying: true, currentBeat: 2 });
    render(<PianoRoll {...props} />);

    expect(screen.getByText(/Warm Rhodes/)).toBeInTheDocument();
    expect(screen.getByText("4B")).toBeInTheDocument();
    expect(screen.getByLabelText("Quantize grid")).toHaveValue("1/16");
    expect(screen.getByRole("button", { name: "Snap to grid" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "Highlight scale" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getAllByTestId("piano-roll-note")).toHaveLength(2);
    expect(screen.getByTestId("piano-roll-playhead")).toBeInTheDocument();

    // Scale shading toggles row attribute
    const grid = screen.getByTestId("piano-roll-grid");
    expect(grid.querySelectorAll('[data-in-scale="true"]').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Highlight scale" }));
    expect(grid.querySelectorAll('[data-in-scale="true"]').length).toBe(0);
  });

  it("auditions pitch when clicking a piano key and supports track switcher", () => {
    const track1 = makeTrack();
    const track2 = makeTrack({ id: "t2", name: "Deep Bass", instrument_id: "electric_bass_finger" });
    const props = makeProps({ tracks: [track1, track2] });
    render(<PianoRoll {...props} />);

    fireEvent.click(screen.getByRole("button", { name: "Audition C4" }));
    expect(props.onPreviewNote).toHaveBeenCalledWith("electric_piano_1", 60);

    const switcher = screen.getByLabelText("Edit track");
    fireEvent.change(switcher, { target: { value: "t2" } });
    expect(props.onSelectEditTrack).toHaveBeenCalledWith("t2");
  });

  it("supports click, Shift+click, Ctrl+A, and Escape selection lifecycle", () => {
    const props = makeProps();
    render(<PianoRoll {...props} />);

    const notes = screen.getAllByTestId("piano-roll-note");
    fireEvent.pointerDown(notes[0]!, { button: 0, clientX: 10, clientY: 584 });
    fireEvent.pointerUp(window, { clientX: 10, clientY: 584 });

    expect(notes[0]).toHaveAttribute("data-selected", "true");
    expect(notes[1]).toHaveAttribute("data-selected", "false");
    expect(props.onPreviewNote).toHaveBeenCalledWith("electric_piano_1", 60, 90);

    fireEvent.pointerDown(notes[1]!, { button: 0, shiftKey: true, clientX: 70, clientY: 520 });
    fireEvent.pointerUp(window, { clientX: 70, clientY: 520 });
    expect(notes[0]).toHaveAttribute("data-selected", "true");
    expect(notes[1]).toHaveAttribute("data-selected", "true");

    // Shift+click again deselects note 1
    fireEvent.pointerDown(notes[1]!, { button: 0, shiftKey: true, clientX: 70, clientY: 520 });
    fireEvent.pointerUp(window, { clientX: 70, clientY: 520 });
    expect(notes[1]).toHaveAttribute("data-selected", "false");

    // Ctrl+A selects all
    fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    expect(screen.getByRole("button", { name: "Quantize (2)" })).toBeInTheDocument();

    // First Escape clears selection, second closes PianoRoll
    fireEvent.keyDown(window, { key: "Escape" });
    expect(props.onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Quantize" })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("quantizes all notes or selected notes via button and Q shortcut", () => {
    const onCommitNotes = vi.fn();
    render(<PianoRoll {...makeProps({ onCommitNotes })} />);

    // Select only note 1 (at 1.38) and quantize on 1/16 -> 1.5 while note 0 stays 0.11
    const notes = screen.getAllByTestId("piano-roll-note");
    fireEvent.pointerDown(notes[1]!, { button: 0, clientX: 70, clientY: 520 });
    fireEvent.pointerUp(window, { clientX: 70, clientY: 520 });

    fireEvent.click(screen.getByRole("button", { name: "Quantize (1)" }));
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, start_beat: 0.11 }),
      expect.objectContaining({ midi: 64, start_beat: 1.5 }),
    ]);

    // Clear selection, switch grid to 1/8, press Q -> quantizes all notes
    onCommitNotes.mockClear();
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.change(screen.getByLabelText("Quantize grid"), { target: { value: "1/8" } });
    fireEvent.keyDown(window, { key: "q" });
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, start_beat: 0 }),
      expect.objectContaining({ midi: 64, start_beat: 1.5 }),
    ]);
  });

  it("drags notes snapped when Snap is ON and freely off-grid when Snap is OFF or Alt is held", () => {
    const onCommitNotes = vi.fn();
    const onPreviewNote = vi.fn();
    const track = makeTrack({
      notes: [{ midi: 60, pitch: "C4", start_beat: 0, duration_beats: 0.5, velocity: 90 }],
    });
    render(<PianoRoll {...makeProps({ track, onCommitNotes, onPreviewNote })} />);

    const grid = screen.getByTestId("piano-roll-grid");
    mockGridRect(grid);

    const noteEl = screen.getAllByTestId("piano-roll-note")[0]!;
    // Start at x=5 (0.1 beats), y=584 (C4 row 36). Move by +61px (+1.22 beats -> snaps to 1.25) and -32px (+2 rows = +2 semitones -> D4=62)
    fireEvent.pointerDown(noteEl, { button: 0, clientX: 5, clientY: 584 });
    fireEvent.pointerMove(window, { clientX: 66, clientY: 552 });
    // Should NOT commit on pointerMove
    expect(onCommitNotes).not.toHaveBeenCalled();
    expect(onPreviewNote).toHaveBeenCalledWith("electric_piano_1", 62, 90);

    fireEvent.pointerUp(window, { clientX: 66, clientY: 552 });
    expect(onCommitNotes).toHaveBeenCalledTimes(1);
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 62, pitch: "D4", start_beat: 1.25 }),
    ]);

    // Hold Alt while dragging -> free off-grid placement (x: 5 -> 61 = +1.12 beats)
    onCommitNotes.mockClear();
    fireEvent.pointerDown(noteEl, { button: 0, clientX: 5, clientY: 584 });
    fireEvent.pointerMove(window, { clientX: 61, clientY: 584, altKey: true });
    fireEvent.pointerUp(window, { clientX: 61, clientY: 584, altKey: true });
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, start_beat: 1.12 }),
    ]);

    // Toggle Snap OFF -> free off-grid placement without Alt
    onCommitNotes.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Snap to grid" }));
    expect(screen.getByRole("button", { name: "Snap to grid" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    fireEvent.pointerDown(noteEl, { button: 0, clientX: 5, clientY: 584 });
    fireEvent.pointerMove(window, { clientX: 43, clientY: 584 });
    fireEvent.pointerUp(window, { clientX: 43, clientY: 584 });
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, start_beat: 0.76 }),
    ]);
  });

  it("resizes note duration via right-edge handle and commits on pointerUp", () => {
    const onCommitNotes = vi.fn();
    const track = makeTrack({
      notes: [{ midi: 60, pitch: "C4", start_beat: 0, duration_beats: 0.5, velocity: 90 }],
    });
    render(<PianoRoll {...makeProps({ track, onCommitNotes })} />);

    const grid = screen.getByTestId("piano-roll-grid");
    mockGridRect(grid);

    const handle = screen.getByTestId("note-resize-handle");
    // Original end = 0.5 beat (25px). Drag right to x=62 (1.24 beats -> snaps to 1.25)
    fireEvent.pointerDown(handle, { button: 0, clientX: 25, clientY: 584 });
    fireEvent.pointerMove(window, { clientX: 62, clientY: 584 });
    expect(onCommitNotes).not.toHaveBeenCalled();
    fireEvent.pointerUp(window, { clientX: 62, clientY: 584 });

    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, start_beat: 0, duration_beats: 1.25 }),
    ]);
  });

  it("resizes note start beat via left-edge handle in snapped and free modes while keeping release beat fixed", () => {
    const onCommitNotes = vi.fn();
    const track = makeTrack({
      notes: [{ midi: 60, pitch: "C4", start_beat: 1.0, duration_beats: 1.0, velocity: 90 }],
    });
    render(<PianoRoll {...makeProps({ track, onCommitNotes })} />);

    const grid = screen.getByTestId("piano-roll-grid");
    mockGridRect(grid);

    const startHandle = screen.getByTestId("note-resize-start-handle");
    const endHandle = screen.getByTestId("note-resize-handle");
    expect(startHandle).toHaveClass("max-w-[30%]");
    expect(endHandle).toHaveClass("max-w-[30%]");

    // 800px / 16 beats = 50px per beat. Original note: start=1.0 (50px), end=2.0 (100px).
    // Drag left to x=24 (0.48 beats -> snaps to 0.5). Release beat stays 2.0 -> duration=1.5.
    fireEvent.pointerDown(startHandle, { button: 0, clientX: 50, clientY: 584 });
    fireEvent.pointerMove(window, { clientX: 24, clientY: 584 });
    expect(onCommitNotes).not.toHaveBeenCalled();
    fireEvent.pointerUp(window, { clientX: 24, clientY: 584 });

    expect(onCommitNotes).toHaveBeenCalledTimes(1);
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, start_beat: 0.5, duration_beats: 1.5 }),
    ]);

    // Hold Alt for free mode and drag right past release beat -> clamps to MIN_DURATION_BEATS (0.0625)
    onCommitNotes.mockClear();
    fireEvent.pointerDown(startHandle, { button: 0, clientX: 50, clientY: 584 });
    fireEvent.pointerMove(window, { clientX: 110, clientY: 584, altKey: true });
    fireEvent.pointerUp(window, { clientX: 110, clientY: 584, altKey: true });

    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, start_beat: 1.9375, duration_beats: 0.0625 }),
    ]);

    // Drag left past beat 0 -> clamps to start_beat 0 with fixed end beat 2.0
    onCommitNotes.mockClear();
    fireEvent.pointerDown(startHandle, { button: 0, clientX: 50, clientY: 584 });
    fireEvent.pointerMove(window, { clientX: -20, clientY: 584 });
    fireEvent.pointerUp(window, { clientX: -20, clientY: 584 });

    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, start_beat: 0, duration_beats: 2.0 }),
    ]);
  });

  it("resizes multi-selected notes via left-edge handle and remaps selection after reordering on commit", () => {
    function StatefulRoll() {
      const [track, setTrack] = useState<TrackData>(() =>
        makeTrack({
          notes: [
            { midi: 60, pitch: "C4", start_beat: 0.5, duration_beats: 0.5, velocity: 90 },
            { midi: 64, pitch: "E4", start_beat: 1.0, duration_beats: 1.0, velocity: 95 },
            { midi: 67, pitch: "G4", start_beat: 2.0, duration_beats: 1.0, velocity: 95 },
          ],
        }),
      );
      return (
        <PianoRoll
          {...makeProps({
            track,
            tracks: [track],
            onCommitNotes: (_trackId, nextNotes) =>
              setTrack((prev) => ({ ...prev, notes: nextNotes })),
          })}
        />
      );
    }

    render(<StatefulRoll />);
    const grid = screen.getByTestId("piano-roll-grid");
    mockGridRect(grid);

    // Select notes 1 (E4 @ 1.0) and 2 (G4 @ 2.0), leaving note 0 (C4 @ 0.5) unselected
    const initialNotes = screen.getAllByTestId("piano-roll-note");
    fireEvent.pointerDown(initialNotes[1]!, { button: 0, clientX: 50, clientY: 520 });
    fireEvent.pointerUp(window, { clientX: 50, clientY: 520 });
    fireEvent.pointerDown(initialNotes[2]!, { button: 0, shiftKey: true, clientX: 100, clientY: 472 });
    fireEvent.pointerUp(window, { clientX: 100, clientY: 472 });

    // Drag note 1's left handle from beat 1.0 (50px) to beat 0.25 (12.5px -> 13px)
    // deltaStart = -0.75: E4 becomes start=0.25, dur=1.75 (reorders BEFORE C4 @ 0.5!),
    // G4 becomes start=1.25, dur=1.75.
    const startHandles = screen.getAllByTestId("note-resize-start-handle");
    fireEvent.pointerDown(startHandles[1]!, { button: 0, clientX: 50, clientY: 520 });
    fireEvent.pointerMove(window, { clientX: 13, clientY: 520 });
    fireEvent.pointerUp(window, { clientX: 13, clientY: 520 });

    const reorderedNotes = screen.getAllByTestId("piano-roll-note");
    expect(reorderedNotes).toHaveLength(3);
    // Index 0 is now E4 @ 0.25 (selected)
    expect(reorderedNotes[0]).toHaveAttribute("data-midi", "64");
    expect(reorderedNotes[0]).toHaveAttribute("data-start-beat", "0.25");
    expect(reorderedNotes[0]).toHaveAttribute("data-selected", "true");
    // Index 1 is now C4 @ 0.5 (unselected)
    expect(reorderedNotes[1]).toHaveAttribute("data-midi", "60");
    expect(reorderedNotes[1]).toHaveAttribute("data-start-beat", "0.5");
    expect(reorderedNotes[1]).toHaveAttribute("data-selected", "false");
    // Index 2 is G4 @ 1.25 (selected)
    expect(reorderedNotes[2]).toHaveAttribute("data-midi", "67");
    expect(reorderedNotes[2]).toHaveAttribute("data-start-beat", "1.25");
    expect(reorderedNotes[2]).toHaveAttribute("data-selected", "true");
  });

  it("adds notes on double-click, deletes via right-click or Delete key, and marquee selects", () => {
    const onCommitNotes = vi.fn();
    const onPreviewNote = vi.fn();
    const track = makeTrack({
      notes: [
        { midi: 60, pitch: "C4", start_beat: 0, duration_beats: 0.5, velocity: 90 },
        { midi: 64, pitch: "E4", start_beat: 2, duration_beats: 0.5, velocity: 90 },
      ],
    });
    render(<PianoRoll {...makeProps({ track, onCommitNotes, onPreviewNote })} />);

    const grid = screen.getByTestId("piano-roll-grid");
    mockGridRect(grid);

    // Double-click at beat 1.15 (x=57.5 -> floors to 1.0), MIDI 62 D4 (y=552, row 34)
    fireEvent.doubleClick(grid, { clientX: 57.5, clientY: 552 });
    expect(onPreviewNote).toHaveBeenCalledWith("electric_piano_1", 62, 92);
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, start_beat: 0 }),
      expect.objectContaining({ midi: 62, pitch: "D4", start_beat: 1, duration_beats: 0.25 }),
      expect.objectContaining({ midi: 64, start_beat: 2 }),
    ]);

    // Marquee drag covering beat 0..1 (x=0..50) and MIDI 59..61 (y=570..605) selects only note 0
    onCommitNotes.mockClear();
    fireEvent.pointerDown(grid, { button: 0, clientX: 0, clientY: 570 });
    fireEvent.pointerMove(window, { clientX: 40, clientY: 605 });
    expect(screen.getByTestId("piano-roll-marquee")).toBeInTheDocument();
    fireEvent.pointerUp(window, { clientX: 40, clientY: 605 });

    // Delete key deletes selected note 0
    fireEvent.keyDown(window, { key: "Delete" });
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 64, start_beat: 2 }),
    ]);

    // Right-click note 1 deletes it directly
    onCommitNotes.mockClear();
    const note1 = screen.getAllByTestId("piano-roll-note")[1]!;
    fireEvent.contextMenu(note1);
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, start_beat: 0 }),
    ]);
  });

  it("nudges, transposes, undoes, and respects dialog/busy/input guards", () => {
    const onCommitNotes = vi.fn();
    const onUndo = vi.fn();
    const onPreviewNote = vi.fn();
    const onToggleExpanded = vi.fn();
    const track = makeTrack({
      notes: [{ midi: 60, pitch: "C4", start_beat: 1, duration_beats: 0.5, velocity: 90 }],
    });

    const props = makeProps({
      track,
      canUndo: true,
      onCommitNotes,
      onUndo,
      onPreviewNote,
      onToggleExpanded,
    });
    const { rerender } = render(<PianoRoll {...props} />);

    // Select note 0
    fireEvent.pointerDown(screen.getAllByTestId("piano-roll-note")[0]!, {
      button: 0,
      clientX: 50,
      clientY: 584,
    });
    fireEvent.pointerUp(window, { clientX: 50, clientY: 584 });

    // ArrowRight with Snap ON nudges +0.25 (1/16)
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ start_beat: 1.25 }),
    ]);

    // ArrowLeft with Alt held nudges -0.0625 fine off-grid
    onCommitNotes.mockClear();
    fireEvent.keyDown(window, { key: "ArrowLeft", altKey: true });
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ start_beat: 0.9375 }),
    ]);

    // Shift+ArrowUp transposes +12 and auditions C5 (72)
    onCommitNotes.mockClear();
    onPreviewNote.mockClear();
    fireEvent.keyDown(window, { key: "ArrowUp", shiftKey: true });
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 72, pitch: "C5" }),
    ]);
    expect(onPreviewNote).toHaveBeenCalledWith("electric_piano_1", 72, 90);

    // Ctrl+Z and Undo button call onUndo
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    fireEvent.click(screen.getByRole("button", { name: "Undo Warm Rhodes" }));
    expect(onUndo).toHaveBeenCalledTimes(2);

    // Redo button disabled when canRedo is false; enabled and triggered via button, Ctrl/Cmd+Shift+Z, and Ctrl+Y
    const redoBtn = screen.getByRole("button", { name: "Redo Warm Rhodes" });
    expect(redoBtn).toBeDisabled();
    const onRedo = vi.fn();
    rerender(<PianoRoll {...props} canRedo={true} onRedo={onRedo} />);
    expect(redoBtn).toBeEnabled();
    fireEvent.click(redoBtn);
    fireEvent.keyDown(window, { key: "z", ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(window, { key: "z", metaKey: true, shiftKey: true });
    fireEvent.keyDown(window, { key: "y", ctrlKey: true });
    expect(onRedo).toHaveBeenCalledTimes(4);

    // Split/Expand button toggles
    fireEvent.click(screen.getByRole("button", { name: "Split view with Track Rack" }));
    expect(onToggleExpanded).toHaveBeenCalledTimes(1);

    // Space is never prevented by PianoRoll
    const spaceEvent = new KeyboardEvent("keydown", { key: " ", code: "Space", cancelable: true });
    window.dispatchEvent(spaceEvent);
    expect(spaceEvent.defaultPrevented).toBe(false);

    // Shortcuts ignored when focus is in SELECT/INPUT, when isDialogOpen=true, or when isBusy=true.
    onCommitNotes.mockClear();
    const select = screen.getByLabelText("Quantize grid");
    fireEvent.keyDown(select, { key: "Delete" });
    fireEvent.keyDown(select, { key: "q" });
    expect(onCommitNotes).not.toHaveBeenCalled();

    rerender(<PianoRoll {...props} isDialogOpen={true} />);
    fireEvent.keyDown(window, { key: "Delete" });
    fireEvent.keyDown(window, { key: "q" });
    expect(onCommitNotes).not.toHaveBeenCalled();

    rerender(<PianoRoll {...props} isBusy={true} />);
    expect(screen.getByRole("status", { name: "Updating Warm Rhodes" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "q" });
    expect(onCommitNotes).not.toHaveBeenCalled();
  });

  it("shows bar chord symbols in ruler, seeks on ruler bar click, and renders toggleable ghost notes", () => {
    const track1 = makeTrack({
      id: "t1",
      notes: [{ midi: 60, pitch: "C4", start_beat: 0, duration_beats: 1, velocity: 90 }],
    });
    const track2 = makeTrack({
      id: "t2",
      name: "Deep Bass",
      instrument_id: "electric_bass_finger",
      notes: [{ midi: 36, pitch: "C2", start_beat: 0, duration_beats: 1, velocity: 100 }],
      muted: false,
    });
    const track3Muted = makeTrack({
      id: "t3",
      name: "Muted Pad",
      notes: [{ midi: 67, pitch: "G4", start_beat: 2, duration_beats: 1, velocity: 70 }],
      muted: true,
    });
    const onSeekToBeat = vi.fn();

    render(
      <PianoRoll
        {...makeProps({
          track: track1,
          tracks: [track1, track2, track3Muted],
          chords: ["Am9", "Fmaj7", "Dm9", "E7"],
          onSeekToBeat,
        })}
      />,
    );

    expect(screen.getByText("Am9")).toBeInTheDocument();
    expect(screen.getByText("Fmaj7")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Bar 2 Fmaj7, play from this bar" }));
    expect(onSeekToBeat).toHaveBeenCalledWith(4);

    // Only track2's unmuted note should render as ghost note; active notes remain 1
    expect(screen.getAllByTestId("piano-roll-note")).toHaveLength(1);
    expect(screen.getAllByTestId("piano-roll-ghost-note")).toHaveLength(1);

    const ghostBtn = screen.getByRole("button", { name: "Ghost notes" });
    expect(ghostBtn).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(ghostBtn);
    expect(ghostBtn).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByTestId("piano-roll-ghost-note")).not.toBeInTheDocument();
  });

  it("shows velocity tooltip, updates velocity via selection slider, and duplicates with Ctrl+D", () => {
    const onCommitNotes = vi.fn();
    const track = makeTrack({
      notes: [{ midi: 60, pitch: "C4", start_beat: 0, duration_beats: 1, velocity: 90 }],
    });
    render(<PianoRoll {...makeProps({ track, onCommitNotes })} />);

    const noteEl = screen.getAllByTestId("piano-roll-note")[0]!;
    expect(noteEl).toHaveAttribute("title", "C4 · vel 90");
    expect(screen.queryByLabelText("Selected note velocity")).not.toBeInTheDocument();

    fireEvent.pointerDown(noteEl, { button: 0, clientX: 5, clientY: 584 });
    fireEvent.pointerUp(window, { clientX: 5, clientY: 584 });

    const velSlider = screen.getByLabelText("Selected note velocity");
    expect(velSlider).toHaveValue("90");
    fireEvent.change(velSlider, { target: { value: "115" } });
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, velocity: 115 }),
    ]);

    // Pointer-drag on velocity slider previews live and commits once on pointerUp
    onCommitNotes.mockClear();
    fireEvent.pointerDown(velSlider);
    fireEvent.change(velSlider, { target: { value: "105" } });
    expect(onCommitNotes).not.toHaveBeenCalled();
    fireEvent.pointerUp(velSlider);
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, velocity: 105 }),
    ]);

    onCommitNotes.mockClear();
    fireEvent.keyDown(window, { key: "d", ctrlKey: true });
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, start_beat: 0 }),
      expect.objectContaining({ midi: 60, start_beat: 1 }),
    ]);
  });

  it("renders sibling bar lock toggles and locked column overlay in bar ruler without nested buttons", () => {
    const onSeekToBeat = vi.fn();
    const onToggleBarLock = vi.fn();
    const track = makeTrack({
      bars: 4,
      locked_bars: [0, 2],
    });
    render(
      <PianoRoll
        {...makeProps({
          track,
          onSeekToBeat,
          onToggleBarLock,
        })}
      />,
    );

    const lockBar1 = screen.getByRole("button", { name: "Unlock Bar 1 of Warm Rhodes" });
    const lockBar2 = screen.getByRole("button", { name: "Lock Bar 2 of Warm Rhodes" });
    expect(lockBar1).toHaveAttribute("aria-pressed", "true");
    expect(lockBar2).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("piano-roll-locked-bar-0")).toBeInTheDocument();
    expect(screen.getByTestId("piano-roll-locked-bar-2")).toBeInTheDocument();
    expect(screen.queryByTestId("piano-roll-locked-bar-1")).not.toBeInTheDocument();

    // Ensure lock button is not nested inside seek button
    expect(lockBar1.closest("button[aria-label^='Play from']")).toBeNull();

    fireEvent.click(lockBar2);
    expect(onToggleBarLock).toHaveBeenCalledWith("t1", 1);
    expect(onSeekToBeat).not.toHaveBeenCalled();
  });

  it("syncs PianoRoll playhead transform on mount mid-playback, wraps to track bars, and cleans up on unmount", () => {
    const playheadStore = createPlayheadStore(18);
    const track = makeTrack({ bars: 4 });
    const { unmount } = render(
      <PianoRoll
        {...makeProps({
          track,
          isPlaying: true,
          currentBeat: undefined,
          playheadStore,
        })}
      />,
    );

    const playhead = screen.getByTestId("piano-roll-playhead");
    expect(playhead.style.transform).toBe("translateX(12.5%)");

    playheadStore.setBeat(20);
    expect(playhead.style.transform).toBe("translateX(25%)");

    unmount();
    expect(() => playheadStore.setBeat(24)).not.toThrow();
  });

  it("edits single velocity stalk and drag-paints velocity curves in the docked velocity lane", () => {
    const onCommitNotes = vi.fn();
    const track = makeTrack({
      notes: [
        { midi: 60, pitch: "C4", start_beat: 0, duration_beats: 0.5, velocity: 80 },
        { midi: 62, pitch: "D4", start_beat: 4, duration_beats: 0.5, velocity: 80 },
        { midi: 64, pitch: "E4", start_beat: 8, duration_beats: 0.5, velocity: 80 },
      ],
    });
    render(<PianoRoll {...makeProps({ track, onCommitNotes, isExpanded: true })} />);

    const canvas = screen.getByTestId("velocity-lane-canvas");
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      width: 800,
      height: 100,
      right: 800,
      bottom: 100,
      toJSON: () => ({}),
    });

    // Single-stalk vertical drag updates only note 0, previews live, and commits once on pointerUp
    const stalks = screen.getAllByTestId("velocity-stalk");
    expect(stalks).toHaveLength(3);
    fireEvent.pointerDown(stalks[0]!, { button: 0, clientX: 0, clientY: 50 });
    fireEvent.pointerMove(window, { clientX: 0, clientY: 0 });
    expect(onCommitNotes).not.toHaveBeenCalled();
    fireEvent.pointerUp(window, { clientX: 0, clientY: 0 });

    expect(onCommitNotes).toHaveBeenCalledTimes(1);
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, velocity: 127 }),
      expect.objectContaining({ midi: 62, velocity: 80 }),
      expect.objectContaining({ midi: 64, velocity: 80 }),
    ]);

    // Horizontal drag-paint across lane with no selection shapes a rising curve across all 3 notes
    // Beats 0, 4, 8 on 16-beat track -> x = 0, 200, 400. Drag from (0, y=80 -> vel ~26) to (400, y=0 -> vel 127)
    onCommitNotes.mockClear();
    fireEvent.pointerDown(canvas, { button: 0, clientX: 0, clientY: 80 });
    fireEvent.pointerMove(window, { clientX: 400, clientY: 0 });
    expect(onCommitNotes).not.toHaveBeenCalled();
    fireEvent.pointerUp(window, { clientX: 400, clientY: 0 });

    expect(onCommitNotes).toHaveBeenCalledTimes(1);
    const paintedNotes = onCommitNotes.mock.calls[0]?.[1] as TrackData["notes"];
    expect(paintedNotes[0]!.velocity).toBeLessThan(paintedNotes[1]!.velocity);
    expect(paintedNotes[1]!.velocity).toBeLessThan(paintedNotes[2]!.velocity);
    expect(paintedNotes[2]!.velocity).toBe(127);

    // When only note 0 and note 2 are selected, drag-painting leaves note 1 unchanged
    onCommitNotes.mockClear();
    const noteEls = screen.getAllByTestId("piano-roll-note");
    fireEvent.pointerDown(noteEls[0]!, { button: 0, clientX: 5, clientY: 584 });
    fireEvent.pointerUp(window, { clientX: 5, clientY: 584 });
    fireEvent.pointerDown(noteEls[2]!, { button: 0, shiftKey: true, clientX: 400, clientY: 520 });
    fireEvent.pointerUp(window, { clientX: 400, clientY: 520 });

    fireEvent.pointerDown(canvas, { button: 0, clientX: 0, clientY: 90 });
    fireEvent.pointerMove(window, { clientX: 400, clientY: 10 });
    fireEvent.pointerUp(window, { clientX: 400, clientY: 10 });

    expect(onCommitNotes).toHaveBeenCalledTimes(1);
    const scopedNotes = onCommitNotes.mock.calls[0]?.[1] as TrackData["notes"];
    expect(scopedNotes[1]!.velocity).toBe(80);
    expect(scopedNotes[0]!.velocity).toBeLessThan(scopedNotes[2]!.velocity);
  });

  it("defaults velocity lane collapsed in split view and toggles open via toolbar or header button", () => {
    render(<PianoRoll {...makeProps({ isExpanded: false })} />);
    expect(screen.getByTestId("velocity-lane")).toHaveAttribute("data-open", "false");
    expect(screen.queryByTestId("velocity-lane-canvas")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Vel, velocity lane" }));
    expect(screen.getByTestId("velocity-lane")).toHaveAttribute("data-open", "true");
    expect(screen.getByTestId("velocity-lane-canvas")).toBeInTheDocument();
  });

  it("exposes ARIA vertical slider semantics, roving focus, and keyboard velocity editing on stalks", () => {
    const onCommitNotes = vi.fn();
    // Unsorted order with a chord at beat 0 (E4 and C4) plus a later note at beat 2 (D4)
    const initialTrack = makeTrack({
      notes: [
        { midi: 64, pitch: "E4", start_beat: 0, duration_beats: 0.5, velocity: 90 },
        { midi: 62, pitch: "D4", start_beat: 2, duration_beats: 0.5, velocity: 80 },
        { midi: 60, pitch: "C4", start_beat: 0, duration_beats: 0.5, velocity: 100 },
      ],
    });

    function VelocityHarness({ isBusy = false }: { isBusy?: boolean }) {
      const [track, setTrack] = useState(initialTrack);
      return (
        <PianoRoll
          {...makeProps({
            track,
            isExpanded: true,
            isBusy,
            onCommitNotes: (trackId, notes) => {
              onCommitNotes(trackId, notes);
              setTrack((prev) => ({ ...prev, notes }));
            },
          })}
        />
      );
    }

    const { rerender } = render(<VelocityHarness />);

    const group = screen.getByRole("group", { name: "Note velocities" });
    expect(group).toBeInTheDocument();

    const getStalkByNoteIndex = (noteIndex: number) =>
      screen
        .getAllByRole("slider")
        .find((el) => el.getAttribute("data-note-index") === String(noteIndex))!;

    const c4Stalk = getStalkByNoteIndex(2);
    const e4Stalk = getStalkByNoteIndex(0);
    const d4Stalk = getStalkByNoteIndex(1);

    // Verify ARIA slider attributes and 24px target / focus ring classes
    expect(c4Stalk).toHaveAttribute("aria-orientation", "vertical");
    expect(c4Stalk).toHaveAttribute("aria-valuemin", "1");
    expect(c4Stalk).toHaveAttribute("aria-valuemax", "127");
    expect(c4Stalk).toHaveAttribute("aria-valuenow", "100");
    expect(c4Stalk).toHaveAttribute("aria-valuetext", "100 of 127");
    expect(c4Stalk).toHaveAttribute("aria-disabled", "false");
    expect(c4Stalk).toHaveAttribute("aria-label", "C4, beat 0, velocity 100");
    expect(c4Stalk.className).toContain("mc-hit-target");
    expect(c4Stalk.className).toContain("mc-focus-ring");
    expect(c4Stalk.className).toContain("w-6");

    // Roving tabIndex starts on the first note ordered by start_beat then midi (C4 at beat 0, midi 60)
    expect(c4Stalk).toHaveAttribute("tabindex", "0");
    expect(e4Stalk).toHaveAttribute("tabindex", "-1");
    expect(d4Stalk).toHaveAttribute("tabindex", "-1");

    // Focus C4 stalk -> rises to top zIndex (z-30) and shows header readout + steppers
    fireEvent.focus(c4Stalk);
    expect(getStalkByNoteIndex(2)).toHaveAttribute("data-active", "true");
    expect(getStalkByNoteIndex(2).className).toContain("z-30");
    expect(screen.getByText("C4 · vel 100")).toBeInTheDocument();

    // ArrowRight moves focus across chord to E4 (beat 0, midi 64), then to D4 (beat 2, midi 62)
    fireEvent.keyDown(getStalkByNoteIndex(2), { key: "ArrowRight" });
    expect(document.activeElement).toBe(getStalkByNoteIndex(0));
    expect(getStalkByNoteIndex(0)).toHaveAttribute("tabindex", "0");
    expect(getStalkByNoteIndex(2)).toHaveAttribute("tabindex", "-1");

    fireEvent.keyDown(getStalkByNoteIndex(0), { key: "ArrowRight" });
    expect(document.activeElement).toBe(getStalkByNoteIndex(1));

    // ArrowLeft moves back to E4
    fireEvent.keyDown(getStalkByNoteIndex(1), { key: "ArrowLeft" });
    expect(document.activeElement).toBe(getStalkByNoteIndex(0));

    // Keyboard velocity editing on E4 (initial velocity 90)
    fireEvent.keyDown(getStalkByNoteIndex(0), { key: "ArrowUp" });
    expect(getStalkByNoteIndex(0)).toHaveAttribute("aria-valuenow", "91");

    fireEvent.keyDown(getStalkByNoteIndex(0), { key: "ArrowDown" });
    expect(getStalkByNoteIndex(0)).toHaveAttribute("aria-valuenow", "90");

    fireEvent.keyDown(getStalkByNoteIndex(0), { key: "ArrowUp", shiftKey: true });
    expect(getStalkByNoteIndex(0)).toHaveAttribute("aria-valuenow", "100");

    fireEvent.keyDown(getStalkByNoteIndex(0), { key: "ArrowDown", shiftKey: true });
    expect(getStalkByNoteIndex(0)).toHaveAttribute("aria-valuenow", "90");

    fireEvent.keyDown(getStalkByNoteIndex(0), { key: "PageUp" });
    expect(getStalkByNoteIndex(0)).toHaveAttribute("aria-valuenow", "100");

    fireEvent.keyDown(getStalkByNoteIndex(0), { key: "PageDown" });
    expect(getStalkByNoteIndex(0)).toHaveAttribute("aria-valuenow", "90");

    fireEvent.keyDown(getStalkByNoteIndex(0), { key: "Home" });
    expect(getStalkByNoteIndex(0)).toHaveAttribute("aria-valuenow", "1");
    expect(getStalkByNoteIndex(0)).toHaveAttribute("aria-valuetext", "1 of 127");

    // Clamping at lower bound (1)
    onCommitNotes.mockClear();
    fireEvent.keyDown(getStalkByNoteIndex(0), { key: "ArrowDown" });
    expect(onCommitNotes).not.toHaveBeenCalled();

    fireEvent.keyDown(getStalkByNoteIndex(0), { key: "End" });
    expect(getStalkByNoteIndex(0)).toHaveAttribute("aria-valuenow", "127");

    // Clamping at upper bound (127)
    onCommitNotes.mockClear();
    fireEvent.keyDown(getStalkByNoteIndex(0), { key: "ArrowUp" });
    expect(onCommitNotes).not.toHaveBeenCalled();

    // Busy state ignores keyboard edits and sets aria-disabled="true"
    rerender(<VelocityHarness isBusy={true} />);
    expect(getStalkByNoteIndex(0)).toHaveAttribute("aria-disabled", "true");
    onCommitNotes.mockClear();
    fireEvent.keyDown(getStalkByNoteIndex(0), { key: "ArrowDown" });
    expect(onCommitNotes).not.toHaveBeenCalled();
  });

  it("renders 24px velocity header steppers for focused stalks and selected notes and clamps focus on track/note changes", () => {
    const onCommitNotes = vi.fn();
    const trackA = makeTrack({
      id: "t1",
      notes: [
        { midi: 60, pitch: "C4", start_beat: 0, duration_beats: 0.5, velocity: 2 },
        { midi: 64, pitch: "E4", start_beat: 2, duration_beats: 0.5, velocity: 126 },
      ],
    });
    const trackB = makeTrack({
      id: "t2",
      notes: [{ midi: 67, pitch: "G4", start_beat: 1, duration_beats: 0.5, velocity: 80 }],
    });

    const { rerender } = render(
      <PianoRoll {...makeProps({ track: trackA, isExpanded: true, onCommitNotes })} />,
    );

    // Steppers are hidden until a stalk is focused or a note is selected
    expect(screen.queryByRole("button", { name: "Decrease velocity" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Increase velocity" })).not.toBeInTheDocument();

    // Toggle button has 24px hit-target class
    expect(screen.getByRole("button", { name: "Toggle velocity lane" }).className).toContain(
      "mc-hit-target",
    );

    // Focus first stalk (C4, vel 2) -> header steppers appear
    const stalks = screen.getAllByRole("slider");
    fireEvent.focus(stalks[0]!);

    const decBtn = screen.getByRole("button", { name: "Decrease velocity" });
    const incBtn = screen.getByRole("button", { name: "Increase velocity" });
    expect(decBtn.className).toContain("mc-hit-target");
    expect(incBtn.className).toContain("mc-hit-target");

    fireEvent.click(decBtn);
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, velocity: 1 }),
      expect.objectContaining({ midi: 64, velocity: 126 }),
    ]);

    // Rerender with updated velocity 1 -> Decrease velocity button becomes disabled
    const trackAAtMin = {
      ...trackA,
      notes: [
        { ...trackA.notes[0]!, velocity: 1 },
        { ...trackA.notes[1]!, velocity: 126 },
      ],
    };
    rerender(<PianoRoll {...makeProps({ track: trackAAtMin, isExpanded: true, onCommitNotes })} />);
    expect(screen.getByRole("button", { name: "Decrease velocity" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Increase velocity" })).not.toBeDisabled();

    // Busy disables both steppers
    rerender(
      <PianoRoll
        {...makeProps({ track: trackAAtMin, isExpanded: true, isBusy: true, onCommitNotes })}
      />,
    );
    expect(screen.getByRole("button", { name: "Decrease velocity" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Increase velocity" })).toBeDisabled();

    // Switching tracks resets focused stalk and keeps tabIndex=0 on the new track's first stalk
    rerender(<PianoRoll {...makeProps({ track: trackB, isExpanded: true, onCommitNotes })} />);
    expect(screen.queryByRole("button", { name: "Decrease velocity" })).not.toBeInTheDocument();
    const trackBStalks = screen.getAllByRole("slider");
    expect(trackBStalks).toHaveLength(1);
    expect(trackBStalks[0]).toHaveAttribute("tabindex", "0");
    expect(trackBStalks[0]).toHaveAttribute("aria-label", "G4, beat 1, velocity 80");

    // Selecting a note in the piano roll also exposes the header steppers without focusing a stalk
    onCommitNotes.mockClear();
    const noteEl = screen.getAllByTestId("piano-roll-note")[0]!;
    fireEvent.pointerDown(noteEl, { button: 0, clientX: 50, clientY: 500 });
    fireEvent.pointerUp(window, { clientX: 50, clientY: 500 });

    const selIncBtn = screen.getByRole("button", { name: "Increase velocity" });
    fireEvent.click(selIncBtn);
    expect(onCommitNotes).toHaveBeenCalledWith("t2", [
      expect.objectContaining({ midi: 67, velocity: 81 }),
    ]);
  });

  it("supports cross-track copy/cut/paste at snapped playhead beat with persisted clipboard", () => {
    const playheadStore = createPlayheadStore(8.1);
    const trackA = makeTrack({
      id: "t1",
      name: "Piano",
      notes: [
        { midi: 60, pitch: "C4", start_beat: 0, duration_beats: 1, velocity: 92 },
        { midi: 64, pitch: "E4", start_beat: 1, duration_beats: 1, velocity: 100 },
      ],
    });
    const trackB = makeTrack({
      id: "t2",
      name: "Synth Pad",
      notes: [{ midi: 48, pitch: "C3", start_beat: 0, duration_beats: 2, velocity: 85 }],
    });
    const onCommitNotes = vi.fn();

    function ClipboardHarness() {
      const [activeId, setActiveId] = useState("t1");
      const [clipboard, setClipboard] = useState<NoteClipboard | null>(null);
      const activeTrack = activeId === "t1" ? trackA : trackB;
      return (
        <PianoRoll
          {...makeProps({
            track: activeTrack,
            tracks: [trackA, trackB],
            playheadStore,
            clipboard,
            onCopyClipboard: setClipboard,
            onSelectEditTrack: setActiveId,
            onCommitNotes,
          })}
        />
      );
    }

    render(<ClipboardHarness />);

    // Select all on Track A and copy with Ctrl+C
    fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    fireEvent.keyDown(window, { key: "c", ctrlKey: true });

    // Switch to Track B via track selector and paste at playhead (8.1 -> snaps to 8.0 on 1/16)
    fireEvent.change(screen.getByLabelText("Edit track"), { target: { value: "t2" } });
    fireEvent.keyDown(window, { key: "v", ctrlKey: true });

    expect(onCommitNotes).toHaveBeenCalledWith("t2", [
      expect.objectContaining({ midi: 48, start_beat: 0, duration_beats: 2 }),
      expect.objectContaining({ midi: 60, start_beat: 8, duration_beats: 1, velocity: 92 }),
      expect.objectContaining({ midi: 64, start_beat: 9, duration_beats: 1, velocity: 100 }),
    ]);

    // Switch back to Track A, select all, and Cut (Ctrl+X)
    onCommitNotes.mockClear();
    fireEvent.change(screen.getByLabelText("Edit track"), { target: { value: "t1" } });
    fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    fireEvent.keyDown(window, { key: "x", ctrlKey: true });
    expect(onCommitNotes).toHaveBeenCalledWith("t1", []);
  });

  it("splits selected notes with S/button and joins contiguous same-pitch notes with J/button", () => {
    const onCommitNotes = vi.fn();
    const playheadStore = createPlayheadStore(1.0);
    const track = makeTrack({
      notes: [
        { midi: 60, pitch: "C4", start_beat: 0, duration_beats: 2, velocity: 96 },
        { midi: 64, pitch: "E4", start_beat: 4, duration_beats: 0.5, velocity: 90 },
        { midi: 64, pitch: "E4", start_beat: 4.5, duration_beats: 0.5, velocity: 85 },
      ],
    });
    render(<PianoRoll {...makeProps({ track, playheadStore, onCommitNotes })} />);

    const noteEls = screen.getAllByTestId("piano-roll-note");

    // Select note 0 (C4 at 0..2) and trigger Split with S -> splits at playhead beat 1.0
    fireEvent.pointerDown(noteEls[0]!, { button: 0, clientX: 5, clientY: 584 });
    fireEvent.pointerUp(window, { clientX: 5, clientY: 584 });
    fireEvent.keyDown(window, { key: "s" });

    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, start_beat: 0, duration_beats: 1, velocity: 96 }),
      expect.objectContaining({ midi: 60, start_beat: 1, duration_beats: 1, velocity: 96 }),
      expect.objectContaining({ midi: 64, start_beat: 4, duration_beats: 0.5 }),
      expect.objectContaining({ midi: 64, start_beat: 4.5, duration_beats: 0.5 }),
    ]);

    // Toolbar Split button also splits selected note
    onCommitNotes.mockClear();
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.pointerDown(noteEls[0]!, { button: 0, clientX: 5, clientY: 584 });
    fireEvent.pointerUp(window, { clientX: 5, clientY: 584 });
    fireEvent.click(screen.getByRole("button", { name: "Split selected notes" }));
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, start_beat: 0, duration_beats: 1, velocity: 96 }),
      expect.objectContaining({ midi: 60, start_beat: 1, duration_beats: 1, velocity: 96 }),
      expect.objectContaining({ midi: 64, start_beat: 4, duration_beats: 0.5 }),
      expect.objectContaining({ midi: 64, start_beat: 4.5, duration_beats: 0.5 }),
    ]);

    // Select notes 1 & 2 (contiguous E4s at 4..4.5 and 4.5..5) and trigger Join with J
    onCommitNotes.mockClear();
    fireEvent.pointerDown(noteEls[1]!, { button: 0, clientX: 200, clientY: 520 });
    fireEvent.pointerUp(window, { clientX: 200, clientY: 520 });
    fireEvent.pointerDown(noteEls[2]!, { button: 0, shiftKey: true, clientX: 225, clientY: 520 });
    fireEvent.pointerUp(window, { clientX: 225, clientY: 520 });
    fireEvent.keyDown(window, { key: "j" });

    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, start_beat: 0, duration_beats: 2 }),
      expect.objectContaining({ midi: 64, start_beat: 4, duration_beats: 1, velocity: 90 }),
    ]);

    // Re-select notes 1 & 2 and verify Toolbar Join button works identically
    onCommitNotes.mockClear();
    fireEvent.pointerDown(noteEls[1]!, { button: 0, clientX: 200, clientY: 520 });
    fireEvent.pointerUp(window, { clientX: 200, clientY: 520 });
    fireEvent.pointerDown(noteEls[2]!, { button: 0, shiftKey: true, clientX: 225, clientY: 520 });
    fireEvent.pointerUp(window, { clientX: 225, clientY: 520 });
    fireEvent.click(screen.getByRole("button", { name: "Join selected notes" }));
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, start_beat: 0, duration_beats: 2 }),
      expect.objectContaining({ midi: 64, start_beat: 4, duration_beats: 1, velocity: 90 }),
    ]);
  });

  it("exposes ARIA grid semantics, descriptive note labels, aria-hidden decorative layers, and roving tabIndex", () => {
    const props = makeProps();
    const { rerender } = render(<PianoRoll {...props} />);

    const grid = screen.getByRole("grid", { name: "Warm Rhodes note grid" });
    expect(grid).toHaveAttribute("aria-multiselectable", "true");
    expect(grid).toHaveAttribute("tabindex", "-1");
    const describedBy = grid.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy!)).toHaveTextContent(/Use arrow keys/);

    const row = grid.querySelector('[role="row"]');
    expect(row).not.toBeNull();

    const cells = screen.getAllByRole("gridcell");
    expect(cells).toHaveLength(2);
    expect(cells[0]).toHaveAttribute("tabindex", "0");
    expect(cells[0]).toHaveAttribute("aria-selected", "false");
    expect(cells[0]).toHaveAttribute(
      "aria-label",
      "C4, beat 0.11, duration 0.5 beats, velocity 90",
    );
    expect(cells[1]).toHaveAttribute("tabindex", "-1");
    expect(cells[1]).toHaveAttribute("aria-selected", "false");
    expect(cells[1]).toHaveAttribute(
      "aria-label",
      "E4, beat 1.38, duration 0.5 beats, velocity 95",
    );

    // Resize handles and pitch rows are hidden from assistive technologies
    const handles = screen.getAllByTestId("note-resize-handle");
    for (const handle of handles) {
      expect(handle).toHaveAttribute("aria-hidden", "true");
    }
    const pitchRows = grid.querySelectorAll('[data-in-scale]');
    expect(pitchRows.length).toBeGreaterThan(0);
    for (const pitchRow of pitchRows) {
      expect(pitchRow).toHaveAttribute("aria-hidden", "true");
    }

    // Empty track makes the grid itself focusable
    rerender(<PianoRoll {...makeProps({ track: makeTrack({ notes: [] }) })} />);
    expect(screen.getByRole("grid", { name: "Warm Rhodes note grid" })).toHaveAttribute(
      "tabindex",
      "0",
    );
  });

  it("supports keyboard note navigation, Enter/Shift+Enter selection, bracket focus stepping, and Space pass-through", () => {
    const onPreviewNote = vi.fn();
    render(<PianoRoll {...makeProps({ onPreviewNote })} />);

    const cells = screen.getAllByRole("gridcell");
    act(() => {
      cells[0]!.focus();
    });
    expect(screen.getByTestId("piano-roll-cursor")).toBeInTheDocument();

    // ArrowRight moves focus to note 1 and auditions E4
    fireEvent.keyDown(cells[0]!, { key: "ArrowRight" });
    expect(document.activeElement).toBe(cells[1]);
    expect(cells[0]).toHaveAttribute("tabindex", "-1");
    expect(cells[1]).toHaveAttribute("tabindex", "0");
    expect(onPreviewNote).toHaveBeenCalledWith("electric_piano_1", 64, 95);

    // Home / End navigate to first / last note
    fireEvent.keyDown(cells[1]!, { key: "Home" });
    expect(document.activeElement).toBe(cells[0]);
    fireEvent.keyDown(cells[0]!, { key: "End" });
    expect(document.activeElement).toBe(cells[1]);
    fireEvent.keyDown(cells[1]!, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(cells[0]);

    // Enter selects note 0
    fireEvent.keyDown(cells[0]!, { key: "Enter" });
    expect(cells[0]).toHaveAttribute("aria-selected", "true");
    expect(cells[1]).toHaveAttribute("aria-selected", "false");
    expect(screen.getByTestId("piano-roll-live-region")).toHaveTextContent(/1 note selected/i);

    // ']' steps focus to note 1 without clearing note 0 selection
    fireEvent.keyDown(cells[0]!, { key: "]" });
    expect(document.activeElement).toBe(cells[1]);
    expect(cells[0]).toHaveAttribute("aria-selected", "true");
    expect(cells[1]).toHaveAttribute("aria-selected", "false");

    // Shift+Enter toggles note 1 into multi-selection
    fireEvent.keyDown(cells[1]!, { key: "Enter", shiftKey: true });
    expect(cells[0]).toHaveAttribute("aria-selected", "true");
    expect(cells[1]).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("piano-roll-live-region")).toHaveTextContent(/2 notes selected/i);

    // Shift+Enter again removes note 1 from selection
    fireEvent.keyDown(cells[1]!, { key: "Enter", shiftKey: true });
    expect(cells[0]).toHaveAttribute("aria-selected", "true");
    expect(cells[1]).toHaveAttribute("aria-selected", "false");

    // '[' steps focus back to note 0 without clearing selection
    fireEvent.keyDown(cells[1]!, { key: "[" });
    expect(document.activeElement).toBe(cells[0]);
    expect(cells[0]).toHaveAttribute("aria-selected", "true");

    // Space is never prevented while focused inside the grid
    const spaceEvent = new KeyboardEvent("keydown", {
      key: " ",
      code: "Space",
      bubbles: true,
      cancelable: true,
    });
    cells[0]!.dispatchEvent(spaceEvent);
    expect(spaceEvent.defaultPrevented).toBe(false);
  });

  it("inserts notes via cursor with Enter on empty grid and Insert key, moving focus to the inserted note", () => {
    const onPreviewNote = vi.fn();

    function StatefulPianoRoll() {
      const [track, setTrack] = useState<TrackData>(() => makeTrack({ notes: [] }));
      return (
        <PianoRoll
          {...makeProps({
            track,
            tracks: [track],
            onPreviewNote,
            onCommitNotes: (_trackId, notes) => setTrack((prev) => ({ ...prev, notes })),
          })}
        />
      );
    }

    render(<StatefulPianoRoll />);

    const grid = screen.getByRole("grid", { name: "Warm Rhodes note grid" });
    act(() => {
      grid.focus();
    });

    // Move cursor right by 1/16 (0.25) and up by 1 semitone (60 -> 61 C#4)
    fireEvent.keyDown(grid, { key: "ArrowRight" });
    fireEvent.keyDown(grid, { key: "ArrowUp" });
    expect(onPreviewNote).toHaveBeenCalledWith("electric_piano_1", 61);

    const cursor = screen.getByTestId("piano-roll-cursor");
    expect(cursor).toHaveAttribute("data-midi", "61");
    expect(cursor).toHaveAttribute("data-beat", "0.25");

    // Enter on empty grid inserts C#4 at beat 0.25 and focuses the inserted note
    fireEvent.keyDown(grid, { key: "Enter" });
    const cellsAfterFirst = screen.getAllByRole("gridcell");
    expect(cellsAfterFirst).toHaveLength(1);
    expect(cellsAfterFirst[0]).toHaveAttribute("data-midi", "61");
    expect(cellsAfterFirst[0]).toHaveAttribute("data-start-beat", "0.25");
    expect(document.activeElement).toBe(cellsAfterFirst[0]);
    expect(screen.getByTestId("piano-roll-live-region")).toHaveTextContent(
      "Inserted C#4 at beat 0.25",
    );

    // Clear selection, move cursor up to D4 (62), and press Insert to add a second note
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.keyDown(cellsAfterFirst[0]!, { key: "ArrowUp" });
    fireEvent.keyDown(cellsAfterFirst[0]!, { key: "Insert" });

    const cellsAfterSecond = screen.getAllByRole("gridcell");
    expect(cellsAfterSecond).toHaveLength(2);
    expect(cellsAfterSecond[1]).toHaveAttribute("data-midi", "62");
    expect(document.activeElement).toBe(cellsAfterSecond[1]);
  });

  it("resizes selected note duration via Shift+ArrowLeft and Shift+ArrowRight (with Alt fine step)", () => {
    const onCommitNotes = vi.fn();
    const track = makeTrack({
      notes: [{ midi: 60, pitch: "C4", start_beat: 0, duration_beats: 0.5, velocity: 90 }],
    });
    render(<PianoRoll {...makeProps({ track, onCommitNotes })} />);

    const cell = screen.getByRole("gridcell");
    act(() => {
      cell.focus();
    });
    fireEvent.keyDown(cell, { key: "Enter" });

    // Shift+ArrowRight extends duration by 1/16 (0.25) -> 0.75
    fireEvent.keyDown(cell, { key: "ArrowRight", shiftKey: true });
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, start_beat: 0, duration_beats: 0.75 }),
    ]);
    expect(screen.getByTestId("piano-roll-live-region")).toHaveTextContent(
      "C4 duration 0.75 beats",
    );

    // Shift+ArrowLeft shortens duration by 1/16 (0.25) -> 0.25
    onCommitNotes.mockClear();
    fireEvent.keyDown(cell, { key: "ArrowLeft", shiftKey: true });
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, start_beat: 0, duration_beats: 0.25 }),
    ]);

    // Shift+Alt+ArrowRight extends duration by fine step (0.0625) -> 0.5625
    onCommitNotes.mockClear();
    fireEvent.keyDown(cell, { key: "ArrowRight", shiftKey: true, altKey: true });
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, start_beat: 0, duration_beats: 0.5625 }),
    ]);
  });

  it("retains DOM focus across re-sorting edits, falls back to grid when deleting last note, and resets focus on track change", () => {
    function StatefulPianoRoll({ initialTrack }: { initialTrack: TrackData }) {
      const [track, setTrack] = useState<TrackData>(initialTrack);
      return (
        <PianoRoll
          {...makeProps({
            track,
            tracks: [track],
            onCommitNotes: (_trackId, notes) => setTrack((prev) => ({ ...prev, notes })),
          })}
        />
      );
    }

    const initialTrack = makeTrack({
      notes: [
        { midi: 60, pitch: "C4", start_beat: 0.5, duration_beats: 0.5, velocity: 90 },
        { midi: 64, pitch: "E4", start_beat: 0.75, duration_beats: 0.5, velocity: 95 },
      ],
    });
    render(<StatefulPianoRoll initialTrack={initialTrack} />);

    // Focus note 1 (E4 at 0.75), select it, and nudge left twice -> 0.25 (re-sorts to index 0)
    const initialCells = screen.getAllByRole("gridcell");
    act(() => {
      initialCells[1]!.focus();
    });
    fireEvent.keyDown(initialCells[1]!, { key: "Enter" });
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    fireEvent.keyDown(window, { key: "ArrowLeft" });

    const reorderedCells = screen.getAllByRole("gridcell");
    expect(reorderedCells[0]).toHaveAttribute("data-midi", "64");
    expect(document.activeElement).toBe(reorderedCells[0]);

    // Select all and delete -> focus moves to grid container instead of dropping to document.body
    fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    fireEvent.keyDown(window, { key: "Delete" });

    const grid = screen.getByRole("grid", { name: "Warm Rhodes note grid" });
    expect(screen.queryAllByRole("gridcell")).toHaveLength(0);
    expect(grid).toHaveAttribute("tabindex", "0");
    expect(document.activeElement).toBe(grid);

    // Track change resets roving tabIndex to note 0
    const trackA = makeTrack({ id: "tA" });
    const trackB = makeTrack({ id: "tB", name: "Deep Bass" });
    const { rerender } = render(<PianoRoll {...makeProps({ track: trackA })} />);
    const cellsA = screen.getAllByRole("gridcell");
    act(() => {
      cellsA[1]!.focus();
    });
    expect(cellsA[1]).toHaveAttribute("tabindex", "0");

    rerender(<PianoRoll {...makeProps({ track: trackB })} />);
    const cellsB = screen.getAllByRole("gridcell");
    expect(cellsB[0]).toHaveAttribute("tabindex", "0");
    expect(cellsB[1]).toHaveAttribute("tabindex", "-1");
  });

  it("respects shared shortcut preferences for Quantize and ignores bare Q on focused interactive controls", () => {
    const onCommitNotes = vi.fn();
    render(<PianoRoll {...makeProps({ onCommitNotes })} />);

    // Focusing an interactive button blocks bare q
    const snapBtn = screen.getByRole("button", { name: "Snap to grid" });
    snapBtn.focus();
    fireEvent.keyDown(snapBtn, { key: "q" });
    expect(onCommitNotes).not.toHaveBeenCalled();

    // Turning off single-character shortcuts disables bare q
    act(() => {
      setSingleKeyShortcutsEnabled(false);
    });
    fireEvent.keyDown(window, { key: "q" });
    expect(onCommitNotes).not.toHaveBeenCalled();

    // Remapping quantize to Alt + Q activates quantize even when single-character shortcuts are off
    act(() => {
      setCharacterShortcutOverride("quantize", {
        key: "q",
        ctrl: false,
        alt: true,
        meta: false,
        shift: false,
      });
    });
    fireEvent.keyDown(window, { key: "q", altKey: true });
    expect(onCommitNotes).toHaveBeenCalledTimes(1);
  });

  it("supports keyboard note selection, contextual single-click nudge/transpose/duration buttons, and duration keyboard shortcuts", () => {
    const onCommitNotes = vi.fn();
    const onPreviewNote = vi.fn();
    const track = makeTrack({
      notes: [
        { midi: 60, pitch: "C4", start_beat: 1, duration_beats: 0.5, velocity: 90 },
        { midi: 64, pitch: "E4", start_beat: 2, duration_beats: 0.5, velocity: 95 },
      ],
    });
    render(<PianoRoll {...makeProps({ track, onCommitNotes, onPreviewNote })} />);

    // Contextual note actions are hidden before selection
    expect(screen.queryByRole("group", { name: "Selected note actions" })).not.toBeInTheDocument();

    // Notes are keyboard-focusable ARIA gridcells and selectable with Enter / Shift+Enter
    const notes = screen.getAllByTestId("piano-roll-note");
    expect(notes[0]).toHaveAttribute("tabindex", "0");
    expect(notes[0]).toHaveAttribute("role", "gridcell");
    expect(notes[0]).toHaveAttribute("aria-selected", "false");

    notes[0]!.focus();
    fireEvent.keyDown(notes[0]!, { key: "Enter" });
    expect(notes[0]).toHaveAttribute("data-selected", "true");
    expect(notes[0]).toHaveAttribute("aria-selected", "true");
    expect(onPreviewNote).toHaveBeenCalledWith("electric_piano_1", 60, 90);

    // Contextual single-click action group appears with 24x24px hit targets
    const noteActionsGroup = screen.getByRole("group", { name: "Selected note actions" });
    expect(noteActionsGroup).toBeInTheDocument();
    expect(noteActionsGroup).toHaveClass("min-h-[26px]");
    for (const label of [
      "Nudge selected notes left",
      "Nudge selected notes right",
      "Transpose selected notes up",
      "Transpose selected notes down",
      "Shorten selected notes",
      "Lengthen selected notes",
    ]) {
      expect(screen.getByRole("button", { name: label })).toHaveClass("mc-hit-target", "h-6", "w-6");
    }

    // Single-click Nudge Right (+0.25 on 1/16 grid)
    fireEvent.click(screen.getByRole("button", { name: "Nudge selected notes right" }));
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, start_beat: 1.25 }),
      expect.objectContaining({ midi: 64, start_beat: 2 }),
    ]);

    // Single-click Nudge Left (-0.25)
    onCommitNotes.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Nudge selected notes left" }));
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, start_beat: 0.75 }),
      expect.objectContaining({ midi: 64, start_beat: 2 }),
    ]);

    // Single-click Transpose Up (+1 semitone -> C#4=61)
    onCommitNotes.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Transpose selected notes up" }));
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 61, pitch: "C#4", start_beat: 1 }),
      expect.objectContaining({ midi: 64, start_beat: 2 }),
    ]);

    // Single-click Transpose Down (-1 semitone -> B3=59)
    onCommitNotes.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Transpose selected notes down" }));
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 59, pitch: "B3", start_beat: 1 }),
      expect.objectContaining({ midi: 64, start_beat: 2 }),
    ]);

    // Single-click Lengthen (+0.25 -> 0.75) and Shorten (-0.25 -> 0.25)
    onCommitNotes.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Lengthen selected notes" }));
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, duration_beats: 0.75 }),
      expect.objectContaining({ midi: 64, duration_beats: 0.5 }),
    ]);

    onCommitNotes.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Shorten selected notes" }));
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, duration_beats: 0.25 }),
      expect.objectContaining({ midi: 64, duration_beats: 0.5 }),
    ]);

    // Keyboard shortcuts ] / [ outside grid and Shift+ArrowRight / Shift+ArrowLeft resize duration
    (document.activeElement as HTMLElement | null)?.blur?.();
    onCommitNotes.mockClear();
    fireEvent.keyDown(window, { key: "]" });
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, duration_beats: 0.75 }),
      expect.objectContaining({ midi: 64, duration_beats: 0.5 }),
    ]);

    onCommitNotes.mockClear();
    fireEvent.keyDown(window, { key: "[" });
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, duration_beats: 0.25 }),
      expect.objectContaining({ midi: 64, duration_beats: 0.5 }),
    ]);

    onCommitNotes.mockClear();
    fireEvent.keyDown(window, { key: "ArrowRight", shiftKey: true });
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, duration_beats: 0.75 }),
      expect.objectContaining({ midi: 64, duration_beats: 0.5 }),
    ]);

    onCommitNotes.mockClear();
    fireEvent.keyDown(window, { key: "ArrowLeft", shiftKey: true, altKey: true });
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, duration_beats: 0.4375 }),
      expect.objectContaining({ midi: 64, duration_beats: 0.5 }),
    ]);

    // Shift+Enter toggles second note into selection after stepping focus to it
    expect(notes[0]).toHaveAttribute("data-selected", "true");
    act(() => {
      notes[0]!.focus();
    });
    fireEvent.keyDown(notes[0]!, { key: "]" });
    expect(document.activeElement).toBe(notes[1]);
    fireEvent.keyDown(notes[1]!, { key: "Enter", shiftKey: true });
    expect(notes[0]).toHaveAttribute("data-selected", "true");
    expect(notes[1]).toHaveAttribute("data-selected", "true");
  });

  it("caches layout reads, coalesces pointermove bursts per frame, flushes on pointerup/pointercancel, and skips no-op moves", () => {
    const rafCallbacks = new Map<number, FrameRequestCallback>();
    let nextRafId = 1;
    const rafSpy = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      const id = nextRafId++;
      rafCallbacks.set(id, cb);
      return id;
    });
    const cancelRafSpy = vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
      rafCallbacks.delete(id);
    });

    try {
      const onCommitNotes = vi.fn();
      const notes = Array.from({ length: 12 }, (_, idx) => ({
        midi: 60 + (idx % 6),
        pitch: ["C4", "C#4", "D4", "D#4", "E4", "F4"][idx % 6]!,
        start_beat: idx,
        duration_beats: 0.5,
        velocity: 80,
      }));
      const track = makeTrack({ notes });

      let commitCount = 0;
      const handleRender = () => {
        commitCount += 1;
      };

      const { unmount } = render(
        <Profiler id="piano-roll-drag-perf" onRender={handleRender}>
          <PianoRoll {...makeProps({ track, onCommitNotes, isExpanded: true })} />
        </Profiler>,
      );

      const grid = screen.getByTestId("piano-roll-grid");
      const gridRectSpy = vi.spyOn(grid, "getBoundingClientRect").mockReturnValue({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        width: 800,
        height: 1168,
        right: 800,
        bottom: 1168,
        toJSON: () => ({}),
      });
      const canvas = screen.getByTestId("velocity-lane-canvas");
      const canvasRectSpy = vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        width: 800,
        height: 100,
        right: 800,
        bottom: 100,
        toJSON: () => ({}),
      });

      // 1. Note drag: 60 pointermoves in 1 frame -> 1 getBoundingClientRect, <=1 commit, final position flushed on pointerup
      const noteEl = screen.getAllByTestId("piano-roll-note")[0]!;
      gridRectSpy.mockClear();
      onCommitNotes.mockClear();
      fireEvent.pointerDown(noteEl, { button: 0, clientX: 5, clientY: 584 });
      commitCount = 0;
      for (let i = 1; i <= 60; i += 1) {
        fireEvent.pointerMove(window, { clientX: 5 + i * 2, clientY: 584 });
      }
      expect(gridRectSpy).toHaveBeenCalledTimes(1);
      expect(commitCount).toBeLessThanOrEqual(1);
      expect(rafCallbacks.size).toBe(1);

      // Releasing before rAF fires cancels rAF and synchronously flushes the final move (x=125 -> +2.4 beats -> snaps to 2.5)
      fireEvent.pointerUp(window, { clientX: 125, clientY: 584 });
      expect(cancelRafSpy).toHaveBeenCalled();
      expect(rafCallbacks.size).toBe(0);
      expect(onCommitNotes).toHaveBeenCalledTimes(1);
      expect(onCommitNotes.mock.calls[0]?.[1]).toEqual(
        expect.arrayContaining([expect.objectContaining({ midi: 60, start_beat: 2.5 })]),
      );

      // 1b. No-op snapped note moves within same grid cell trigger 0 commits
      gridRectSpy.mockClear();
      onCommitNotes.mockClear();
      fireEvent.pointerDown(noteEl, { button: 0, clientX: 5, clientY: 584 });
      commitCount = 0;
      for (let i = 1; i <= 60; i += 1) {
        fireEvent.pointerMove(window, { clientX: 5 + (i % 4), clientY: 584 });
      }
      expect(gridRectSpy).toHaveBeenCalledTimes(1);
      expect(commitCount).toBe(0);
      fireEvent.pointerCancel(window);
      expect(onCommitNotes).not.toHaveBeenCalled();

      // 2. Resize drag: 60 pointermoves in 1 frame -> 1 getBoundingClientRect, <=1 commit, final resize flushed on pointerup
      const resizeHandle = screen.getAllByTestId("note-resize-handle")[0]!;
      gridRectSpy.mockClear();
      onCommitNotes.mockClear();
      fireEvent.pointerDown(resizeHandle, { button: 0, clientX: 25, clientY: 584 });
      commitCount = 0;
      for (let i = 1; i <= 60; i += 1) {
        fireEvent.pointerMove(window, { clientX: 25 + i, clientY: 584 });
      }
      expect(gridRectSpy).toHaveBeenCalledTimes(1);
      expect(commitCount).toBeLessThanOrEqual(1);
      fireEvent.pointerUp(window, { clientX: 85, clientY: 584 });
      expect(onCommitNotes).toHaveBeenCalledTimes(1);
      expect(onCommitNotes.mock.calls[0]?.[1]).toEqual(
        expect.arrayContaining([expect.objectContaining({ midi: 60, start_beat: 0, duration_beats: 1.75 })]),
      );

      // 3. Marquee drag: 60 pointermoves in 1 frame -> 1 getBoundingClientRect, <=1 commit; resize invalidates cached rect
      gridRectSpy.mockClear();
      fireEvent.pointerDown(grid, { button: 0, clientX: 0, clientY: 570 });
      commitCount = 0;
      for (let i = 1; i <= 60; i += 1) {
        fireEvent.pointerMove(window, { clientX: i * 2, clientY: 605 });
      }
      expect(gridRectSpy).toHaveBeenCalledTimes(1);
      expect(commitCount).toBeLessThanOrEqual(1);

      // Window resize marks cached rect dirty so the next rAF flush re-measures once
      fireEvent(window, new Event("resize"));
      const [pendingId, pendingFrame] = Array.from(rafCallbacks.entries())[0] ?? [];
      expect(pendingFrame).toBeDefined();
      if (pendingId !== undefined) {
        rafCallbacks.delete(pendingId);
      }
      act(() => {
        pendingFrame?.(16);
      });
      expect(gridRectSpy).toHaveBeenCalledTimes(2);
      fireEvent.pointerUp(window);

      // 4. Velocity stalk drag: 60 pointermoves in 1 frame -> 1 getBoundingClientRect, <=1 commit, final velocity flushed
      const stalks = screen.getAllByTestId("velocity-stalk");
      canvasRectSpy.mockClear();
      onCommitNotes.mockClear();
      fireEvent.pointerDown(stalks[0]!, { button: 0, clientX: 0, clientY: 37 });
      commitCount = 0;
      for (let i = 1; i <= 60; i += 1) {
        fireEvent.pointerMove(window, { clientX: 0, clientY: Math.max(0, 37 - i) });
      }
      expect(canvasRectSpy).toHaveBeenCalledTimes(1);
      expect(commitCount).toBeLessThanOrEqual(1);
      fireEvent.pointerUp(window, { clientX: 0, clientY: 0 });
      expect(onCommitNotes).toHaveBeenCalledTimes(1);
      expect((onCommitNotes.mock.calls[0]?.[1] as TrackData["notes"])[0]?.velocity).toBe(127);

      // 5. Velocity lane drag: 60 pointermoves in 1 frame -> 1 getBoundingClientRect, <=1 commit, final ramp flushed
      canvasRectSpy.mockClear();
      onCommitNotes.mockClear();
      fireEvent.pointerDown(canvas, { button: 0, clientX: 0, clientY: 80 });
      commitCount = 0;
      for (let i = 1; i <= 60; i += 1) {
        fireEvent.pointerMove(window, { clientX: i * 5, clientY: Math.max(0, 80 - i) });
      }
      expect(canvasRectSpy).toHaveBeenCalledTimes(1);
      expect(commitCount).toBeLessThanOrEqual(1);
      fireEvent.pointerUp(window, { clientX: 300, clientY: 20 });
      expect(onCommitNotes).toHaveBeenCalledTimes(1);

      // 6. Unmount mid-drag cancels pending rAF and removes listeners cleanly
      onCommitNotes.mockClear();
      fireEvent.pointerDown(noteEl, { button: 0, clientX: 5, clientY: 584 });
      fireEvent.pointerMove(window, { clientX: 105, clientY: 584 });
      fireEvent.pointerMove(window, { clientX: 155, clientY: 584 });
      expect(rafCallbacks.size).toBe(1);
      unmount();
      expect(rafCallbacks.size).toBe(0);
      fireEvent.pointerUp(window, { clientX: 155, clientY: 584 });
      expect(onCommitNotes).not.toHaveBeenCalled();
    } finally {
      rafSpy.mockRestore();
      cancelRafSpy.mockRestore();
    }
  });

  it("triggers zero React commits when hovering across 60 velocity stalks while updating the readout", () => {
    const notes = Array.from({ length: 60 }, (_, idx) => ({
      midi: 60 + (idx % 12),
      pitch: ["C4", "C#4", "D4", "D#4", "E4", "F4", "F#4", "G4", "G#4", "A4", "A#4", "B4"][
        idx % 12
      ]!,
      start_beat: idx * 0.25,
      duration_beats: 0.25,
      velocity: 50 + (idx % 70),
    }));
    const track = makeTrack({ notes });

    let commitCount = 0;
    const handleRender = () => {
      commitCount += 1;
    };

    render(
      <Profiler id="piano-roll-hover-perf" onRender={handleRender}>
        <PianoRoll {...makeProps({ track, isExpanded: true })} />
      </Profiler>,
    );

    const stalks = screen.getAllByTestId("velocity-stalk");
    const readout = screen.getByTestId("velocity-readout");
    expect(stalks).toHaveLength(60);
    expect(readout).toHaveTextContent("Drag across stalks to shape curve");

    commitCount = 0;
    for (let i = 0; i < stalks.length; i += 1) {
      fireEvent.pointerEnter(stalks[i]!);
      expect(readout).toHaveTextContent(`${notes[i]!.pitch} · vel ${notes[i]!.velocity}`);
      expect(readout.className).toContain("text-[#e8c47a]");
      fireEvent.pointerLeave(stalks[i]!);
    }

    expect(commitCount).toBe(0);
    expect(readout).toHaveTextContent("Drag across stalks to shape curve");
    expect(readout.className).toBe("");
  });

  it("enforces shortcut preferences and guards on bracket duration shortcuts while keeping grid note stepping active", () => {
    const onCommitNotes = vi.fn();
    const onToggleMusicalTyping = vi.fn();
    const track = makeTrack({
      notes: [
        { midi: 60, pitch: "C4", start_beat: 1, duration_beats: 0.5, velocity: 90 },
        { midi: 64, pitch: "E4", start_beat: 2, duration_beats: 0.5, velocity: 95 },
      ],
    });
    const { rerender } = render(
      <PianoRoll
        {...makeProps({
          track,
          onCommitNotes,
          onToggleMusicalTyping,
          musicalTypingEnabled: false,
        })}
      />,
    );

    // Select first note
    const notes = screen.getAllByTestId("piano-roll-note");
    act(() => {
      notes[0]!.focus();
    });
    fireEvent.keyDown(notes[0]!, { key: "Enter" });

    // Default tooltips show active bindings
    expect(screen.getByRole("button", { name: "Keys, toggle musical typing" })).toHaveAttribute(
      "title",
      "Toggle QWERTY musical typing (Shift + K) — Z/X shifts octave",
    );
    expect(screen.getByRole("button", { name: "Shorten selected notes" })).toHaveAttribute(
      "title",
      "Shorten duration ([)",
    );
    expect(screen.getByRole("button", { name: "Lengthen selected notes" })).toHaveAttribute(
      "title",
      "Lengthen duration (])",
    );

    // Focusing an interactive control blocks unremapped [ and ]
    const snapBtn = screen.getByRole("button", { name: "Snap to grid" });
    snapBtn.focus();
    fireEvent.keyDown(snapBtn, { key: "]" });
    fireEvent.keyDown(snapBtn, { key: "[" });
    expect(onCommitNotes).not.toHaveBeenCalled();

    // Musical typing mode blocks unremapped [ and ] outside the grid
    snapBtn.blur();
    rerender(
      <PianoRoll
        {...makeProps({
          track,
          onCommitNotes,
          onToggleMusicalTyping,
          musicalTypingEnabled: true,
        })}
      />,
    );
    fireEvent.keyDown(window, { key: "]" });
    fireEvent.keyDown(window, { key: "[" });
    expect(onCommitNotes).not.toHaveBeenCalled();

    // Turning off single-character shortcuts disables bare [ and ] outside grid and updates tooltips
    rerender(
      <PianoRoll
        {...makeProps({
          track,
          onCommitNotes,
          onToggleMusicalTyping,
          musicalTypingEnabled: false,
        })}
      />,
    );
    act(() => {
      setSingleKeyShortcutsEnabled(false);
    });
    fireEvent.keyDown(window, { key: "]" });
    fireEvent.keyDown(window, { key: "[" });
    expect(onCommitNotes).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Keys, toggle musical typing" })).toHaveAttribute(
      "title",
      "Toggle QWERTY musical typing — Z/X shifts octave",
    );
    expect(screen.getByRole("button", { name: "Shorten selected notes" })).toHaveAttribute(
      "title",
      "Shorten duration",
    );
    expect(screen.getByRole("button", { name: "Lengthen selected notes" })).toHaveAttribute(
      "title",
      "Lengthen duration",
    );

    // Focus-scoped [ and ] note stepping inside the grid still works when single-character shortcuts are off
    act(() => {
      notes[0]!.focus();
    });
    fireEvent.keyDown(notes[0]!, { key: "]" });
    expect(document.activeElement).toBe(notes[1]);
    fireEvent.keyDown(notes[1]!, { key: "[" });
    expect(document.activeElement).toBe(notes[0]);
    expect(onCommitNotes).not.toHaveBeenCalled();

    // Remapping shorten/lengthen to Alt+[ and Alt+] works even with single-character shortcuts off (including macOS Option key output)
    act(() => {
      setCharacterShortcutOverride("shortenDuration", {
        key: "[",
        ctrl: false,
        alt: true,
        meta: false,
        shift: false,
      });
      setCharacterShortcutOverride("lengthenDuration", {
        key: "]",
        ctrl: false,
        alt: true,
        meta: false,
        shift: false,
      });
    });
    expect(screen.getByRole("button", { name: "Shorten selected notes" })).toHaveAttribute(
      "title",
      "Shorten duration (Alt + [)",
    );
    expect(screen.getByRole("button", { name: "Lengthen selected notes" })).toHaveAttribute(
      "title",
      "Lengthen duration (Alt + ])",
    );

    notes[0]!.blur();
    fireEvent.keyDown(window, { key: "‘", code: "BracketRight", altKey: true });
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, duration_beats: 0.75 }),
      expect.objectContaining({ midi: 64, duration_beats: 0.5 }),
    ]);

    onCommitNotes.mockClear();
    fireEvent.keyDown(window, { key: "“", code: "BracketLeft", altKey: true });
    expect(onCommitNotes).toHaveBeenCalledWith("t1", [
      expect.objectContaining({ midi: 60, duration_beats: 0.25 }),
      expect.objectContaining({ midi: 64, duration_beats: 0.5 }),
    ]);
  });

  it("humanizes selected or all notes via the Humanize button and commits undoable changes", () => {
    const onCommitNotes = vi.fn();
    const randomSpy = vi.spyOn(Math, "random").mockReturnValue(1);
    try {
      const notes = [
        { midi: 60, pitch: "C4", start_beat: 1.0, duration_beats: 0.5, velocity: 90 },
        { midi: 64, pitch: "E4", start_beat: 2.0, duration_beats: 0.5, velocity: 85 },
      ];
      render(
        <PianoRoll
          {...makeProps({
            track: makeTrack({ id: "t1", notes, bars: 4 }),
            onCommitNotes,
          })}
        />,
      );

      // Click Humanize with no selection -> humanizes all notes
      fireEvent.click(screen.getByRole("button", { name: "Humanize" }));
      expect(onCommitNotes).toHaveBeenCalledWith("t1", [
        expect.objectContaining({ midi: 60, start_beat: 1.03, velocity: 98 }),
        expect.objectContaining({ midi: 64, start_beat: 2.03, velocity: 93 }),
      ]);

      // Select only note 0 and click Humanize (1) -> only note 0 changes
      onCommitNotes.mockClear();
      const noteEls = screen.getAllByTestId("piano-roll-note");
      fireEvent.pointerDown(noteEls[0]!, { button: 0, clientX: 50, clientY: 50 });
      fireEvent.pointerUp(window);
      fireEvent.click(screen.getByRole("button", { name: "Humanize (1)" }));
      expect(onCommitNotes).toHaveBeenCalledWith("t1", [
        expect.objectContaining({ midi: 60, start_beat: 1.03, velocity: 98 }),
        expect.objectContaining({ midi: 64, start_beat: 2.0, velocity: 85 }),
      ]);
    } finally {
      randomSpy.mockRestore();
    }
  });

  it("enforces Scale Lock on double-click, vertical drag, and transpose while allowing Alt bypass", () => {
    const onCommitNotes = vi.fn();
    const notes = [
      { midi: 60, pitch: "C4", start_beat: 0.0, duration_beats: 0.5, velocity: 90 },
    ];
    render(
      <PianoRoll
        {...makeProps({
          track: makeTrack({ id: "t1", notes, bars: 4 }),
          keyRoot: "C",
          keyMode: "major",
          onCommitNotes,
        })}
      />,
    );

    const lockBtn = screen.getByRole("button", { name: "Scale lock" });
    expect(lockBtn).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(lockBtn);
    expect(lockBtn).toHaveAttribute("aria-pressed", "true");
    // Toggling Lock never mutates existing notes
    expect(onCommitNotes).not.toHaveBeenCalled();

    const grid = screen.getByTestId("piano-roll-grid");
    const rowCount = 96 - 24 + 1; // 73 rows (C7..C1)
    const rowHeight = 16;
    vi.spyOn(grid, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 640,
      height: rowCount * rowHeight,
      right: 640,
      bottom: rowCount * rowHeight,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    // Double-click on C#4 (midi 61 -> row index 96 - 61 = 35) with Lock ON -> snaps to D4 (62)
    const cSharp4Y = (96 - 61) * rowHeight + 4;
    fireEvent.doubleClick(grid, { clientX: 160, clientY: cSharp4Y });
    expect(onCommitNotes).toHaveBeenLastCalledWith(
      "t1",
      expect.arrayContaining([expect.objectContaining({ midi: 62, pitch: "D4" })]),
    );

    // Double-click on C#4 with Alt held -> bypasses Lock and inserts C#4 (61)
    onCommitNotes.mockClear();
    fireEvent.doubleClick(grid, { clientX: 240, clientY: cSharp4Y, altKey: true });
    expect(onCommitNotes).toHaveBeenLastCalledWith(
      "t1",
      expect.arrayContaining([expect.objectContaining({ midi: 61, pitch: "C#4" })]),
    );

    // Select C4 (60) and press ArrowUp -> transposes diatonically to D4 (62)
    onCommitNotes.mockClear();
    const noteEl = screen.getByTestId("piano-roll-note");
    fireEvent.pointerDown(noteEl, { button: 0, clientX: 10, clientY: (96 - 60) * rowHeight + 4 });
    fireEvent.pointerUp(window);
    fireEvent.keyDown(window, { key: "ArrowUp" });
    expect(onCommitNotes).toHaveBeenLastCalledWith("t1", [
      expect.objectContaining({ midi: 62, pitch: "D4" }),
    ]);
  });

  it("folds grid rows to scale while keeping existing out-of-scale notes visible and aligned", () => {
    const onCommitNotes = vi.fn();
    const notes = [
      { midi: 60, pitch: "C4", start_beat: 0.0, duration_beats: 0.5, velocity: 90 },
      { midi: 61, pitch: "C#4", start_beat: 1.0, duration_beats: 0.5, velocity: 88 }, // out-of-scale in C major
    ];
    render(
      <PianoRoll
        {...makeProps({
          track: makeTrack({ id: "t1", notes, bars: 4 }),
          keyRoot: "C",
          keyMode: "major",
          onCommitNotes,
        })}
      />,
    );

    const grid = screen.getByTestId("piano-roll-grid");
    const fullRowCount = grid.querySelectorAll("[data-in-scale]").length;
    expect(fullRowCount).toBe(73);

    const foldBtn = screen.getByRole("button", { name: "Fold to scale" });
    expect(foldBtn).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(foldBtn);
    expect(foldBtn).toHaveAttribute("aria-pressed", "true");
    // Toggling Fold never mutates notes
    expect(onCommitNotes).not.toHaveBeenCalled();

    // Folded rows: 6 octaves * 7 scale tones + top C7 = 43 in-scale rows + 1 occupied C#4 = 44 rows
    const foldedRows = Array.from(grid.querySelectorAll("[data-in-scale]"));
    expect(foldedRows.length).toBe(44);

    // Out-of-scale C#4 row stays visible with out-of-scale marker
    const cSharpRow = grid.querySelector('[data-in-scale][data-midi="61"]');
    expect(cSharpRow).toHaveAttribute("data-out-of-scale", "true");
    expect(screen.getByRole("button", { name: "Audition C#4 (out of scale)" })).toBeInTheDocument();

    // Unoccupied out-of-scale pitch D#4 (63) is hidden
    expect(grid.querySelector('[data-in-scale][data-midi="63"]')).toBeNull();

    // Both notes remain rendered and aligned with their folded row index
    const renderedNotes = screen.getAllByTestId("piano-roll-note");
    expect(renderedNotes).toHaveLength(2);
    const foldedMidis = foldedRows.map((el) => Number(el.getAttribute("data-midi")));
    const cSharpRowIdx = foldedMidis.indexOf(61);
    const c4RowIdx = foldedMidis.indexOf(60);
    const rowHeight = 24;
    expect(renderedNotes[0]).toHaveStyle({ top: `${c4RowIdx * rowHeight + 1}px` });
    expect(renderedNotes[1]).toHaveStyle({ top: `${cSharpRowIdx * rowHeight + 1}px` });

    // Double-clicking on the folded row for D4 (62) inserts D4 at the exact aligned pitch
    vi.spyOn(grid, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 640,
      height: foldedRows.length * rowHeight,
      right: 640,
      bottom: foldedRows.length * rowHeight,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    const d4RowIdx = foldedMidis.indexOf(62);
    fireEvent.doubleClick(grid, { clientX: 320, clientY: d4RowIdx * rowHeight + 4 });
    expect(onCommitNotes).toHaveBeenLastCalledWith(
      "t1",
      expect.arrayContaining([expect.objectContaining({ midi: 62, pitch: "D4" })]),
    );
  });

  it("applies scroll-padding offsets for sticky headers and scrolls focused notes into view on keyboard navigation", () => {
    const props = makeProps();
    render(<PianoRoll {...props} />);

    const grid = screen.getByTestId("piano-roll-grid");
    const viewport = grid.closest(".overflow-auto");
    expect(viewport).not.toBeNull();
    expect(viewport).toHaveClass("scroll-pt-7", "scroll-pl-[52px]");

    const notes = screen.getAllByTestId("piano-roll-note");
    const scrollIntoView0 = vi.fn();
    const scrollIntoView1 = vi.fn();
    notes[0]!.scrollIntoView = scrollIntoView0;
    notes[1]!.scrollIntoView = scrollIntoView1;

    act(() => {
      notes[0]!.focus();
    });
    fireEvent.keyDown(notes[0]!, { key: "]" });
    expect(document.activeElement).toBe(notes[1]);
    expect(scrollIntoView1).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });

    fireEvent.keyDown(notes[1]!, { key: "[" });
    expect(document.activeElement).toBe(notes[0]);
    expect(scrollIntoView0).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
  });

  it("supports horizontal zoom buttons, Fit-to-loop reset, synced note-grid and velocity-lane widths, and polite announcements", () => {
    const props = makeProps({ isExpanded: true });
    render(<PianoRoll {...props} />);

    const zoomGroup = screen.getByRole("group", { name: "Piano roll zoom" });
    expect(zoomGroup).toBeInTheDocument();

    const hOut = screen.getByRole("button", { name: "Zoom out horizontally" });
    const hIn = screen.getByRole("button", { name: "Zoom in horizontally" });
    const fitBtn = screen.getByRole("button", { name: /Fit loop to view/ });
    const timelineContent = screen.getByTestId("piano-roll-timeline-content");
    const velocityContent = screen.getByTestId("velocity-lane-content");
    const liveRegion = screen.getByTestId("piano-roll-live-region");

    // Default Fit-to-loop (100%): horizontal zoom out is disabled, no fixed pixel width override
    expect(hOut).toBeDisabled();
    expect(hIn).toBeEnabled();
    expect(fitBtn).toHaveTextContent("Fit");
    expect(timelineContent.style.width).toBe("");
    expect(velocityContent.style.width).toBe("");

    // Zoom in once -> 150% (JSDOM clientWidth === 0 falls back to 640px * 1.5 = 960px)
    fireEvent.click(hIn);
    expect(hOut).toBeEnabled();
    expect(fitBtn).toHaveTextContent("150%");
    expect(timelineContent).toHaveStyle({ width: "960px" });
    expect(velocityContent).toHaveStyle({ width: "960px" });
    expect(liveRegion).toHaveTextContent("Horizontal zoom 150%");

    // Zoom in to max (400% -> 640 * 4 = 2560px)
    for (let i = 0; i < 6; i += 1) {
      fireEvent.click(hIn);
    }
    expect(fitBtn).toHaveTextContent("400%");
    expect(hIn).toBeDisabled();
    expect(timelineContent).toHaveStyle({ width: "2560px" });
    expect(velocityContent).toHaveStyle({ width: "2560px" });

    // Clicking Fit resets to 100% and clears fixed pixel width on both lanes
    fireEvent.click(fitBtn);
    expect(fitBtn).toHaveTextContent("Fit");
    expect(hOut).toBeDisabled();
    expect(hIn).toBeEnabled();
    expect(timelineContent.style.width).toBe("");
    expect(velocityContent.style.width).toBe("");
    expect(liveRegion).toHaveTextContent("Horizontal zoom fit to loop (100%)");
  });

  it("supports vertical zoom bounds, dynamic row and note heights, and hides overflowing pitch text at 14px", () => {
    const props = makeProps();
    render(<PianoRoll {...props} />);

    const vOut = screen.getByRole("button", { name: "Zoom out vertically" });
    const vIn = screen.getByRole("button", { name: "Zoom in vertically" });
    const grid = screen.getByTestId("piano-roll-grid");
    const liveRegion = screen.getByTestId("piano-roll-live-region");

    const getFirstRow = () => grid.querySelector("[data-midi]") as HTMLElement;
    const getFirstNote = () => screen.getAllByTestId("piano-roll-note")[0]!;
    const getFirstKey = () => screen.getByRole("button", { name: "Audition C4" });

    // Default 24px row height, 22px note height, visible pitch text
    expect(getFirstRow()).toHaveStyle({ height: "24px" });
    expect(getFirstKey()).toHaveStyle({ height: "24px" });
    expect(getFirstNote()).toHaveStyle({ height: "22px" });
    expect(getFirstNote()).toHaveTextContent("C4");

    // Zoom out vertically to minimum 14px (24 -> 20 -> 16 -> 14)
    fireEvent.click(vOut);
    expect(getFirstRow()).toHaveStyle({ height: "20px" });
    expect(getFirstNote()).toHaveStyle({ height: "18px" });
    expect(liveRegion).toHaveTextContent("Vertical zoom 20px row height");

    fireEvent.click(vOut);
    fireEvent.click(vOut);
    expect(vOut).toBeDisabled();
    expect(getFirstRow()).toHaveStyle({ height: "14px" });
    expect(getFirstKey()).toHaveStyle({ height: "14px" });
    expect(getFirstNote()).toHaveStyle({ height: "12px" });
    // Pitch text hidden at 14px to avoid overflow while aria-label stays intact
    expect(getFirstNote().textContent).toBe("");
    expect(getFirstNote()).toHaveAttribute("aria-label", expect.stringContaining("C4"));

    // Zoom in vertically to maximum 40px
    for (let i = 0; i < 8; i += 1) {
      fireEvent.click(vIn);
    }
    expect(vIn).toBeDisabled();
    expect(vOut).toBeEnabled();
    expect(getFirstRow()).toHaveStyle({ height: "40px" });
    expect(getFirstKey()).toHaveStyle({ height: "40px" });
    expect(getFirstNote()).toHaveStyle({ height: "38px" });
    expect(getFirstNote()).toHaveTextContent("C4");
    expect(liveRegion).toHaveTextContent("Vertical zoom 40px row height");
  });

  it("supports keyboard zoom shortcuts (-, =, Shift+-, Shift+=, 0) and enforces single-key, interactive, musical typing, and browser modifier guards", () => {
    const props = makeProps();
    const { rerender } = render(<PianoRoll {...props} />);

    const fitBtn = screen.getByRole("button", { name: /Fit loop to view/ });
    const grid = screen.getByTestId("piano-roll-grid");
    const getFirstRow = () => grid.querySelector("[data-midi]") as HTMLElement;

    // '=' zooms in horizontally, '-' zooms out, '0' resets to Fit
    fireEvent.keyDown(window, { key: "=" });
    expect(fitBtn).toHaveTextContent("150%");
    fireEvent.keyDown(window, { key: "=" });
    expect(fitBtn).toHaveTextContent("200%");
    fireEvent.keyDown(window, { key: "-" });
    expect(fitBtn).toHaveTextContent("150%");
    fireEvent.keyDown(window, { key: "0" });
    expect(fitBtn).toHaveTextContent("Fit");

    // Shift+= zooms in vertically, Shift+- zooms out vertically
    fireEvent.keyDown(window, { key: "+", shiftKey: true, code: "Equal" });
    expect(getFirstRow()).toHaveStyle({ height: "28px" });
    fireEvent.keyDown(window, { key: "_", shiftKey: true, code: "Minus" });
    expect(getFirstRow()).toHaveStyle({ height: "24px" });

    // Ctrl/Cmd + = / - / 0 must NOT trigger Piano Roll zoom (preserve browser page zoom)
    const ctrlEqEvent = new KeyboardEvent("keydown", {
      key: "=",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(ctrlEqEvent);
    expect(ctrlEqEvent.defaultPrevented).toBe(false);
    expect(fitBtn).toHaveTextContent("Fit");

    const metaEqEvent = new KeyboardEvent("keydown", {
      key: "=",
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(metaEqEvent);
    expect(metaEqEvent.defaultPrevented).toBe(false);
    expect(fitBtn).toHaveTextContent("Fit");

    // Interactive targets (buttons) block single-key zoom shortcuts
    const snapBtn = screen.getByRole("button", { name: "Snap to grid" });
    fireEvent.keyDown(snapBtn, { key: "=" });
    expect(fitBtn).toHaveTextContent("Fit");

    // Musical typing mode blocks single-key zoom shortcuts
    rerender(<PianoRoll {...props} musicalTypingEnabled />);
    fireEvent.keyDown(window, { key: "=" });
    expect(fitBtn).toHaveTextContent("Fit");

    // Disabling single-key shortcuts blocks single-key zoom shortcuts
    rerender(<PianoRoll {...props} musicalTypingEnabled={false} />);
    act(() => {
      setSingleKeyShortcutsEnabled(false);
    });
    try {
      fireEvent.keyDown(window, { key: "=" });
      expect(fitBtn).toHaveTextContent("Fit");
      fireEvent.keyDown(window, { key: "+", shiftKey: true, code: "Equal" });
      expect(getFirstRow()).toHaveStyle({ height: "24px" });
    } finally {
      act(() => {
        setSingleKeyShortcutsEnabled(true);
      });
    }
  });

  it("supports non-passive modifier wheel zoom (Ctrl/Cmd+Wheel, Alt+Wheel, and +Shift for vertical) while ignoring plain wheel", () => {
    const props = makeProps({ isExpanded: true });
    render(<PianoRoll {...props} />);

    const viewport = screen.getByTestId("piano-roll-scroll-viewport");
    const fitBtn = screen.getByRole("button", { name: /Fit loop to view/ });
    const grid = screen.getByTestId("piano-roll-grid");
    const getFirstRow = () => grid.querySelector("[data-midi]") as HTMLElement;

    // Plain wheel does not zoom and is not prevented
    const plainWheel = new WheelEvent("wheel", {
      deltaY: -120,
      bubbles: true,
      cancelable: true,
    });
    viewport.dispatchEvent(plainWheel);
    expect(plainWheel.defaultPrevented).toBe(false);
    expect(fitBtn).toHaveTextContent("Fit");

    // Ctrl+Wheel up zooms horizontally in and calls preventDefault
    const ctrlWheelIn = new WheelEvent("wheel", {
      deltaY: -120,
      ctrlKey: true,
      clientX: 300,
      clientY: 100,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      viewport.dispatchEvent(ctrlWheelIn);
    });
    expect(ctrlWheelIn.defaultPrevented).toBe(true);
    expect(fitBtn).toHaveTextContent("150%");

    // Alt+Wheel down zooms horizontally out
    const altWheelOut = new WheelEvent("wheel", {
      deltaY: 120,
      altKey: true,
      clientX: 300,
      clientY: 100,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      viewport.dispatchEvent(altWheelOut);
    });
    expect(altWheelOut.defaultPrevented).toBe(true);
    expect(fitBtn).toHaveTextContent("Fit");

    // Ctrl+Shift+Wheel up zooms vertically in
    const ctrlShiftWheelIn = new WheelEvent("wheel", {
      deltaY: -120,
      ctrlKey: true,
      shiftKey: true,
      clientX: 300,
      clientY: 100,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      viewport.dispatchEvent(ctrlShiftWheelIn);
    });
    expect(ctrlShiftWheelIn.defaultPrevented).toBe(true);
    expect(getFirstRow()).toHaveStyle({ height: "28px" });

    // Alt+Shift+Wheel down zooms vertically out (including deltaX fallback)
    const altShiftWheelOut = new WheelEvent("wheel", {
      deltaY: 0,
      deltaX: 120,
      altKey: true,
      shiftKey: true,
      clientX: 300,
      clientY: 100,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      viewport.dispatchEvent(altShiftWheelOut);
    });
    expect(altShiftWheelOut.defaultPrevented).toBe(true);
    expect(getFirstRow()).toHaveStyle({ height: "24px" });
  });

  it("keeps vertical scrollTop anchored during note draw, pointer drag, resize, velocity edit, and key changes", () => {
    const rowHeight = 24;
    const initialTrack = makeTrack({
      id: "t1",
      bars: 4,
      notes: [
        { midi: 60, pitch: "C4", start_beat: 0, duration_beats: 0.5, velocity: 90 },
        { midi: 64, pitch: "E4", start_beat: 2, duration_beats: 0.5, velocity: 95 },
      ],
    });

    function StatefulPianoRoll({
      keyRoot = "C",
      keyMode = "major",
    }: {
      keyRoot?: string;
      keyMode?: PianoRollProps["keyMode"];
    }) {
      const [track, setTrack] = useState<TrackData>(initialTrack);
      return (
        <PianoRoll
          {...makeProps({
            track,
            tracks: [track],
            keyRoot,
            keyMode,
            onCommitNotes: (_trackId, notes) => {
              setTrack((prev) => ({ ...prev, notes }));
            },
          })}
        />
      );
    }

    const { rerender } = render(<StatefulPianoRoll />);
    const grid = screen.getByTestId("piano-roll-grid");
    const viewport = grid.closest(".overflow-auto") as HTMLDivElement;
    expect(viewport).not.toBeNull();
    Object.defineProperty(viewport, "clientHeight", { configurable: true, value: 240 });

    const rowCount = grid.querySelectorAll("[data-in-scale]").length;
    expect(rowCount).toBe(73);
    vi.spyOn(grid, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      width: 800,
      height: rowCount * rowHeight,
      right: 800,
      bottom: rowCount * rowHeight,
      toJSON: () => ({}),
    });

    // User scrolls manually away from the initial median pitch (C4/E4)
    const userScrollTop = 180;
    viewport.scrollTop = userScrollTop;

    // 1. Note draw via double-click (inserts a high note around A5 = 81, shifting track median)
    fireEvent.doubleClick(grid, { clientX: 200, clientY: (96 - 81) * rowHeight + 4 });
    expect(screen.getAllByTestId("piano-roll-note")).toHaveLength(3);
    expect(viewport.scrollTop).toBe(userScrollTop);

    // 2. Pointer drag (both mid-drag draft frames and committed pointerUp)
    const firstNote = screen.getAllByTestId("piano-roll-note")[0]!;
    fireEvent.pointerDown(firstNote, {
      button: 0,
      clientX: 10,
      clientY: (96 - 60) * rowHeight + 4,
    });
    fireEvent.pointerMove(window, {
      clientX: 60,
      clientY: (96 - 67) * rowHeight + 4,
    });
    expect(viewport.scrollTop).toBe(userScrollTop);
    fireEvent.pointerUp(window);
    expect(viewport.scrollTop).toBe(userScrollTop);

    // 3. Note resize via right-edge handle (mid-resize draft and commit)
    const resizeHandle = screen.getAllByTestId("note-resize-handle")[0]!;
    fireEvent.pointerDown(resizeHandle, {
      button: 0,
      clientX: 75,
      clientY: (96 - 67) * rowHeight + 4,
    });
    fireEvent.pointerMove(window, {
      clientX: 150,
      clientY: (96 - 67) * rowHeight + 4,
    });
    expect(viewport.scrollTop).toBe(userScrollTop);
    fireEvent.pointerUp(window);
    expect(viewport.scrollTop).toBe(userScrollTop);

    // 4. Velocity change via selection slider
    const velSlider = screen.getByLabelText("Selected note velocity");
    fireEvent.pointerDown(velSlider);
    fireEvent.change(velSlider, { target: { value: "112" } });
    expect(viewport.scrollTop).toBe(userScrollTop);
    fireEvent.pointerUp(window);
    expect(viewport.scrollTop).toBe(userScrollTop);

    // 5. Key change while unfolded
    rerender(<StatefulPianoRoll keyRoot="F#" keyMode="minor" />);
    expect(viewport.scrollTop).toBe(userScrollTop);
  });

  it("preserves visible center pitch across Fold to Scale toggles, folded key changes, and pitch range expansion", () => {
    const rowHeight = 24;
    const viewportHeight = 240;
    const baseTrack = makeTrack({
      id: "t1",
      bars: 4,
      notes: [
        { midi: 60, pitch: "C4", start_beat: 0, duration_beats: 0.5, velocity: 90 },
        { midi: 61, pitch: "C#4", start_beat: 1, duration_beats: 0.5, velocity: 88 },
        { midi: 64, pitch: "E4", start_beat: 2, duration_beats: 0.5, velocity: 95 },
      ],
    });

    const { rerender } = render(
      <PianoRoll {...makeProps({ track: baseTrack, keyRoot: "C", keyMode: "major" })} />,
    );
    const grid = screen.getByTestId("piano-roll-grid");
    const viewport = grid.closest(".overflow-auto") as HTMLDivElement;
    Object.defineProperty(viewport, "clientHeight", {
      configurable: true,
      value: viewportHeight,
    });

    // Scroll so G5 (MIDI 79, row index 96 - 79 = 17) is centered in the viewport
    viewport.scrollTop = (96 - 79) * rowHeight - viewportHeight / 2;

    // Toggle Fold to Scale ON -> G5 (79) stays centered
    const foldBtn = screen.getByRole("button", { name: "Fold to scale" });
    fireEvent.click(foldBtn);
    const foldedCMajorMidis = Array.from(grid.querySelectorAll("[data-in-scale]")).map((el) =>
      Number(el.getAttribute("data-midi")),
    );
    const g5FoldedIdx = foldedCMajorMidis.indexOf(79);
    expect(g5FoldedIdx).toBeGreaterThanOrEqual(0);
    expect(viewport.scrollTop).toBe(Math.max(0, g5FoldedIdx * rowHeight - viewportHeight / 2));

    // Change key while folded to F# major (79 is out of scale; closest row is 80 / G#5)
    rerender(<PianoRoll {...makeProps({ track: baseTrack, keyRoot: "F#", keyMode: "major" })} />);
    const foldedFSharpMidis = Array.from(grid.querySelectorAll("[data-in-scale]")).map((el) =>
      Number(el.getAttribute("data-midi")),
    );
    const closestToG5Idx = foldedFSharpMidis.indexOf(80);
    expect(closestToG5Idx).toBeGreaterThanOrEqual(0);
    expect(viewport.scrollTop).toBe(
      Math.max(0, closestToG5Idx * rowHeight - viewportHeight / 2),
    );

    // Toggle Fold to Scale OFF -> G#5 (80) stays centered in full chromatic grid
    fireEvent.click(foldBtn);
    const unfoldedMidis = Array.from(grid.querySelectorAll("[data-in-scale]")).map((el) =>
      Number(el.getAttribute("data-midi")),
    );
    const gSharp5UnfoldedIdx = unfoldedMidis.indexOf(80);
    expect(gSharp5UnfoldedIdx).toBe(96 - 80);
    const beforeExpandTop = Math.max(0, gSharp5UnfoldedIdx * rowHeight - viewportHeight / 2);
    expect(viewport.scrollTop).toBe(beforeExpandTop);

    // Expanding pitchRange.maxMidi on the same track prepends upper rows (96 -> 103, +7 rows)
    // and re-anchors scrollTop so G#5 (80) stays centered instead of jumping
    const expandedTrack = makeTrack({
      id: "t1",
      bars: 4,
      notes: [
        ...baseTrack.notes,
        { midi: 100, pitch: "E7", start_beat: 3, duration_beats: 0.5, velocity: 90 },
      ],
    });
    rerender(
      <PianoRoll {...makeProps({ track: expandedTrack, keyRoot: "F#", keyMode: "major" })} />,
    );
    const expandedMidis = Array.from(grid.querySelectorAll("[data-in-scale]")).map((el) =>
      Number(el.getAttribute("data-midi")),
    );
    const gSharp5ExpandedIdx = expandedMidis.indexOf(80);
    expect(gSharp5ExpandedIdx).toBe(gSharp5UnfoldedIdx + 7);
    expect(viewport.scrollTop).toBe(beforeExpandTop + 7 * rowHeight);

    // Guard when clientHeight is 0 (jsdom default): scrollTop stays non-negative and deterministic
    Object.defineProperty(viewport, "clientHeight", { configurable: true, value: 0 });
    viewport.scrollTop = 0;
    fireEvent.click(foldBtn);
    expect(viewport.scrollTop).toBe(0);
  });

  it("re-centers vertical scroll to the new track median pitch when track.id changes", () => {
    const rowHeight = 24;
    const viewportHeight = 240;
    const track1 = makeTrack({
      id: "t1",
      notes: [
        { midi: 60, pitch: "C4", start_beat: 0, duration_beats: 0.5, velocity: 90 },
        { midi: 64, pitch: "E4", start_beat: 1, duration_beats: 0.5, velocity: 95 },
      ],
    });
    const track2 = makeTrack({
      id: "t2",
      name: "Deep Bass",
      instrument_id: "electric_bass_finger",
      notes: [
        { midi: 36, pitch: "C2", start_beat: 0, duration_beats: 1.0, velocity: 100 },
        { midi: 36, pitch: "C2", start_beat: 2, duration_beats: 1.0, velocity: 100 },
      ],
    });

    const { rerender } = render(
      <PianoRoll {...makeProps({ track: track1, tracks: [track1, track2] })} />,
    );
    const grid = screen.getByTestId("piano-roll-grid");
    const viewport = grid.closest(".overflow-auto") as HTMLDivElement;
    Object.defineProperty(viewport, "clientHeight", {
      configurable: true,
      value: viewportHeight,
    });

    viewport.scrollTop = 120;

    // Switching to track2 re-centers on track2's median pitch (C2 = 36, row 96 - 36 = 60)
    rerender(<PianoRoll {...makeProps({ track: track2, tracks: [track1, track2] })} />);
    expect(viewport.scrollTop).toBe((96 - 36) * rowHeight - viewportHeight / 2);
  });

  it("renders Select and Pencil tool switcher, switches via click and 1/V/2/B shortcuts, and updates cursor and live announcements", () => {
    render(<PianoRoll {...makeProps()} />);

    const selectBtn = screen.getByRole("button", { name: "Select" });
    const pencilBtn = screen.getByRole("button", { name: "Pencil" });
    const grid = screen.getByTestId("piano-roll-grid");
    const liveRegion = screen.getByTestId("piano-roll-live-region");

    // Defaults to Select tool
    expect(selectBtn).toHaveAttribute("aria-pressed", "true");
    expect(pencilBtn).toHaveAttribute("aria-pressed", "false");
    expect(selectBtn).toHaveAttribute("title", expect.stringContaining("1 or V"));
    expect(pencilBtn).toHaveAttribute("title", expect.stringContaining("2 or B"));
    expect(grid).toHaveAttribute("data-tool", "select");
    expect(grid).toHaveClass("cursor-default");

    // Click Pencil button
    fireEvent.click(pencilBtn);
    expect(selectBtn).toHaveAttribute("aria-pressed", "false");
    expect(pencilBtn).toHaveAttribute("aria-pressed", "true");
    expect(grid).toHaveAttribute("data-tool", "pencil");
    expect(grid).toHaveClass("cursor-crosshair");
    expect(liveRegion).toHaveTextContent("Pencil tool active");

    // Switch back to Select via 1
    fireEvent.keyDown(window, { key: "1" });
    expect(selectBtn).toHaveAttribute("aria-pressed", "true");
    expect(pencilBtn).toHaveAttribute("aria-pressed", "false");
    expect(liveRegion).toHaveTextContent("Select tool active");

    // Switch to Pencil via B
    fireEvent.keyDown(window, { key: "b" });
    expect(pencilBtn).toHaveAttribute("aria-pressed", "true");
    expect(liveRegion).toHaveTextContent("Pencil tool active");

    // Switch to Select via V
    fireEvent.keyDown(window, { key: "v" });
    expect(selectBtn).toHaveAttribute("aria-pressed", "true");
    expect(liveRegion).toHaveTextContent("Select tool active");

    // Switch to Pencil via 2
    fireEvent.keyDown(window, { key: "2" });
    expect(pencilBtn).toHaveAttribute("aria-pressed", "true");
  });

  it("guards 1/V/2/B tool shortcuts for singleKeyShortcutsEnabled, musicalTypingEnabled, dialogs, editable inputs, and modifier keys", () => {
    const clipboard: NoteClipboard = {
      notes: [{ midi: 60, pitch: "C4", offset_beats: 0, duration_beats: 0.5, velocity: 90 }],
    };
    const onCommitNotes = vi.fn();

    const { rerender } = render(
      <PianoRoll {...makeProps({ musicalTypingEnabled: true, clipboard, onCommitNotes })} />,
    );
    const selectBtn = screen.getByRole("button", { name: "Select" });
    const pencilBtn = screen.getByRole("button", { name: "Pencil" });

    // Guarded when musicalTypingEnabled is true
    fireEvent.keyDown(window, { key: "2" });
    fireEvent.keyDown(window, { key: "b" });
    expect(selectBtn).toHaveAttribute("aria-pressed", "true");
    expect(pencilBtn).toHaveAttribute("aria-pressed", "false");

    // Guarded when isDialogOpen is true
    rerender(
      <PianoRoll
        {...makeProps({ musicalTypingEnabled: false, isDialogOpen: true, clipboard, onCommitNotes })}
      />,
    );
    fireEvent.keyDown(window, { key: "2" });
    expect(selectBtn).toHaveAttribute("aria-pressed", "true");

    // Guarded when focus is inside an editable input
    rerender(
      <PianoRoll
        {...makeProps({ musicalTypingEnabled: false, isDialogOpen: false, clipboard, onCommitNotes })}
      />,
    );
    const input = document.createElement("input");
    document.body.appendChild(input);
    try {
      fireEvent.keyDown(input, { key: "2" });
      fireEvent.keyDown(input, { key: "b" });
      expect(selectBtn).toHaveAttribute("aria-pressed", "true");
    } finally {
      input.remove();
    }

    // Guarded when singleKeyShortcutsEnabled is false
    act(() => {
      setSingleKeyShortcutsEnabled(false);
    });
    try {
      fireEvent.keyDown(window, { key: "2" });
      fireEvent.keyDown(window, { key: "b" });
      expect(selectBtn).toHaveAttribute("aria-pressed", "true");
    } finally {
      act(() => {
        setSingleKeyShortcutsEnabled(true);
      });
    }

    // Switch to Pencil, then verify Ctrl+V pastes rather than switching to Select
    fireEvent.keyDown(window, { key: "2" });
    expect(pencilBtn).toHaveAttribute("aria-pressed", "true");
    fireEvent.keyDown(window, { key: "v", ctrlKey: true });
    expect(pencilBtn).toHaveAttribute("aria-pressed", "true");
    expect(onCommitNotes).toHaveBeenCalledTimes(1);
  });

  it("draws single-step and click-drag custom-duration notes in Pencil mode with single commit, snap/Alt bypass, and scale lock", () => {
    const onCommitNotes = vi.fn();
    const onPreviewNote = vi.fn();
    const track = makeTrack({ notes: [] });
    render(<PianoRoll {...makeProps({ track, onCommitNotes, onPreviewNote })} />);

    const grid = screen.getByTestId("piano-roll-grid");
    mockGridRect(grid);

    // Switch to Pencil mode via shortcut
    fireEvent.keyDown(window, { key: "2" });

    // Single click on empty grid at beat 2.0 (x=100 on width=800 for 16 beats), row 36 (C4=60, y=584 on height=1168)
    fireEvent.pointerDown(grid, { button: 0, clientX: 100, clientY: 584 });
    expect(onPreviewNote).toHaveBeenCalledWith("electric_piano_1", 60, 92);
    expect(onCommitNotes).not.toHaveBeenCalled();
    // Draft note is immediately visible before pointerUp
    expect(screen.getAllByTestId("piano-roll-note")).toHaveLength(1);
    fireEvent.pointerUp(window, { clientX: 100, clientY: 584 });
    expect(onCommitNotes).toHaveBeenCalledTimes(1);
    expect(onCommitNotes).toHaveBeenLastCalledWith("t1", [
      expect.objectContaining({ midi: 60, pitch: "C4", start_beat: 2, duration_beats: 0.25 }),
    ]);

    // Click-drag horizontally to draw a custom-duration snapped note: beat 2.0 (x=100) -> beat 3.5 (x=175)
    onCommitNotes.mockClear();
    onPreviewNote.mockClear();
    fireEvent.pointerDown(grid, { button: 0, clientX: 100, clientY: 584 });
    fireEvent.pointerMove(window, { clientX: 150, clientY: 584 });
    fireEvent.pointerMove(window, { clientX: 175, clientY: 584 });
    expect(onCommitNotes).not.toHaveBeenCalled();
    fireEvent.pointerUp(window, { clientX: 175, clientY: 584 });
    expect(onCommitNotes).toHaveBeenCalledTimes(1);
    expect(onCommitNotes).toHaveBeenLastCalledWith("t1", [
      expect.objectContaining({ midi: 60, pitch: "C4", start_beat: 2, duration_beats: 1.5 }),
    ]);

    // Hold Alt while dragging to bypass grid snap for freehand duration sizing: beat 2.0 (x=100) -> beat 2.62 (x=131)
    onCommitNotes.mockClear();
    fireEvent.pointerDown(grid, { button: 0, clientX: 100, clientY: 584 });
    fireEvent.pointerMove(window, { clientX: 131, clientY: 584, altKey: true });
    fireEvent.pointerUp(window, { clientX: 131, clientY: 584, altKey: true });
    expect(onCommitNotes).toHaveBeenCalledTimes(1);
    expect(onCommitNotes).toHaveBeenLastCalledWith("t1", [
      expect.objectContaining({ midi: 60, start_beat: 2, duration_beats: 0.62 }),
    ]);

    // Enable Scale Lock (C major) and click on C#4 (row 35 -> y=568): snaps to D4 (62)
    onCommitNotes.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Scale lock" }));
    fireEvent.pointerDown(grid, { button: 0, clientX: 100, clientY: 568 });
    fireEvent.pointerUp(window, { clientX: 100, clientY: 568 });
    expect(onCommitNotes).toHaveBeenLastCalledWith("t1", [
      expect.objectContaining({ midi: 62, pitch: "D4", start_beat: 2, duration_beats: 0.25 }),
    ]);

    // Alt on pointerDown bypasses Scale Lock (stays C#4 = 61)
    onCommitNotes.mockClear();
    fireEvent.pointerDown(grid, { button: 0, clientX: 100, clientY: 568, altKey: true });
    fireEvent.pointerUp(window, { clientX: 100, clientY: 568, altKey: true });
    expect(onCommitNotes).toHaveBeenLastCalledWith("t1", [
      expect.objectContaining({ midi: 61, pitch: "C#4" }),
    ]);
  });

  it("supports Alt-click deletion, normal note move, Shift-drag marquee in Pencil mode, and restores Select mode", () => {
    const onCommitNotes = vi.fn();
    const track = makeTrack({
      notes: [
        { midi: 60, pitch: "C4", start_beat: 0, duration_beats: 0.5, velocity: 90 },
        { midi: 64, pitch: "E4", start_beat: 2, duration_beats: 0.5, velocity: 95 },
      ],
    });
    render(<PianoRoll {...makeProps({ track, onCommitNotes })} />);

    const grid = screen.getByTestId("piano-roll-grid");
    mockGridRect(grid);

    // Switch to Pencil mode
    fireEvent.click(screen.getByRole("button", { name: "Pencil" }));

    // Normal click+drag on existing note moves it rather than duplicating
    const notes = screen.getAllByTestId("piano-roll-note");
    fireEvent.pointerDown(notes[0]!, { button: 0, clientX: 5, clientY: 584 });
    fireEvent.pointerMove(window, { clientX: 55, clientY: 584 });
    fireEvent.pointerUp(window, { clientX: 55, clientY: 584 });
    expect(onCommitNotes).toHaveBeenCalledTimes(1);
    expect(onCommitNotes).toHaveBeenLastCalledWith("t1", [
      expect.objectContaining({ midi: 60, start_beat: 1 }),
      expect.objectContaining({ midi: 64, start_beat: 2 }),
    ]);

    // Alt-click on existing note deletes it immediately
    onCommitNotes.mockClear();
    fireEvent.pointerDown(notes[0]!, { button: 0, altKey: true, clientX: 5, clientY: 584 });
    expect(onCommitNotes).toHaveBeenCalledTimes(1);
    expect(onCommitNotes).toHaveBeenLastCalledWith("t1", [
      expect.objectContaining({ midi: 64, start_beat: 2 }),
    ]);

    // Shift-drag on empty grid in Pencil mode performs temporary marquee selection without adding notes
    onCommitNotes.mockClear();
    fireEvent.pointerDown(grid, { button: 0, shiftKey: true, clientX: 0, clientY: 500 });
    fireEvent.pointerMove(window, { clientX: 150, clientY: 620, shiftKey: true });
    expect(screen.getByTestId("piano-roll-marquee")).toBeInTheDocument();
    fireEvent.pointerUp(window, { clientX: 150, clientY: 620, shiftKey: true });
    expect(onCommitNotes).not.toHaveBeenCalled();
    expect(notes[0]).toHaveAttribute("data-selected", "true");
    expect(notes[1]).toHaveAttribute("data-selected", "true");

    // Switch back to Select mode via V -> empty grid drag does marquee and double-click inserts a note
    fireEvent.keyDown(window, { key: "v" });
    expect(screen.getByRole("button", { name: "Select" })).toHaveAttribute("aria-pressed", "true");

    fireEvent.pointerDown(grid, { button: 0, clientX: 0, clientY: 500 });
    fireEvent.pointerMove(window, { clientX: 150, clientY: 620 });
    expect(screen.getByTestId("piano-roll-marquee")).toBeInTheDocument();
    fireEvent.pointerUp(window, { clientX: 150, clientY: 620 });
    expect(onCommitNotes).not.toHaveBeenCalled();

    fireEvent.doubleClick(grid, { clientX: 200, clientY: 584 });
    expect(onCommitNotes).toHaveBeenCalledTimes(1);
    expect(onCommitNotes).toHaveBeenLastCalledWith(
      "t1",
      expect.arrayContaining([expect.objectContaining({ midi: 60, start_beat: 4, duration_beats: 0.25 })]),
    );
  });

  it("keeps playhead visible in note grid and velocity lane while stopped and scrubs smoothly without React re-renders", () => {
    const playheadStore = createPlayheadStore(0);
    const onSeekToBeat = vi.fn();
    const onRender = vi.fn();
    const track = makeTrack({ bars: 4 });

    render(
      <Profiler id="piano-roll-ruler-scrub" onRender={onRender}>
        <PianoRoll
          {...makeProps({
            track,
            isPlaying: false,
            isExpanded: true,
            playheadStore,
            onSeekToBeat,
            snapEnabled: true,
            quantizeGrid: "1/16",
          })}
        />
      </Profiler>,
    );

    const gridPlayhead = screen.getByTestId("piano-roll-playhead");
    const velocityPlayhead = screen.getByTestId("piano-roll-velocity-playhead");
    expect(gridPlayhead).toBeInTheDocument();
    expect(velocityPlayhead).toBeInTheDocument();
    expect(gridPlayhead.style.transform).toBe("translateX(0%)");
    expect(velocityPlayhead.style.transform).toBe("translateX(0%)");

    const ruler = screen.getByTestId("piano-roll-ruler");
    vi.spyOn(ruler, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      width: 800,
      height: 24,
      right: 800,
      bottom: 24,
      toJSON: () => ({}),
    });

    const rendersBeforeDrag = onRender.mock.calls.length;

    // Click at 128px on 800px / 16 beats = 2.56 beats -> snaps to 2.5 (1/16th grid)
    fireEvent.pointerDown(ruler, { button: 0, clientX: 128, clientY: 12 });
    expect(onSeekToBeat).toHaveBeenLastCalledWith(2.5);
    expect(playheadStore.getBeat()).toBe(2.5);
    expect(gridPlayhead.style.transform).toBe("translateX(15.625%)");
    expect(velocityPlayhead.style.transform).toBe("translateX(15.625%)");

    // Drag to 400px -> beat 8 (50%)
    fireEvent.pointerMove(window, { clientX: 400, clientY: 12 });
    expect(onSeekToBeat).toHaveBeenLastCalledWith(8);
    expect(playheadStore.getBeat()).toBe(8);
    expect(gridPlayhead.style.transform).toBe("translateX(50%)");
    expect(velocityPlayhead.style.transform).toBe("translateX(50%)");

    // Drag past right edge -> clamps strictly inside [0, trackBeats) to 15.75
    fireEvent.pointerMove(window, { clientX: 900, clientY: 12 });
    fireEvent.pointerUp(window, { clientX: 900, clientY: 12 });
    expect(onSeekToBeat).toHaveBeenLastCalledWith(15.75);
    expect(playheadStore.getBeat()).toBe(15.75);

    // Zero React re-renders triggered by ruler scrubbing
    expect(onRender.mock.calls.length).toBe(rendersBeforeDrag);
  });

  it("supports free-mode ruler scrubbing clamped inside [0, trackBeats) and isolates bar-lock pointer events", () => {
    const playheadStore = createPlayheadStore(0);
    const onSeekToBeat = vi.fn();
    const onToggleBarLock = vi.fn();
    const track = makeTrack({ bars: 4 });

    render(
      <PianoRoll
        {...makeProps({
          track,
          isPlaying: false,
          playheadStore,
          onSeekToBeat,
          onToggleBarLock,
          snapEnabled: false,
        })}
      />,
    );

    const ruler = screen.getByTestId("piano-roll-ruler");
    vi.spyOn(ruler, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      width: 800,
      height: 24,
      right: 800,
      bottom: 24,
      toJSON: () => ({}),
    });

    // Free mode: 117px / 800 * 16 = 2.34 beats (not snapped to 0.25)
    fireEvent.pointerDown(ruler, { button: 0, clientX: 117, clientY: 12 });
    expect(onSeekToBeat).toHaveBeenLastCalledWith(2.34);
    expect(playheadStore.getBeat()).toBe(2.34);

    // Past right edge in free mode clamps strictly below 16
    fireEvent.pointerMove(window, { clientX: 950, clientY: 12 });
    fireEvent.pointerUp(window, { clientX: 950, clientY: 12 });
    expect(playheadStore.getBeat()).toBeLessThan(16);
    expect(playheadStore.getBeat()).toBeGreaterThan(15.99);

    // Bar-lock pointerDown + click must not scrub or shift the playhead
    onSeekToBeat.mockClear();
    const beatBeforeLock = playheadStore.getBeat();
    const lockBar2 = screen.getByRole("button", { name: "Lock Bar 2 of Warm Rhodes" });
    fireEvent.pointerDown(lockBar2, { button: 0, clientX: 250, clientY: 12 });
    fireEvent.pointerUp(window, { clientX: 250, clientY: 12 });
    fireEvent.click(lockBar2);

    expect(onToggleBarLock).toHaveBeenCalledWith("t1", 1);
    expect(onSeekToBeat).not.toHaveBeenCalled();
    expect(playheadStore.getBeat()).toBe(beatBeforeLock);
  });

  it("anchors stopped Ctrl+V paste and S split to the beat parked via ruler scrubbing", () => {
    const playheadStore = createPlayheadStore(0);
    const onCommitNotes = vi.fn();
    const track = makeTrack({
      bars: 4,
      notes: [{ midi: 60, pitch: "C4", start_beat: 0, duration_beats: 4, velocity: 90 }],
    });
    const clipboard: NoteClipboard = {
      notes: [{ midi: 67, pitch: "G4", offset_beats: 0, duration_beats: 0.5, velocity: 100 }],
    };

    render(
      <PianoRoll
        {...makeProps({
          track,
          isPlaying: false,
          playheadStore,
          onCommitNotes,
          clipboard,
          snapEnabled: true,
          quantizeGrid: "1/16",
        })}
      />,
    );

    const ruler = screen.getByTestId("piano-roll-ruler");
    vi.spyOn(ruler, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      width: 800,
      height: 24,
      right: 800,
      bottom: 24,
      toJSON: () => ({}),
    });

    // Park stopped playhead at beat 2.5 (125px on 800px / 16 beats)
    fireEvent.pointerDown(ruler, { button: 0, clientX: 125, clientY: 12 });
    fireEvent.pointerUp(window, { clientX: 125, clientY: 12 });
    expect(playheadStore.getBeat()).toBe(2.5);

    // Select the 4-beat note and press S to split at beat 2.5
    const noteEl = screen.getAllByTestId("piano-roll-note")[0]!;
    fireEvent.pointerDown(noteEl, { button: 0, clientX: 10, clientY: 584 });
    fireEvent.pointerUp(window, { clientX: 10, clientY: 584 });

    fireEvent.keyDown(window, { key: "s" });
    expect(onCommitNotes).toHaveBeenCalledTimes(1);
    expect(onCommitNotes).toHaveBeenLastCalledWith("t1", [
      expect.objectContaining({ midi: 60, start_beat: 0, duration_beats: 2.5 }),
      expect.objectContaining({ midi: 60, start_beat: 2.5, duration_beats: 1.5 }),
    ]);

    // Press Ctrl+V to paste clipboard at beat 2.5 while still stopped
    onCommitNotes.mockClear();
    fireEvent.keyDown(window, { key: "v", ctrlKey: true });
    expect(onCommitNotes).toHaveBeenCalledTimes(1);
    expect(onCommitNotes).toHaveBeenLastCalledWith(
      "t1",
      expect.arrayContaining([
        expect.objectContaining({ midi: 67, start_beat: 2.5, duration_beats: 0.5 }),
      ]),
    );
  });

  it("auditions and selects pitch-row notes on piano key click and supports Shift-click multi-row add/toggle", () => {
    const onPreviewNote = vi.fn();
    const track = makeTrack({
      notes: [
        { midi: 60, pitch: "C4", start_beat: 0, duration_beats: 0.5, velocity: 90 },
        { midi: 64, pitch: "E4", start_beat: 0.5, duration_beats: 0.5, velocity: 92 },
        { midi: 60, pitch: "C4", start_beat: 1, duration_beats: 0.5, velocity: 88 },
        { midi: 64, pitch: "E4", start_beat: 2, duration_beats: 0.5, velocity: 95 },
        { midi: 67, pitch: "G4", start_beat: 3, duration_beats: 0.5, velocity: 85 },
      ],
    });
    render(<PianoRoll {...makeProps({ track, onPreviewNote })} />);

    const notes = screen.getAllByTestId("piano-roll-note");
    const liveRegion = screen.getByTestId("piano-roll-live-region");
    const c4Key = screen.getByRole("button", { name: "Audition C4" });
    const e4Key = screen.getByRole("button", { name: "Audition E4" });
    const d4Key = screen.getByRole("button", { name: "Audition D4" });

    // Tooltip hint is present while preserving exact Audition aria-label
    expect(c4Key).toHaveAttribute(
      "title",
      expect.stringContaining("Shift+Click to toggle row"),
    );

    // Plain click on C4 auditions C4 and selects both C4 notes (indices 0 and 2)
    fireEvent.click(c4Key);
    expect(onPreviewNote).toHaveBeenLastCalledWith("electric_piano_1", 60);
    expect(notes[0]).toHaveAttribute("data-selected", "true");
    expect(notes[1]).toHaveAttribute("data-selected", "false");
    expect(notes[2]).toHaveAttribute("data-selected", "true");
    expect(notes[3]).toHaveAttribute("data-selected", "false");
    expect(notes[4]).toHaveAttribute("data-selected", "false");
    expect(liveRegion).toHaveTextContent("Selected 2 notes on C4");

    // Shift-click on E4 auditions E4 and adds both E4 notes (indices 1 and 3)
    fireEvent.click(e4Key, { shiftKey: true });
    expect(onPreviewNote).toHaveBeenLastCalledWith("electric_piano_1", 64);
    expect(notes[0]).toHaveAttribute("data-selected", "true");
    expect(notes[1]).toHaveAttribute("data-selected", "true");
    expect(notes[2]).toHaveAttribute("data-selected", "true");
    expect(notes[3]).toHaveAttribute("data-selected", "true");
    expect(notes[4]).toHaveAttribute("data-selected", "false");
    expect(liveRegion).toHaveTextContent("Selected E4; 4 notes selected");

    // Shift-click on empty row D4 auditions D4 and leaves selection unchanged
    fireEvent.click(d4Key, { shiftKey: true });
    expect(onPreviewNote).toHaveBeenLastCalledWith("electric_piano_1", 62);
    expect(notes[0]).toHaveAttribute("data-selected", "true");
    expect(notes[1]).toHaveAttribute("data-selected", "true");
    expect(notes[2]).toHaveAttribute("data-selected", "true");
    expect(notes[3]).toHaveAttribute("data-selected", "true");
    expect(notes[4]).toHaveAttribute("data-selected", "false");
    expect(liveRegion).toHaveTextContent("No notes on D4");

    // Shift-click on C4 again (fully selected) toggles C4 off while keeping E4
    fireEvent.click(c4Key, { shiftKey: true });
    expect(onPreviewNote).toHaveBeenLastCalledWith("electric_piano_1", 60);
    expect(notes[0]).toHaveAttribute("data-selected", "false");
    expect(notes[1]).toHaveAttribute("data-selected", "true");
    expect(notes[2]).toHaveAttribute("data-selected", "false");
    expect(notes[3]).toHaveAttribute("data-selected", "true");
    expect(liveRegion).toHaveTextContent("Deselected C4; 2 notes selected");

    // Partial selection on C4: select only first C4 note, then Shift-click C4 selects all C4 notes
    fireEvent.pointerDown(notes[0]!, { button: 0, clientX: 10, clientY: 584 });
    fireEvent.pointerUp(window, { clientX: 10, clientY: 584 });
    expect(notes[0]).toHaveAttribute("data-selected", "true");
    expect(notes[2]).toHaveAttribute("data-selected", "false");

    fireEvent.click(c4Key, { shiftKey: true });
    expect(notes[0]).toHaveAttribute("data-selected", "true");
    expect(notes[2]).toHaveAttribute("data-selected", "true");

    // Second Shift-click on C4 toggles C4 off completely
    fireEvent.click(c4Key, { shiftKey: true });
    expect(notes[0]).toHaveAttribute("data-selected", "false");
    expect(notes[2]).toHaveAttribute("data-selected", "false");
    expect(liveRegion).toHaveTextContent("Deselected C4; selection cleared");

    // Plain click on empty row D4 auditions D4 and clears any existing selection
    fireEvent.click(e4Key);
    expect(notes[1]).toHaveAttribute("data-selected", "true");
    expect(notes[3]).toHaveAttribute("data-selected", "true");

    fireEvent.click(d4Key);
    expect(onPreviewNote).toHaveBeenLastCalledWith("electric_piano_1", 62);
    for (const note of notes) {
      expect(note).toHaveAttribute("data-selected", "false");
    }
    expect(liveRegion).toHaveTextContent("No notes on D4; selection cleared");
  });
});
