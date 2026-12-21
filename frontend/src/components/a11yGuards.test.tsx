import { fireEvent, render, screen } from "@testing-library/react";
import axe from "axe-core";
import { describe, expect, it, vi } from "vitest";
import {
  MOCK_GENRES,
  MOCK_INSTRUMENT_MAP,
  MOCK_INSTRUMENTS,
  MODE_LABELS,
  makeSettings,
  makeTrack,
} from "../test/fixtures";
import { ChannelRow } from "./ChannelRow";
import { ComposerDock } from "./ComposerDock";
import { PianoRoll } from "./PianoRoll";
import { Toolbar } from "./Toolbar";
import { VolumeKnob } from "./VolumeKnob";

const GUARDED_AXE_RULES = [
  "aria-allowed-attr",
  "aria-valid-attr",
  "aria-valid-attr-value",
  "button-name",
  "label-content-name-mismatch",
];

async function expectNoA11yViolations(root: HTMLElement) {
  const results = await axe.run(root, {
    runOnly: {
      type: "rule",
      values: GUARDED_AXE_RULES,
    },
  });
  expect(results.violations).toEqual([]);
}

describe("Accessibility guards (axe-core)", () => {
  it("VolumeKnob passes axe ARIA checks when closed and when popover is open", async () => {
    const { container } = render(
      <VolumeKnob volume={0.75} label="Warm Rhodes volume" onVolumeChange={vi.fn()} />,
    );

    const slider = screen.getByRole("slider", { name: "Warm Rhodes volume" });
    expect(slider).not.toHaveAttribute("aria-expanded");
    await expectNoA11yViolations(container);

    fireEvent.keyDown(slider, { key: "Enter" });
    expect(screen.getByRole("dialog", { name: "Warm Rhodes volume controls" })).toBeInTheDocument();
    await expectNoA11yViolations(document.body);
  });

  it("Toolbar Rec and Keys buttons pass axe checks and start accessible names with visible labels", async () => {
    const { container, rerender } = render(
      <Toolbar
        settings={makeSettings()}
        keyRoots={["C", "A"]}
        keyModes={["major", "minor"]}
        modeLabels={MODE_LABELS}
        genres={MOCK_GENRES}
        isPlaying={false}
        isLoadingAudio={false}
        currentBeat={0}
        drumsEnabled={true}
        drumVariation="A"
        drumVolume={0.75}
        hasTracks={true}
        isRecordArmed={false}
        isRecording={false}
        musicalTypingEnabled={false}
        typingOctave={4}
        onTogglePlay={vi.fn()}
        onToggleRecordArm={vi.fn()}
        onToggleMusicalTyping={vi.fn()}
        onShiftTypingOctave={vi.fn()}
        onUpdateSettings={vi.fn()}
        onSelectGenre={vi.fn()}
        onToggleDrums={vi.fn()}
        onChangeDrumVariation={vi.fn()}
        onChangeDrumVolume={vi.fn()}
        onExportFullMidi={vi.fn()}
        onConfirmResetLoop={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Rec, arm record" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Keys, musical typing" })).toBeInTheDocument();
    await expectNoA11yViolations(container);

    rerender(
      <Toolbar
        settings={makeSettings()}
        keyRoots={["C", "A"]}
        keyModes={["major", "minor"]}
        modeLabels={MODE_LABELS}
        genres={MOCK_GENRES}
        isPlaying={true}
        isLoadingAudio={false}
        currentBeat={0}
        drumsEnabled={true}
        drumVariation="A"
        drumVolume={0.75}
        hasTracks={true}
        isRecordArmed={true}
        isRecording={true}
        musicalTypingEnabled={true}
        typingOctave={4}
        onTogglePlay={vi.fn()}
        onToggleRecordArm={vi.fn()}
        onToggleMusicalTyping={vi.fn()}
        onShiftTypingOctave={vi.fn()}
        onUpdateSettings={vi.fn()}
        onSelectGenre={vi.fn()}
        onToggleDrums={vi.fn()}
        onChangeDrumVariation={vi.fn()}
        onChangeDrumVolume={vi.fn()}
        onExportFullMidi={vi.fn()}
        onConfirmResetLoop={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Rec, recording armed (active)" }),
    ).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it("PianoRoll toolbar toggles and Bar seek buttons pass axe checks including dynamic Keys C4 and Bar N chord", async () => {
    const track = makeTrack({
      id: "t1",
      notes: [{ midi: 60, pitch: "C4", start_beat: 0, duration_beats: 1, velocity: 90 }],
    });

    const { container } = render(
      <PianoRoll
        track={track}
        tracks={[track]}
        trackIndex={0}
        instrument={MOCK_INSTRUMENT_MAP[track.instrument_id]}
        instrumentById={(id) => MOCK_INSTRUMENT_MAP[id]}
        keyRoot="A"
        keyMode="minor"
        chords={["Am7", "Dm7", "G7", "Cmaj7"]}
        canUndo={false}
        isBusy={false}
        isPlaying={false}
        currentBeat={0}
        isExpanded={true}
        isDialogOpen={false}
        isRecordArmed={false}
        isRecording={false}
        musicalTypingEnabled={true}
        typingOctave={4}
        onCommitNotes={vi.fn()}
        onUndo={vi.fn()}
        onPreviewNote={vi.fn()}
        onSelectEditTrack={vi.fn()}
        onToggleExpanded={vi.fn()}
        onClose={vi.fn()}
        onSeekToBeat={vi.fn()}
        onToggleRecordArm={vi.fn()}
        onToggleMusicalTyping={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Vel, velocity lane" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Rec, arm track recording" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Keys C4, toggle musical typing" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Bar 1 Am7, play from this bar" }),
    ).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it("ChannelRow Edit Notes button, reorder controls, and VolumeKnob pass axe checks", async () => {
    const track = makeTrack({ name: "Warm Rhodes" });
    const { container } = render(
      <ChannelRow
        track={track}
        displayBars={4}
        index={1}
        totalTracks={3}
        instrument={MOCK_INSTRUMENTS[0]}
        canUndo={false}
        isBusy={false}
        isSelected={false}
        isPlaying={false}
        currentBeat={0}
        canReorder={true}
        canMoveUp={true}
        canMoveDown={true}
        onToggleMute={vi.fn()}
        onToggleSolo={vi.fn()}
        onVolumeChange={vi.fn()}
        onUndo={vi.fn()}
        onDelete={vi.fn()}
        onDownloadMidi={vi.fn()}
        onSelect={vi.fn()}
        onShiftOctave={vi.fn()}
        onRegenerate={vi.fn()}
        onExtend={vi.fn()}
        onEditNotes={vi.fn()}
        onMoveTrack={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Edit Notes, open Piano Roll for Warm Rhodes" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Reorder Warm Rhodes, position 2 of 3" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Move Warm Rhodes up" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Move Warm Rhodes down" })).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it("ComposerDock Esc button passes axe checks in refine mode", async () => {
    const track = makeTrack({ name: "Warm Rhodes" });
    const { container } = render(
      <ComposerDock
        loopBars={4}
        instruments={MOCK_INSTRUMENTS}
        references={[]}
        selectedReferenceId="auto"
        selectedTrack={track}
        selectedInstrument={MOCK_INSTRUMENTS[0]}
        isGenerating={false}
        isUploadingRef={false}
        isRefiningSelected={false}
        onSelectReferenceId={vi.fn()}
        onUploadReference={vi.fn(async () => {})}
        onGenerate={vi.fn(async () => {})}
        onRefine={vi.fn(async () => true)}
        onClearSelection={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Esc, deselect track" })).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });
});
