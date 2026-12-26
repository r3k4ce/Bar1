import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { createPlayheadStore } from "../audio/playheadStore";
import { MOCK_INSTRUMENTS, makeTrack as makeBaseTrack } from "../test/fixtures";
import type { InstrumentOption, TrackData } from "../types/music";
import { ChannelRow, type ChannelRowProps } from "./ChannelRow";

const INSTRUMENT = MOCK_INSTRUMENTS[0]!;

function makeTrack(overrides: Partial<TrackData> = {}): TrackData {
  return makeBaseTrack({
    prompt: "lush neo-soul chords",
    musical_summary: "Cm9 · Fm9 · G13 · A7b9",
    notes: [
      { midi: 60, pitch: "C4", start_beat: 0, duration_beats: 0.5, velocity: 96 },
      { midi: 67, pitch: "G4", start_beat: 0.5, duration_beats: 0.5, velocity: 82 },
    ],
    ...overrides,
  });
}

function makeProps(overrides: Partial<ChannelRowProps> = {}): ChannelRowProps {
  return {
    track: makeTrack(),
    displayBars: 4,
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
    onShiftOctave: vi.fn(),
    onRegenerate: vi.fn(),
    onExtend: vi.fn(),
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
  it("mute button toggles with aria-pressed and non-color state; strip dims when muted", () => {
    const onToggleMute = vi.fn();
    render(<MutedHarness onToggleMute={onToggleMute} />);

    const muteBtn = screen.getByRole("button", { name: "Mute Warm Rhodes" });
    const stripImg = screen.getByRole("img", { name: "4-bar piano roll preview with 2 notes" });
    const strip = stripImg.parentElement?.parentElement;

    expect(muteBtn.tagName).toBe("BUTTON");
    expect(muteBtn).toHaveAttribute("aria-pressed", "false");
    expect(muteBtn).not.toHaveTextContent("M");
    expect(strip).not.toHaveClass("opacity-50");

    fireEvent.click(muteBtn);

    expect(onToggleMute).toHaveBeenCalledWith("track-1");
    expect(muteBtn).toHaveAttribute("aria-pressed", "true");
    expect(muteBtn).toHaveTextContent("M");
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

  it("select button toggles without ARIA or tabIndex on outer row div", () => {
    const onSelect = vi.fn();
    const { container } = render(<SelectionHarness onSelect={onSelect} />);

    const outerRow = container.firstElementChild as HTMLElement;
    expect(outerRow).not.toHaveAttribute("tabindex");
    expect(outerRow).not.toHaveAttribute("aria-pressed");
    expect(outerRow).not.toHaveAttribute("aria-label");

    const selectBtn = screen.getByRole("button", { name: "Select Warm Rhodes" });
    expect(selectBtn.tagName).toBe("BUTTON");
    expect(selectBtn).toHaveAttribute("aria-pressed", "false");
    expect(selectBtn.querySelector("button")).toBeNull();

    fireEvent.click(selectBtn);
    expect(onSelect).toHaveBeenNthCalledWith(1, "track-1");
    expect(selectBtn).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByRole("button", { name: "Mute Warm Rhodes" }));
    expect(onSelect).toHaveBeenCalledTimes(1);

    fireEvent.click(selectBtn);
    expect(onSelect).toHaveBeenNthCalledWith(2, "track-1");
    expect(selectBtn).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(outerRow);
    expect(onSelect).toHaveBeenNthCalledWith(3, "track-1");
    expect(selectBtn).toHaveAttribute("aria-pressed", "true");
  });

  it("always shows regenerate, undo, download and delete controls with labels", () => {
    const props = makeProps({ canUndo: false });
    const { rerender } = render(<ChannelRow {...props} />);

    const regenerate = screen.getByRole("button", { name: "Regenerate Warm Rhodes" });
    const undo = screen.getByRole("button", { name: "Undo Warm Rhodes" });
    const download = screen.getByRole("button", { name: "Download MIDI for Warm Rhodes" });
    const remove = screen.getByRole("button", { name: "Delete Warm Rhodes" });
    const controls = undo.parentElement;

    expect(controls).not.toHaveClass("opacity-0");
    expect(controls).not.toHaveClass("pointer-events-none");
    expect(regenerate).toBeEnabled();
    expect(undo).toBeDisabled();
    expect(screen.getByTitle("Cm9 · Fm9 · G13 · A7b9")).toBeInTheDocument();

    rerender(<ChannelRow {...props} canUndo isSelected />);

    expect(controls).not.toHaveClass("opacity-0");
    expect(controls).not.toHaveClass("pointer-events-none");
    expect(undo).toBeEnabled();

    fireEvent.click(regenerate);
    fireEvent.click(undo);
    fireEvent.click(download);
    fireEvent.click(remove);
    expect(props.onRegenerate).toHaveBeenCalledWith(props.track);
    expect(props.onUndo).toHaveBeenCalledWith("track-1");
    expect(props.onDownloadMidi).toHaveBeenCalledWith(props.track);
    expect(props.onDelete).toHaveBeenCalledWith("track-1");
    expect(props.onSelect).not.toHaveBeenCalled();
  });

  it("renders octave stepper with pitch range, shifts without selecting, and disables at MIDI bounds", () => {
    const props = makeProps();
    const { rerender } = render(<ChannelRow {...props} />);

    expect(screen.getByText("C4\u2013G4")).toBeInTheDocument();
    const downBtn = screen.getByRole("button", { name: "Octave down for Warm Rhodes" });
    const upBtn = screen.getByRole("button", { name: "Octave up for Warm Rhodes" });
    expect(downBtn).toBeEnabled();
    expect(upBtn).toBeEnabled();

    fireEvent.click(downBtn);
    fireEvent.click(upBtn);
    expect(props.onShiftOctave).toHaveBeenNthCalledWith(1, "track-1", -1);
    expect(props.onShiftOctave).toHaveBeenNthCalledWith(2, "track-1", 1);
    expect(props.onSelect).not.toHaveBeenCalled();

    rerender(
      <ChannelRow
        {...props}
        track={makeTrack({
          notes: [{ midi: 20, pitch: "G#0", start_beat: 0, duration_beats: 1, velocity: 80 }],
        })}
      />,
    );
    expect(screen.getByText("G#0")).toBeInTheDocument();
    expect(downBtn).toBeDisabled();
    expect(upBtn).toBeEnabled();

    rerender(
      <ChannelRow
        {...props}
        track={makeTrack({
          notes: [{ midi: 120, pitch: "C9", start_beat: 0, duration_beats: 1, velocity: 80 }],
        })}
      />,
    );
    expect(screen.getByText("C9")).toBeInTheDocument();
    expect(downBtn).toBeEnabled();
    expect(upBtn).toBeDisabled();

    rerender(<ChannelRow {...props} track={makeTrack({ notes: [] })} />);
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(downBtn).toBeDisabled();
    expect(upBtn).toBeDisabled();
  });

  it("disables mutating controls while busy and announces refine or regenerate status", () => {
    const props = makeProps({ canUndo: true, isBusy: true });
    const { rerender } = render(<ChannelRow {...props} isSelected />);

    expect(screen.getByRole("button", { name: "Octave down for Warm Rhodes" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Octave up for Warm Rhodes" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Regenerate Warm Rhodes" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Delete Warm Rhodes" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Undo Warm Rhodes" })).toBeDisabled();
    expect(screen.getByRole("status", { name: "Refining Warm Rhodes" })).toBeInTheDocument();

    rerender(<ChannelRow {...props} busyMode="regenerate" isSelected />);
    expect(screen.getByRole("status", { name: "Regenerating Warm Rhodes" })).toBeInTheDocument();

    rerender(<ChannelRow {...props} busyMode="extend" isSelected />);
    expect(screen.getByRole("status", { name: "Extending Warm Rhodes" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "+4 bars, extend Warm Rhodes to 8 bars" }),
    ).toBeDisabled();
  });

  it("shows +4 extend button on 4-bar tracks, 8B badge on 8-bar tracks, and ghosted repeat in 8-bar display", () => {
    const props = makeProps({ displayBars: 8 });
    const { rerender } = render(<ChannelRow {...props} />);

    const extendBtn = screen.getByRole("button", { name: "+4 bars, extend Warm Rhodes to 8 bars" });
    expect(extendBtn).toHaveTextContent("+4");
    fireEvent.click(extendBtn);
    expect(props.onExtend).toHaveBeenCalledWith(props.track);
    expect(props.onSelect).not.toHaveBeenCalled();

    expect(screen.getByTestId("loop-repeat-overlay")).toBeInTheDocument();
    expect(
      screen.getByRole("img", { name: "4-bar loop repeated across 8 bars with 2 notes" }),
    ).toBeInTheDocument();

    rerender(<ChannelRow {...props} track={makeTrack({ bars: 8 })} displayBars={8} />);
    expect(
      screen.queryByRole("button", { name: "+4 bars, extend Warm Rhodes to 8 bars" }),
    ).not.toBeInTheDocument();
    const eightBarBadge = screen.getByTitle("8-bar track");
    expect(eightBarBadge).not.toHaveAttribute("aria-label");
    expect(eightBarBadge).toHaveTextContent("8B");
    expect(screen.getByText("8-bar track")).toHaveClass("sr-only");
    expect(screen.queryByTestId("loop-repeat-overlay")).not.toBeInTheDocument();
    expect(
      screen.getByRole("img", { name: "8-bar piano roll preview with 2 notes" }),
    ).toBeInTheDocument();
  });

  it("opens piano roll via edit button or double-clicking NoteStrip and respects isBusy", () => {
    const onEditNotes = vi.fn();
    const props = makeProps({ onEditNotes, isEditingNotes: true });
    const { rerender } = render(<ChannelRow {...props} />);

    const editBtn = screen.getByRole("button", { name: "Edit notes for Warm Rhodes" });
    expect(editBtn).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(editBtn);
    expect(onEditNotes).toHaveBeenCalledWith("track-1");
    expect(props.onSelect).not.toHaveBeenCalled();

    const strip = screen.getByLabelText("4-bar piano roll preview with 2 notes");
    fireEvent.doubleClick(strip);
    expect(onEditNotes).toHaveBeenCalledTimes(2);
    expect(props.onSelect).not.toHaveBeenCalled();

    rerender(<ChannelRow {...props} isBusy={true} />);
    expect(screen.getByRole("button", { name: "Edit notes for Warm Rhodes" })).toBeDisabled();
    fireEvent.doubleClick(strip);
    expect(onEditNotes).toHaveBeenCalledTimes(2);
  });

  it("dims LED and note strip when silenced by another soloed track (isAudible=false)", () => {
    const props = makeProps({ isAudible: false });
    render(<ChannelRow {...props} />);

    const led = screen.getByLabelText("Mute Warm Rhodes");
    expect(led).toHaveAttribute("data-solo-dimmed", "true");
    expect(led).toHaveAttribute("title", "Muted by solo on another track");

    const stripWrapper = screen
      .getByLabelText("4-bar piano roll preview with 2 notes")
      .parentElement?.parentElement;
    expect(stripWrapper).toHaveClass("opacity-50");
  });

  it("supports inline track rename via keyboard button or double-click with Enter commit and Escape cancel", () => {
    const onRename = vi.fn();
    const props = makeProps({ onRename });
    const { rerender } = render(<ChannelRow {...props} />);

    const renameBtn = screen.getByRole("button", { name: "Rename Warm Rhodes" });
    expect(renameBtn).toHaveClass(
      "mc-hit-target",
      "h-6",
      "w-6",
      "absolute",
      "right-0",
      "opacity-0",
      "bg-[var(--mc-row)]",
      "group-hover:bg-[var(--mc-row-hover)]",
      "group-hover:opacity-100",
      "group-focus-within/title:opacity-100",
      "focus-visible:opacity-100",
    );
    expect(renameBtn.parentElement).toHaveClass("relative");

    rerender(<ChannelRow {...props} isSelected />);
    expect(screen.getByRole("button", { name: "Rename Warm Rhodes" })).toHaveClass(
      "bg-[var(--mc-row-selected)]",
    );

    const focusedRenameBtn = screen.getByRole("button", { name: "Rename Warm Rhodes" });
    focusedRenameBtn.focus();
    expect(focusedRenameBtn).toHaveFocus();
    fireEvent.click(focusedRenameBtn);
    expect(props.onSelect).not.toHaveBeenCalled();

    const input = screen.getByRole("textbox", { name: "Rename Warm Rhodes" });
    fireEvent.change(input, { target: { value: "  Midnight Rhodes  " } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onRename).not.toHaveBeenCalled();

    fireEvent.doubleClick(screen.getByText("Warm Rhodes"));
    const inputAgain = screen.getByRole("textbox", { name: "Rename Warm Rhodes" });
    fireEvent.change(inputAgain, { target: { value: "   " } });
    fireEvent.blur(inputAgain);
    expect(onRename).not.toHaveBeenCalled();

    fireEvent.doubleClick(screen.getByText("Warm Rhodes"));
    const inputThird = screen.getByRole("textbox", { name: "Rename Warm Rhodes" });
    fireEvent.change(inputThird, { target: { value: "  Midnight Rhodes  " } });
    fireEvent.keyDown(inputThird, { key: "Enter" });
    expect(onRename).toHaveBeenCalledWith("track-1", "Midnight Rhodes");
  });

  it("renders inline instrument swap select and duplicate track button without selecting row", () => {
    const padInstrument: InstrumentOption = {
      id: "pad_2_warm",
      label: "Warm Pad",
      category: "Synth",
      gm_program: 89,
      soundfont_name: "GeneralUser",
      octave_range: "2-6",
      role_hint: "",
    };
    const onChangeInstrument = vi.fn();
    const onDuplicate = vi.fn();
    const props = makeProps({
      instruments: [INSTRUMENT, padInstrument],
      onChangeInstrument,
      onDuplicate,
    });
    const { rerender } = render(<ChannelRow {...props} />);

    const instSelect = screen.getByLabelText("Instrument for Warm Rhodes");
    expect(instSelect).toHaveValue("electric_piano_1");
    fireEvent.click(instSelect);
    fireEvent.change(instSelect, { target: { value: "pad_2_warm" } });
    expect(onChangeInstrument).toHaveBeenCalledWith("track-1", "pad_2_warm");
    expect(props.onSelect).not.toHaveBeenCalled();

    const dupBtn = screen.getByRole("button", { name: "Duplicate Warm Rhodes" });
    fireEvent.click(dupBtn);
    expect(onDuplicate).toHaveBeenCalledWith("track-1");
    expect(props.onSelect).not.toHaveBeenCalled();

    rerender(<ChannelRow {...props} isBusy={true} />);
    expect(screen.getByLabelText("Instrument for Warm Rhodes")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Duplicate Warm Rhodes" })).toBeDisabled();
  });

  it("updates NoteStrip playhead overlay directly via playheadStore transform and supports static currentBeat", () => {
    const playheadStore = createPlayheadStore(4);
    const props = makeProps({ isPlaying: true, currentBeat: undefined, playheadStore });
    const { unmount } = render(<ChannelRow {...props} />);

    const playhead = screen.getByTestId("note-strip-playhead");
    expect(playhead.style.transform).toBe("translateX(25%)");

    playheadStore.setBeat(8);
    expect(playhead.style.transform).toBe("translateX(50%)");

    unmount();

    const staticProps = makeProps({ isPlaying: true, currentBeat: 12 });
    const { rerender: rerenderStatic } = render(<ChannelRow {...staticProps} />);
    expect(screen.getByTestId("note-strip-playhead").style.transform).toBe("translateX(75%)");

    // Re-check Memo fallback doesn't leave stale static playhead when beat updates
    rerenderStatic(<ChannelRow {...staticProps} currentBeat={4} />);
    expect(screen.getByTestId("note-strip-playhead").style.transform).toBe("translateX(25%)");
  });

  it("ignores invalid and out-of-range locked_bars indices on 4-bar tracks", () => {
    const props = makeProps({
      track: makeTrack({ bars: 4, locked_bars: [0, 5] }),
      onToggleBarLock: vi.fn(),
    });
    render(<ChannelRow {...props} />);

    expect(screen.getByRole("button", { name: "Regenerate Warm Rhodes" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Unlock Bar 1 of Warm Rhodes" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.queryByRole("button", { name: "Unlock Bar 6 of Warm Rhodes" })).not.toBeInTheDocument();

    render(
      <ChannelRow
        {...makeProps({
          track: makeTrack({ id: "t-invalid", bars: 4, locked_bars: [0, 1, 2, 5] }),
          onToggleBarLock: vi.fn(),
        })}
      />,
    );
    expect(screen.getAllByRole("button", { name: "Regenerate Warm Rhodes" })[1]).toBeEnabled();
  });

  it("renders Cancel button in busy overlay and pending spinner on single-track MIDI export", () => {
    const onCancelBusy = vi.fn();
    const props = makeProps({ isBusy: true, onCancelBusy, isExportingMidi: true });
    render(<ChannelRow {...props} />);

    const cancelBtn = screen.getByRole("button", { name: "Cancel Warm Rhodes" });
    fireEvent.click(cancelBtn);
    expect(onCancelBusy).toHaveBeenCalledWith("track-1");
    expect(props.onSelect).not.toHaveBeenCalled();

    const downloadBtn = screen.getByRole("button", { name: "Download MIDI for Warm Rhodes" });
    expect(downloadBtn).toBeDisabled();
    expect(downloadBtn).toHaveAttribute("aria-busy", "true");
    expect(downloadBtn.querySelector("svg")).toHaveClass("animate-spin");
  });

  it("supports stacked metadata layout, hover pencil rename, and Edit Notes cues", () => {
    const onRename = vi.fn();
    const onEditNotes = vi.fn();
    const props = makeProps({ onRename, onEditNotes });
    const { rerender } = render(<ChannelRow {...props} />);

    const muteBtn = screen.getByRole("button", { name: "Mute Warm Rhodes" });
    expect(muteBtn.tagName).toBe("BUTTON");
    expect(muteBtn).toHaveAttribute("aria-pressed", "false");
    expect(muteBtn).toHaveClass("h-6", "w-6");

    const editCue = screen.getByRole("button", { name: "Edit Notes, open Piano Roll for Warm Rhodes" });
    expect(editCue).toHaveTextContent("Edit Notes");
    fireEvent.click(editCue);
    expect(onEditNotes).toHaveBeenCalledWith("track-1");
    expect(props.onSelect).not.toHaveBeenCalled();

    const renameBtn = screen.getByRole("button", { name: "Rename Warm Rhodes" });
    fireEvent.click(renameBtn);
    expect(props.onSelect).not.toHaveBeenCalled();

    const renameInput = screen.getByLabelText("Rename Warm Rhodes");
    fireEvent.change(renameInput, { target: { value: "Velvet Rhodes" } });
    fireEvent.keyDown(renameInput, { key: "Enter" });
    expect(onRename).toHaveBeenCalledWith("track-1", "Velvet Rhodes");

    rerender(<ChannelRow {...props} isBusy={true} />);
    expect(screen.getByRole("button", { name: "Rename Warm Rhodes" })).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Edit Notes, open Piano Roll for Warm Rhodes" }),
    ).not.toBeInTheDocument();
  });

  it("uses stacked card layout classes below lg while preserving 3-column desktop classes at lg+", () => {
    const { container } = render(<ChannelRow {...makeProps()} />);

    const row = container.firstElementChild;
    expect(row).toHaveClass("flex-col", "lg:flex-row", "lg:items-center");

    const stripWrapper = screen
      .getByLabelText("4-bar piano roll preview with 2 notes")
      .parentElement?.parentElement;
    expect(stripWrapper).toHaveClass("w-full", "min-w-0", "lg:w-auto", "lg:flex-1");

    const extendBtn = screen.getByRole("button", {
      name: "+4 bars, extend Warm Rhodes to 8 bars",
    });
    const bottomBar = extendBtn.parentElement?.parentElement?.parentElement;
    expect(bottomBar).toHaveClass("w-full", "justify-between", "lg:w-[18.125rem]", "lg:justify-end");
  });

  it("restores focus to track row trigger on inline rename Enter and Escape without stealing focus on blur to another control", () => {
    const onRename = vi.fn();
    render(<ChannelRow {...makeProps({ onRename })} />);

    // Open via Rename button -> Escape returns focus to Rename button
    fireEvent.click(screen.getByRole("button", { name: "Rename Warm Rhodes" }));
    const renameInput = screen.getByRole("textbox", { name: "Rename Warm Rhodes" });
    expect(renameInput).toHaveFocus();
    fireEvent.keyDown(renameInput, { key: "Escape" });
    expect(screen.getByRole("button", { name: "Rename Warm Rhodes" })).toHaveFocus();

    // Open via double-click on Select button -> Enter returns focus to Select button
    fireEvent.doubleClick(screen.getByRole("button", { name: "Select Warm Rhodes" }));
    const selectInput = screen.getByRole("textbox", { name: "Rename Warm Rhodes" });
    fireEvent.change(selectInput, { target: { value: "Midnight Rhodes" } });
    fireEvent.keyDown(selectInput, { key: "Enter" });
    expect(onRename).toHaveBeenCalledWith("track-1", "Midnight Rhodes");
    expect(screen.getByRole("button", { name: "Select Warm Rhodes" })).toHaveFocus();

    // Blurring by focusing another control keeps focus on that clicked control
    fireEvent.click(screen.getByRole("button", { name: "Rename Warm Rhodes" }));
    const blurInput = screen.getByRole("textbox", { name: "Rename Warm Rhodes" });
    const muteBtn = screen.getByRole("button", { name: "Mute Warm Rhodes" });
    muteBtn.focus();
    fireEvent.blur(blurInput, { relatedTarget: muteBtn });
    expect(muteBtn).toHaveFocus();
  });

  it("supports drag handle keyboard reorder, Move Up/Down buttons, and disables controls when busy, renaming, or single-track", () => {
    const onMoveTrack = vi.fn();
    const onRename = vi.fn();
    const { rerender } = render(
      <ChannelRow
        {...makeProps({
          index: 1,
          totalTracks: 3,
          canReorder: true,
          canMoveUp: true,
          canMoveDown: true,
          onMoveTrack,
          onRename,
        })}
      />,
    );
    const handle = screen.getByRole("button", { name: "Reorder Warm Rhodes, position 2 of 3" });
    const upBtn = screen.getByRole("button", { name: "Move Warm Rhodes up" });
    const downBtn = screen.getByRole("button", { name: "Move Warm Rhodes down" });

    expect(handle).toBeEnabled();
    expect(handle).toHaveAttribute("draggable", "true");
    expect(upBtn).toBeEnabled();
    expect(downBtn).toBeEnabled();

    fireEvent.click(upBtn);
    expect(onMoveTrack).toHaveBeenLastCalledWith("track-1", -1, "up");

    fireEvent.click(downBtn);
    expect(onMoveTrack).toHaveBeenLastCalledWith("track-1", 1, "down");

    fireEvent.keyDown(handle, { key: "ArrowUp" });
    expect(onMoveTrack).toHaveBeenLastCalledWith("track-1", -1, "handle");

    fireEvent.keyDown(handle, { key: "ArrowDown", altKey: true });
    expect(onMoveTrack).toHaveBeenLastCalledWith("track-1", 1, "handle");

    // Disable all reorder controls while renaming
    fireEvent.click(screen.getByRole("button", { name: "Rename Warm Rhodes" }));
    expect(handle).toBeDisabled();
    expect(upBtn).toBeDisabled();
    expect(downBtn).toBeDisabled();
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Rename Warm Rhodes" }), {
      key: "Escape",
    });

    // Boundary and busy disabled states
    rerender(
      <ChannelRow
        {...makeProps({
          index: 0,
          totalTracks: 3,
          canReorder: true,
          canMoveUp: false,
          canMoveDown: true,
          onMoveTrack,
        })}
      />,
    );
    expect(screen.getByRole("button", { name: "Move Warm Rhodes up" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move Warm Rhodes down" })).toBeEnabled();

    rerender(
      <ChannelRow
        {...makeProps({
          index: 0,
          totalTracks: 1,
          canReorder: false,
          canMoveUp: false,
          canMoveDown: false,
          onMoveTrack,
        })}
      />,
    );
    expect(screen.getByRole("button", { name: "Reorder Warm Rhodes" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move Warm Rhodes up" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move Warm Rhodes down" })).toBeDisabled();

    rerender(
      <ChannelRow
        {...makeProps({
          index: 1,
          totalTracks: 3,
          isBusy: true,
          canReorder: true,
          canMoveUp: true,
          canMoveDown: true,
          onMoveTrack,
        })}
      />,
    );
    expect(screen.getByRole("button", { name: "Reorder Warm Rhodes, position 2 of 3" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move Warm Rhodes up" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move Warm Rhodes down" })).toBeDisabled();
  });

  it("exposes accessible PanKnob and TrackFxPopover controls with keyboard nav, double-click reset, and Reset FX", () => {
    const onPanChange = vi.fn();
    const onReverbSendChange = vi.fn();
    const onEqLowChange = vi.fn();
    const onEqHighChange = vi.fn();

    render(
      <ChannelRow
        {...makeProps({
          track: makeTrack({
            id: "track-1",
            name: "Warm Rhodes",
            pan: 0.4,
            reverb_send: 0.35,
            eq_low_db: -3,
            eq_high_db: 4,
          }),
          onPanChange,
          onReverbSendChange,
          onEqLowChange,
          onEqHighChange,
        })}
      />,
    );

    const panSlider = screen.getByRole("slider", { name: "Pan for Warm Rhodes" });
    expect(panSlider).toHaveAttribute("aria-valuenow", "40");
    expect(panSlider).toHaveAttribute("aria-valuetext", "40% Right");
    expect(panSlider).not.toHaveAttribute("aria-haspopup");
    expect(panSlider).not.toHaveAttribute("aria-expanded");

    fireEvent.keyDown(panSlider, { key: "ArrowRight" });
    expect(onPanChange).toHaveBeenCalledWith("track-1", 0.41);

    fireEvent.doubleClick(panSlider);
    expect(onPanChange).toHaveBeenLastCalledWith("track-1", 0);

    // Open PanKnob popover and verify 24px target sizing and label-in-name
    fireEvent.click(panSlider);
    const panDialog = screen.getByRole("dialog", { name: "Pan for Warm Rhodes" });
    const centerBtn = screen.getByRole("button", { name: "Center, reset Pan for Warm Rhodes" });
    const panRange = screen.getByRole("slider", { name: "Pan for Warm Rhodes slider" });
    const panLeftBtn = screen.getByRole("button", { name: "Pan left Pan for Warm Rhodes" });
    const panRightBtn = screen.getByRole("button", { name: "Pan right Pan for Warm Rhodes" });
    expect(centerBtn).toHaveClass("mc-hit-target", "min-h-6");
    expect(panRange).toHaveClass("mc-hit-target", "h-6");
    expect(panLeftBtn).toHaveClass("mc-hit-target", "h-6");
    expect(panRightBtn).toHaveClass("mc-hit-target", "h-6");
    fireEvent.keyDown(panDialog, { key: "Escape" });

    // Open TrackFxPopover
    const fxBtn = screen.getByRole("button", { name: /FX for Warm Rhodes/i });
    expect(fxBtn).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(fxBtn);
    expect(fxBtn).toHaveAttribute("aria-expanded", "true");

    const reverbInput = screen.getByRole("slider", { name: "Reverb Send for Warm Rhodes" });
    const lowEqInput = screen.getByRole("slider", { name: "Low EQ (250 Hz) for Warm Rhodes" });
    const highEqInput = screen.getByRole("slider", { name: "High EQ (4 kHz) for Warm Rhodes" });
    const resetFxBtn = screen.getByRole("button", { name: "Reset, FX for Warm Rhodes" });

    expect(reverbInput).toHaveClass("mc-hit-target", "h-6");
    expect(lowEqInput).toHaveClass("mc-hit-target", "h-6");
    expect(highEqInput).toHaveClass("mc-hit-target", "h-6");
    expect(resetFxBtn).toHaveClass("mc-hit-target", "min-h-6");

    fireEvent.change(reverbInput, { target: { value: "60" } });
    expect(onReverbSendChange).toHaveBeenCalledWith("track-1", 0.6);

    fireEvent.change(lowEqInput, { target: { value: "5" } });
    expect(onEqLowChange).toHaveBeenCalledWith("track-1", 5);

    fireEvent.change(highEqInput, { target: { value: "-2" } });
    expect(onEqHighChange).toHaveBeenCalledWith("track-1", -2);

    fireEvent.doubleClick(lowEqInput);
    expect(onEqLowChange).toHaveBeenLastCalledWith("track-1", 0);

    fireEvent.click(resetFxBtn);
    expect(onReverbSendChange).toHaveBeenLastCalledWith("track-1", 0);
    expect(onEqLowChange).toHaveBeenLastCalledWith("track-1", 0);
    expect(onEqHighChange).toHaveBeenLastCalledWith("track-1", 0);
  });
});
