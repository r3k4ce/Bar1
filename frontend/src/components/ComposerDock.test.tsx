import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  InstrumentCategory,
  InstrumentOption,
  ReferenceClip,
  TrackData,
} from "../types/music";
import { ComposerDock, type ComposerDockProps } from "./ComposerDock";

afterEach(cleanup);

function makeInstrument(
  id: string,
  label: string,
  category: InstrumentCategory,
): InstrumentOption {
  return {
    id,
    label,
    category,
    gm_program: 0,
    soundfont_name: "GeneralUser",
    octave_range: "2-6",
    role_hint: "",
  };
}

const INSTRUMENTS: InstrumentOption[] = [
  makeInstrument("electric_piano_1", "Electric Piano", "Keys"),
  makeInstrument("electric_bass_finger", "Fingerstyle Bass", "Bass"),
  makeInstrument("lead_2_sawtooth", "Sawtooth Lead", "Synth"),
  makeInstrument("pad_2_warm", "Warm Pad", "Synth"),
  makeInstrument("guitar_nylon", "Nylon Guitar", "Guitar"),
];

const REFERENCES: ReferenceClip[] = [
  {
    id: "ref-1",
    name: "Neo Soul Groove",
    genre_id: "lofi_neosoul",
    key_root: "C",
    note_count: 16,
    source: "upload",
  },
  {
    id: "ref-2",
    name: "Jazz Turnaround",
    genre_id: "jazz_swing",
    key_root: "D",
    note_count: 8,
    source: "upload",
  },
];

const TRACK: TrackData = {
  id: "track-1",
  name: "Warm Rhodes",
  instrument_id: "electric_piano_1",
  prompt: "lush neo-soul chords",
  musical_summary: "Cm9 · Fm9 · G13 · A7b9",
  notes: [
    { midi: 60, pitch: "C4", start_beat: 0, duration_beats: 0.5, velocity: 96 },
    { midi: 64, pitch: "E4", start_beat: 0.5, duration_beats: 0.5, velocity: 88 },
  ],
  bars: 4,
  muted: false,
  solo: false,
  volume: 0.8,
};

const TRACK_B: TrackData = {
  ...TRACK,
  id: "track-2",
  name: "Finger Bass",
  instrument_id: "electric_bass_finger",
  musical_summary: "Root-fifth pocket",
};

function makeProps(overrides: Partial<ComposerDockProps> = {}): ComposerDockProps {
  return {
    loopBars: 4,
    instruments: INSTRUMENTS,
    references: REFERENCES,
    selectedReferenceId: "auto",
    jevEnabled: true,
    selectedTrack: null,
    isGenerating: false,
    isUploadingRef: false,
    isRefiningSelected: false,
    onSelectReferenceId: vi.fn(),
    onUploadReference: vi.fn(async () => {}),
    onGenerate: vi.fn(async () => {}),
    onRefine: vi.fn(async () => true),
    onClearSelection: vi.fn(),
    ...overrides,
  };
}

function renderDock(overrides: Partial<ComposerDockProps> = {}) {
  const props = makeProps(overrides);
  const result = render(<ComposerDock {...props} />);
  return { props, ...result };
}

