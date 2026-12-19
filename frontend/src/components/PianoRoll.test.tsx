import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { createPlayheadStore } from "../audio/playheadStore";
import type { NoteClipboard } from "../music/pianoRollOps";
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

    // Split/Expand button toggles
    fireEvent.click(screen.getByRole("button", { name: "Split view with Channel Rack" }));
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

    fireEvent.click(screen.getByRole("button", { name: "Play from Bar 2" }));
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

    fireEvent.click(screen.getByRole("button", { name: "Velocity lane" }));
    expect(screen.getByTestId("velocity-lane")).toHaveAttribute("data-open", "true");
    expect(screen.getByTestId("velocity-lane-canvas")).toBeInTheDocument();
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
});
