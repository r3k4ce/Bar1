import { fireEvent, render, screen } from "@testing-library/react";
import axe from "axe-core";
import { describe, expect, it, vi } from "vitest";
import { TRACK_ACCENT_PALETTE } from "../music/pianoRollOps";
import {
  MOCK_GENRES,
  MOCK_INSTRUMENT_MAP,
  MOCK_INSTRUMENTS,
  MODE_LABELS,
  makeSettings,
  makeTrack,
} from "../test/fixtures";
import { ArrangementsDialog } from "./ArrangementsDialog";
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
    expect(slider).not.toHaveAttribute("aria-haspopup");
    expect(slider).toHaveAttribute("aria-keyshortcuts", "Enter Space");
    expect(slider).toHaveAttribute("aria-describedby");
    await expectNoA11yViolations(container);

    fireEvent.keyDown(slider, { key: "Enter" });
    const dialog = screen.getByRole("dialog", { name: "Warm Rhodes volume" });
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveAttribute("aria-labelledby");
    expect(slider).not.toHaveAttribute("aria-expanded");
    expect(slider).not.toHaveAttribute("aria-haspopup");

    const rangeInput = screen.getByRole("slider", { name: "Warm Rhodes volume slider" });
    expect(rangeInput.id).toBeTruthy();
    expect(document.querySelector(`label[for="${rangeInput.id}"]`)).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "Reset, Warm Rhodes volume" }),
    ).toBeInTheDocument();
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
    const panSlider = screen.getByRole("slider", { name: "Pan for Warm Rhodes" });
    expect(panSlider).toBeInTheDocument();
    expect(panSlider).not.toHaveAttribute("aria-haspopup");
    expect(panSlider).not.toHaveAttribute("aria-expanded");
    expect(panSlider).toHaveAttribute("aria-keyshortcuts", "Enter Space");
    expect(panSlider).toHaveAttribute("aria-describedby");
    await expectNoA11yViolations(container);

    // Open PanKnob popover and verify ARIA semantics, programmatic label, Center label-in-name, and axe rules
    fireEvent.keyDown(panSlider, { key: "Enter" });
    const panDialog = screen.getByRole("dialog", { name: "Pan for Warm Rhodes" });
    expect(panDialog).toBeInTheDocument();
    expect(panDialog).toHaveAttribute("aria-labelledby");
    expect(panSlider).not.toHaveAttribute("aria-haspopup");
    expect(panSlider).not.toHaveAttribute("aria-expanded");
    const panRange = screen.getByRole("slider", { name: "Pan for Warm Rhodes slider" });
    expect(panRange.id).toBeTruthy();
    expect(document.querySelector(`label[for="${panRange.id}"]`)).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "Center, reset Pan for Warm Rhodes" }),
    ).toBeInTheDocument();
    await expectNoA11yViolations(document.body);
    fireEvent.keyDown(panDialog, { key: "Escape" });

    // Also open TrackFxPopover and verify portal dialog, programmatic labels, and axe checks
    const fxButton = screen.getByRole("button", { name: /FX for Warm Rhodes/i });
    fireEvent.click(fxButton);
    const fxDialog = screen.getByRole("dialog", { name: "FX · Warm Rhodes" });
    expect(fxDialog).toBeInTheDocument();
    expect(fxDialog).toHaveAttribute("aria-labelledby");

    const reverbSlider = screen.getByRole("slider", { name: "Reverb Send for Warm Rhodes" });
    const lowEqSlider = screen.getByRole("slider", { name: "Low EQ (250 Hz) for Warm Rhodes" });
    const highEqSlider = screen.getByRole("slider", { name: "High EQ (4 kHz) for Warm Rhodes" });
    for (const input of [reverbSlider, lowEqSlider, highEqSlider]) {
      expect(input.id).toBeTruthy();
      expect(document.querySelector(`label[for="${input.id}"]`)).not.toBeNull();
    }
    expect(screen.getByRole("button", { name: "Reset, FX for Warm Rhodes" })).toBeInTheDocument();
    await expectNoA11yViolations(document.body);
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

  it("maintains >= 6.34:1 contrast for #111214 pitch labels across all TRACK_ACCENT_PALETTE colors", () => {
    const relativeLuminance = (hex: string): number => {
      const channels = [0, 2, 4].map((offset) => {
        const srgb = Number.parseInt(hex.slice(1 + offset, 3 + offset), 16) / 255;
        return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
    };

    const contrastRatio = (fg: string, bg: string): number => {
      const l1 = Math.max(relativeLuminance(fg), relativeLuminance(bg));
      const l2 = Math.min(relativeLuminance(fg), relativeLuminance(bg));
      return (l1 + 0.05) / (l2 + 0.05);
    };

    for (const accent of TRACK_ACCENT_PALETTE) {
      expect(Number(contrastRatio("#111214", accent).toFixed(2))).toBeGreaterThanOrEqual(6.34);
    }
  });

  it("applies semantic danger tokens to destructive confirmation and active recording buttons", () => {
    const assertDangerTokens = (button: HTMLElement) => {
      expect(button.className).toContain("bg-[var(--mc-danger-bg)]");
      expect(button.className).toContain("hover:bg-[var(--mc-danger-bg-hover)]");
      expect(button.className).toContain("border-[var(--mc-danger-border)]");
      expect(button.className).toContain("text-[var(--mc-danger-text)]");
      expect(button.className).not.toContain("bg-rose-500");
      expect(button.className).not.toContain("hover:bg-rose-400");
      expect(button.className).not.toContain("hover:bg-rose-500");
    };

    const toolbarRender = render(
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

    assertDangerTokens(screen.getByRole("button", { name: "Rec, recording armed (active)" }));
    fireEvent.click(screen.getByRole("button", { name: "New Loop" }));
    assertDangerTokens(screen.getByRole("button", { name: "Clear Loop" }));
    toolbarRender.unmount();

    const arrangementsRender = render(
      <ArrangementsDialog
        openMode="library"
        arrangements={[
          {
            id: "arr-1",
            name: "Midnight Groove",
            created_at: "2026-04-01T10:00:00Z",
            updated_at: "2026-04-01T12:00:00Z",
            bpm: 112,
            key_root: "A",
            key_mode: "minor",
            bars: 4,
            genre: "Lo-Fi",
            track_count: 2,
          },
        ]}
        activeArrangementId="arr-1"
        hasTracks={true}
        isDirty={false}
        defaultSaveName="Midnight Groove"
        modeLabels={MODE_LABELS}
        isBusy={false}
        errorMessage={null}
        onClose={vi.fn()}
        onSaveNew={vi.fn(async () => true)}
        onLoad={vi.fn(async () => true)}
        onRename={vi.fn(async () => true)}
        onDelete={vi.fn(async () => true)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Delete Midnight Groove" }));
    assertDangerTokens(screen.getByRole("button", { name: "Confirm delete Midnight Groove" }));
    arrangementsRender.unmount();

    const track = makeTrack({
      id: "t1",
      notes: [{ midi: 60, pitch: "C4", start_beat: 0, duration_beats: 1, velocity: 92 }],
    });
    render(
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
        isPlaying={true}
        currentBeat={0}
        isExpanded={true}
        isDialogOpen={false}
        isRecordArmed={true}
        isRecording={true}
        musicalTypingEnabled={false}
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

    assertDangerTokens(screen.getByRole("button", { name: "Rec, arm track recording" }));
  });

  it("renders opaque PianoRoll notes with scaled non-interactive velocity bars across velocities", async () => {
    const velocities = [1, 32, 64, 92, 127] as const;
    const track = makeTrack({
      id: "t-vel",
      notes: velocities.map((velocity, idx) => ({
        midi: 60 + idx,
        pitch: ["C4", "C#4", "D4", "D#4", "E4"][idx]!,
        start_beat: idx * 2,
        duration_beats: 1,
        velocity,
      })),
    });

    const { container } = render(
      <PianoRoll
        track={track}
        tracks={[track]}
        trackIndex={3}
        instrument={MOCK_INSTRUMENT_MAP[track.instrument_id]}
        instrumentById={(id) => MOCK_INSTRUMENT_MAP[id]}
        keyRoot="C"
        keyMode="major"
        chords={["Cmaj7", "Am7", "Dm7", "G7"]}
        canUndo={false}
        isBusy={false}
        isPlaying={false}
        currentBeat={0}
        isExpanded={true}
        isDialogOpen={false}
        onCommitNotes={vi.fn()}
        onUndo={vi.fn()}
        onPreviewNote={vi.fn()}
        onSelectEditTrack={vi.fn()}
        onToggleExpanded={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const noteEls = screen.getAllByTestId("piano-roll-note");
    const velocityBars = screen.getAllByTestId("note-velocity-bar");
    expect(noteEls).toHaveLength(velocities.length);
    expect(velocityBars).toHaveLength(velocities.length);

    velocities.forEach((velocity, idx) => {
      const noteEl = noteEls[idx]!;
      const barEl = velocityBars[idx]!;
      expect(noteEl.style.opacity).toBe("");
      expect(noteEl).toHaveAttribute("title", `${track.notes[idx]!.pitch} · vel ${velocity}`);
      expect(noteEl.getAttribute("aria-label")).toContain(`velocity ${velocity}`);
      expect(barEl).toHaveAttribute("aria-hidden", "true");
      expect(barEl.className).toContain("pointer-events-none");
      expect(barEl.className).toContain("h-[2px]");
      expect(barEl.className).toContain("bg-[#111214]/70");
      expect(Number.parseFloat(barEl.style.width)).toBeCloseTo((velocity / 127) * 100, 4);
    });

    await expectNoA11yViolations(container);
  });
});