describe("ComposerDock", () => {
  it("add mode: generates with instrument id and prompt; disabled without prompt", async () => {
    const { props } = renderDock();
    const generateButton = () => screen.getByRole("button", { name: "Generate Part" });

    expect(screen.getByText("AI — ADD LAYER")).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: "Auto (Jev picks from prompt)" }),
    ).toBeInTheDocument();
    expect(generateButton()).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Part Prompt"), {
      target: { value: "warm syncopated chords" },
    });
    expect(generateButton()).toBeEnabled();

    fireEvent.change(screen.getByLabelText("Instrument"), {
      target: { value: "electric_piano_1" },
    });
    fireEvent.click(generateButton());

    await waitFor(() =>
      expect(props.onGenerate).toHaveBeenCalledWith(
        "electric_piano_1",
        "warm syncopated chords",
      ),
    );
    expect(screen.getByLabelText("Part Prompt")).toHaveValue("");
  });

  it("add mode: chips populate instrument and prompt", () => {
    const { props } = renderDock();

    fireEvent.click(screen.getByRole("button", { name: "Pocket bass" }));

    expect(screen.getByLabelText("Instrument")).toHaveValue("electric_bass_finger");
    expect(screen.getByLabelText("Part Prompt")).toHaveValue(
      "Grooving fingerstyle bassline locking tightly to chord roots and octaves",
    );
    expect(screen.getByRole("button", { name: "Generate Part" })).toBeEnabled();
    expect(props.onGenerate).not.toHaveBeenCalled();
  });

  it("add mode: lists references, uploads, and selects a reference id", () => {
    const { props } = renderDock({ selectedReferenceId: "ref-1" });

    const referenceSelect = screen.getByLabelText("Reference .mid");
    expect(referenceSelect).toHaveValue("ref-1");
    expect(screen.getByRole("option", { name: "Neo Soul Groove" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Jazz Turnaround" })).toBeInTheDocument();

    fireEvent.change(referenceSelect, { target: { value: "ref-2" } });
    expect(props.onSelectReferenceId).toHaveBeenCalledWith("ref-2");

    const fileInput = screen.getByLabelText("Upload reference MIDI file") as HTMLInputElement;
    const clickSpy = vi.spyOn(fileInput, "click");
    fireEvent.click(screen.getByRole("button", { name: "Upload .mid" }));
    expect(clickSpy).toHaveBeenCalledTimes(1);

    const file = new File([new Uint8Array([77, 84, 104, 100])], "groove.mid", {
      type: "audio/midi",
    });
    fireEvent.change(fileInput, { target: { files: [file] } });

    expect(props.onUploadReference).toHaveBeenCalledWith(file);
    expect(fileInput.value).toBe("");
  });

  it("refine mode: caption, summary, note count and category render for the selected track", () => {
    renderDock({
      selectedTrack: TRACK,
      selectedInstrument: INSTRUMENTS[0],
    });

    expect(screen.getByText("AI — REFINE: Warm Rhodes")).toBeInTheDocument();
    expect(screen.queryByText("AI — ADD LAYER")).not.toBeInTheDocument();
    expect(screen.getByText("Keys")).toBeInTheDocument();
    expect(screen.getByText("2 notes")).toBeInTheDocument();
    expect(screen.getByText("Cm9 · Fm9 · G13 · A7b9")).toBeInTheDocument();
    expect(screen.getByLabelText("Refine Warm Rhodes")).toBeInTheDocument();
    expect(screen.queryByLabelText("Part Prompt")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Neo-soul chords" })).not.toBeInTheDocument();
  });

  it("refine mode: REFINE submits prompt for the selected track; back button clears selection", async () => {
    const { props } = renderDock({
      selectedTrack: TRACK,
      selectedInstrument: INSTRUMENTS[0],
    });

    const refineInput = screen.getByLabelText("Refine Warm Rhodes");
    expect(refineInput).toHaveAttribute(
      "placeholder",
      'Refine this part (e.g. "drop an octave", "syncopate bars 3-4", "softer")',
    );

    const refineButton = () => screen.getByRole("button", { name: "Refine" });
    expect(refineButton()).toBeDisabled();

    fireEvent.change(refineInput, { target: { value: "drop an octave" } });
    expect(refineButton()).toBeEnabled();
    fireEvent.click(refineButton());

    await waitFor(() =>
      expect(props.onRefine).toHaveBeenCalledWith(TRACK, "drop an octave"),
    );
    expect(screen.getByLabelText("Refine Warm Rhodes")).toHaveValue("");

    fireEvent.click(screen.getByRole("button", { name: "Back to add layer" }));
    expect(props.onClearSelection).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Back to add layer" })).toHaveTextContent(
      "＋ back to ADD LAYER",
    );
  });

  it("refine mode: keeps a separate draft per target when retargeting", () => {
    const { props, rerender } = renderDock({
      selectedTrack: TRACK,
      selectedInstrument: INSTRUMENTS[0],
    });

    fireEvent.change(screen.getByLabelText("Refine Warm Rhodes"), {
      target: { value: "draft for Rhodes" },
    });

    rerender(
      <ComposerDock
        {...props}
        selectedTrack={TRACK_B}
        selectedInstrument={INSTRUMENTS[1]}
      />,
    );

    const bassInput = screen.getByLabelText("Refine Finger Bass");
    expect(bassInput).toHaveValue("");
    fireEvent.change(bassInput, { target: { value: "draft for Bass" } });

    rerender(
      <ComposerDock
        {...props}
        selectedTrack={TRACK}
        selectedInstrument={INSTRUMENTS[0]}
      />,
    );
    expect(screen.getByLabelText("Refine Warm Rhodes")).toHaveValue("draft for Rhodes");

    rerender(
      <ComposerDock
        {...props}
        selectedTrack={TRACK_B}
        selectedInstrument={INSTRUMENTS[1]}
      />,
    );
    expect(screen.getByLabelText("Refine Finger Bass")).toHaveValue("draft for Bass");
  });

  it("refine mode: an in-flight settle does not wipe another target's draft", async () => {
    let resolveRefine!: (succeeded: boolean) => void;
    const refinePromise = new Promise<boolean>((resolve) => {
      resolveRefine = resolve;
    });
    const onRefine = vi.fn(() => refinePromise);
    const { props, rerender } = renderDock({
      selectedTrack: TRACK,
      selectedInstrument: INSTRUMENTS[0],
      onRefine,
    });

    fireEvent.change(screen.getByLabelText("Refine Warm Rhodes"), {
      target: { value: "tighten Rhodes" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Refine" }));

    rerender(
      <ComposerDock
        {...props}
        selectedTrack={TRACK_B}
        selectedInstrument={INSTRUMENTS[1]}
      />,
    );
    fireEvent.change(screen.getByLabelText("Refine Finger Bass"), {
      target: { value: "add bass slides" },
    });

    await act(async () => {
      resolveRefine(true);
      await refinePromise;
    });

    expect(screen.getByLabelText("Refine Finger Bass")).toHaveValue("add bass slides");

    rerender(
      <ComposerDock
        {...props}
        selectedTrack={TRACK}
        selectedInstrument={INSTRUMENTS[0]}
      />,
    );
    expect(screen.getByLabelText("Refine Warm Rhodes")).toHaveValue("tighten Rhodes");
  });

  it("refine mode: a failed refine keeps the prompt", async () => {
    const onRefine = vi.fn(async () => false);
    renderDock({
      selectedTrack: TRACK,
      selectedInstrument: INSTRUMENTS[0],
      onRefine,
    });

    const refineInput = screen.getByLabelText("Refine Warm Rhodes");
    fireEvent.change(refineInput, { target: { value: "still needs work" } });
    fireEvent.click(screen.getByRole("button", { name: "Refine" }));

    await waitFor(() =>
      expect(onRefine).toHaveBeenCalledWith(TRACK, "still needs work"),
    );
    expect(refineInput).toHaveValue("still needs work");
  });

  it("disables inputs while generating or refining the selected track", () => {
    const { props, rerender } = renderDock({ isGenerating: true });

    expect(screen.getByLabelText("Part Prompt")).toBeDisabled();
    expect(screen.getByLabelText("Instrument")).toBeDisabled();
    expect(screen.getByLabelText("Reference .mid")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Upload .mid" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Composing…" })).toBeDisabled();

    rerender(
      <ComposerDock
        {...props}
        isGenerating={false}
        selectedTrack={TRACK}
        selectedInstrument={INSTRUMENTS[0]}
      />,
    );

    const refineInput = screen.getByLabelText("Refine Warm Rhodes");
    const refineButton = () => screen.getByRole("button", { name: "Refine" });
    expect(refineInput).toBeEnabled();
    expect(refineButton()).toBeDisabled();

    fireEvent.change(refineInput, { target: { value: "softer" } });
    expect(refineButton()).toBeEnabled();

    rerender(
      <ComposerDock
        {...props}
        isGenerating={false}
        selectedTrack={TRACK}
        selectedInstrument={INSTRUMENTS[0]}
        isRefiningSelected
      />,
    );

    expect(screen.getByLabelText("Refine Warm Rhodes")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Refining…" })).toBeDisabled();
  });

  it("refine mode uses the selected track's own bar count for metadata and placeholder", () => {
    renderDock({
      loopBars: 4,
      selectedTrack: { ...TRACK, bars: 8 },
      selectedInstrument: INSTRUMENTS[0],
    });

    expect(screen.getByText("8 bars")).toBeInTheDocument();
    expect(screen.getByLabelText("Refine Warm Rhodes")).toHaveAttribute(
      "placeholder",
      'Refine this part (e.g. "drop an octave", "syncopate bars 5-8", "softer")',
    );
  });
});
