import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { InstrumentOption, TrackData } from "../types/music";
import { ChannelRack } from "./ChannelRack";
import { ComposerDock } from "./ComposerDock";
import {
  RACK_CHORD_ROW,
  RACK_LEFT_COL,
  RACK_RIGHT_COL,
  RACK_THREE_COL_ROW,
} from "./rackLayout";

const TEST_INSTRUMENT: InstrumentOption = {
  id: "electric_piano_1",
  label: "Electric Piano",
  category: "Keys",
  gm_program: 4,
  soundfont_name: "electric_piano_1",
  octave_range: "C2-C6",
  role_hint: "chords",
};

const TEST_TRACK: TrackData = {
  id: "track-1",
  name: "Warm Rhodes",
  instrument_id: "electric_piano_1",
  bars: 4,
  volume: 0.8,
  muted: false,
  solo: false,
  prompt: "Warm chords",
  musical_summary: "Warm 9th chords",
  notes: [{ pitch: "C4", midi: 60, start_beat: 0, duration_beats: 2, velocity: 88 }],
};

describe("responsive rack layout and reflow guardrails", () => {
  it("stacks ChannelRack chord header, Layer Bars, and ChannelRow below md while aligning at md+", () => {
    render(
      <ChannelRack
        displayBars={4}
        chords={["Am9", "Fmaj7", "Dm9", "E7b9"]}
        isSuggesting={false}
        tracks={[TEST_TRACK]}
        selectedTrackId={null}
        undoByTrackId={{}}
        refiningTrackIds={new Set()}
        isPlaying={false}
        instruments={[TEST_INSTRUMENT]}
        instrumentById={() => TEST_INSTRUMENT}
        onUpdateChordBar={vi.fn()}
        onSuggestChords={vi.fn()}
        onClearChords={vi.fn()}
        onToggleMute={vi.fn()}
        onToggleSolo={vi.fn()}
        onVolumeChange={vi.fn()}
        onShiftOctave={vi.fn()}
        onExtend={vi.fn()}
        onRegenerate={vi.fn()}
        onUndo={vi.fn()}
        onDelete={vi.fn()}
        onDownloadMidi={vi.fn()}
        onSelect={vi.fn()}
        onToggleAllTracksBarLock={vi.fn()}
      />,
    );

    const chordHeader = screen.getByText("CHORDS").closest("div")?.parentElement?.parentElement;
    expect(chordHeader?.className).toContain(RACK_CHORD_ROW);

    const trackBars = screen.getByRole("region", { name: "Track bar locks" });
    expect(trackBars.className).toContain(RACK_THREE_COL_ROW);
    expect(trackBars.children[0]?.className).toContain(RACK_LEFT_COL);
    expect(trackBars.children[0]).toHaveClass("w-full", "lg:w-[21rem]", "xl:w-[23rem]");
    expect(trackBars.children[2]?.className).toContain(RACK_RIGHT_COL);

    const row = screen.getByLabelText("Select Warm Rhodes").closest("div")?.parentElement?.parentElement?.parentElement;
    expect(row?.className).toContain(RACK_THREE_COL_ROW);
    expect(row?.children[0]?.className).toContain(RACK_LEFT_COL);
    expect(row?.children[0]).toHaveClass("w-full", "lg:w-[21rem]", "xl:w-[23rem]");
    expect(row?.children[1]?.className).toContain("overflow-x-auto");
    expect(row?.children[2]?.className).toContain(RACK_RIGHT_COL);
  });

  it("uses fluid full-width form wrappers in ComposerDock below sm", () => {
    render(
      <ComposerDock
        loopBars={4}
        instruments={[TEST_INSTRUMENT]}
        references={[]}
        selectedReferenceId="auto"
        selectedTrack={null}
        isGenerating={false}
        isUploadingRef={false}
        isRefiningSelected={false}
        onSelectReferenceId={vi.fn()}
        onUploadReference={vi.fn()}
        onGenerate={vi.fn()}
        onRefine={vi.fn()}
        onClearSelection={vi.fn()}
      />,
    );

    const instrumentWrapper = screen.getByLabelText("Instrument").closest("div");
    const referenceWrapper = screen.getByLabelText("Reference .mid").closest("div");
    const promptWrapper = screen.getByLabelText("Track Prompt").closest("div");

    expect(instrumentWrapper?.className).toContain("w-full");
    expect(instrumentWrapper?.className).toContain("min-w-0");
    expect(referenceWrapper?.className).toContain("w-full");
    expect(referenceWrapper?.className).toContain("min-w-0");
    expect(promptWrapper?.className).toContain("w-full");
    expect(promptWrapper?.className).toContain("min-w-0");
  });
});
