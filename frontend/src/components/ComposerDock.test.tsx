import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MOCK_INSTRUMENTS, makeInstrument, makeTrack } from "../test/fixtures";
import type {
  GenreOption,
  InstrumentOption,
  QuickIdea,
  ReferenceClip,
  TrackData,
} from "../types/music";
import { ComposerDock, QUICK_IDEAS, type ComposerDockProps } from "./ComposerDock";
import { LiveAnnouncerProvider } from "./LiveAnnouncer";

const INSTRUMENTS: InstrumentOption[] = [
  ...MOCK_INSTRUMENTS,
  {
    id: "guitar_nylon",
    label: "Nylon Guitar",
    category: "Guitar",
    gm_program: 24,
    soundfont_name: "GeneralUser",
    octave_range: "2-6",
    role_hint: "",
  },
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

const TRACK: TrackData = makeTrack({
  prompt: "lush neo-soul chords",
  musical_summary: "Cm9 · Fm9 · G13 · A7b9",
  notes: [
    { midi: 60, pitch: "C4", start_beat: 0, duration_beats: 0.5, velocity: 96 },
    { midi: 64, pitch: "E4", start_beat: 0.5, duration_beats: 0.5, velocity: 88 },
  ],
});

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
    const generateButton = () => screen.getByRole("button", { name: "Generate Track" });

    expect(screen.getByText("AI — ADD TRACK")).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: "Auto (from prompt)" }),
    ).toBeInTheDocument();
    expect(generateButton()).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Track Prompt"), {
      target: { value: "warm syncopated chords" },
    });
    expect(generateButton()).toBeEnabled();

    const instrumentSelect = screen.getByLabelText("Instrument");
    expect(instrumentSelect).toHaveClass("mc-select");
    fireEvent.change(instrumentSelect, {
      target: { value: "electric_piano_1" },
    });
    fireEvent.click(generateButton());

    await waitFor(() =>
      expect(props.onGenerate).toHaveBeenCalledWith(
        "electric_piano_1",
        "warm syncopated chords",
      ),
    );
    expect(screen.getByLabelText("Track Prompt")).toHaveValue("");
    expect(screen.getByLabelText("Instrument")).toHaveValue("auto");
  });

  it("add mode: preserves Track Prompt and Instrument when generation fails", async () => {
    const onGenerate = vi.fn(async () => false);
    renderDock({ onGenerate });

    fireEvent.click(screen.getByRole("button", { name: "Pocket bass" }));
    const promptInput = screen.getByLabelText("Track Prompt");
    fireEvent.change(promptInput, { target: { value: "keep this prompt on failure" } });
    fireEvent.click(screen.getByRole("button", { name: "Generate Track" }));

    await waitFor(() =>
      expect(onGenerate).toHaveBeenCalledWith(
        "electric_bass_finger",
        "keep this prompt on failure",
      ),
    );
    expect(promptInput).toHaveValue("keep this prompt on failure");
    expect(screen.getByLabelText("Instrument")).toHaveValue("electric_bass_finger");
  });

  it("add mode: chips populate instrument and prompt", () => {
    const { props } = renderDock();

    fireEvent.click(screen.getByRole("button", { name: "Pocket bass" }));

    expect(screen.getByLabelText("Instrument")).toHaveValue("electric_bass_finger");
    expect(screen.getByLabelText("Track Prompt")).toHaveValue(
      "Grooving fingerstyle bassline locking tightly to chord roots and octaves",
    );
    expect(screen.getByRole("button", { name: "Generate Track" })).toBeEnabled();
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
    expect(screen.queryByText("AI — ADD TRACK")).not.toBeInTheDocument();
    expect(screen.getByText("Keys")).toBeInTheDocument();
    expect(screen.getByText("2 notes")).toBeInTheDocument();
    expect(screen.getByText("Cm9 · Fm9 · G13 · A7b9")).toBeInTheDocument();
    expect(screen.getByLabelText("Refine Warm Rhodes")).toBeInTheDocument();
    expect(screen.queryByLabelText("Track Prompt")).not.toBeInTheDocument();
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
      'Refine this track (e.g. "drop an octave", "syncopate bars 3-4", "softer")',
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

    fireEvent.click(screen.getByRole("button", { name: "Back to add track" }));
    expect(props.onClearSelection).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Back to add track" })).toHaveTextContent(
      "＋ back to ADD TRACK",
    );

    fireEvent.click(screen.getByRole("button", { name: "Esc, deselect track" }));
    expect(props.onClearSelection).toHaveBeenCalledTimes(2);

    fireEvent.keyDown(refineInput, { key: "Escape" });
    expect(props.onClearSelection).toHaveBeenCalledTimes(3);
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

    expect(screen.getByLabelText("Track Prompt")).toBeDisabled();
    expect(screen.getByLabelText("Instrument")).toBeDisabled();
    expect(screen.getByLabelText("Reference .mid")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Upload .mid" })).toBeDisabled();
    const composingBtn = screen.getByRole("button", { name: "Composing…" });
    expect(composingBtn).toBeEnabled();
    expect(composingBtn).toHaveAttribute("aria-disabled", "true");
    expect(composingBtn).toHaveAttribute("aria-busy", "true");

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
      'Refine this track (e.g. "drop an octave", "syncopate bars 5-8", "softer")',
    );
  });

  it("hides model selectors, custom model inputs, token/cost readouts, and Jev mentions in add and refine modes", () => {
    const { props, rerender, container } = renderDock();

    expect(screen.queryByLabelText("Model")).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Custom OpenRouter model ID/i)).not.toBeInTheDocument();
    expect(container.textContent).not.toMatch(/\btok\b/i);
    expect(container.textContent).not.toMatch(/\$0/);
    expect(container.textContent).not.toMatch(/\bjev\b/i);

    rerender(
      <ComposerDock
        {...props}
        selectedTrack={TRACK}
        selectedInstrument={INSTRUMENTS[0]}
      />,
    );

    expect(screen.queryByLabelText("Model")).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Custom OpenRouter model ID/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Back to add track" })).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/\btok\b/i);
    expect(container.textContent).not.toMatch(/\$0/);
    expect(container.textContent).not.toMatch(/\bjev\b/i);
  });

  it("add mode: renders custom ideas chips instead of QUICK_IDEAS and populates instrument_id and prompt", () => {
    const customIdeas: QuickIdea[] = [
      {
        label: "Muted nylon pluck",
        instrument_id: "guitar_nylon",
        prompt: "Syncopated nylon guitar plucks on upbeats",
      },
      {
        label: "Warm pad swell",
        instrument_id: "pad_2_warm",
        prompt: "Airy sustained pad bed",
      },
    ];

    renderDock({ ideas: customIdeas });

    expect(screen.queryByRole("button", { name: QUICK_IDEAS[0].label })).not.toBeInTheDocument();
    const chip = screen.getByRole("button", { name: "Muted nylon pluck" });
    fireEvent.click(chip);

    expect(screen.getByLabelText("Instrument")).toHaveValue("guitar_nylon");
    expect(screen.getByLabelText("Track Prompt")).toHaveValue(
      "Syncopated nylon guitar plucks on upbeats",
    );
  });

  it("add mode: refresh prompt ideas button calls onRefreshIdeas and disables with spinner while suggesting", () => {
    const onRefreshIdeas = vi.fn();
    const { props, rerender } = renderDock();

    expect(
      screen.queryByRole("button", { name: "Refresh prompt ideas" }),
    ).not.toBeInTheDocument();

    rerender(<ComposerDock {...props} onRefreshIdeas={onRefreshIdeas} />);
    const refreshButton = screen.getByRole("button", { name: "Refresh prompt ideas" });
    expect(refreshButton).toBeEnabled();
    expect(refreshButton).toHaveClass("mc-hit-target", "min-h-6", "min-w-6");
    fireEvent.click(refreshButton);
    expect(onRefreshIdeas).toHaveBeenCalledTimes(1);

    rerender(<ComposerDock {...props} onRefreshIdeas={onRefreshIdeas} isSuggestingIdeas />);
    const busyButton = screen.getByRole("button", { name: "Refresh prompt ideas" });
    expect(busyButton).toBeDisabled();
    expect(busyButton.querySelector("svg")).toHaveClass("animate-spin");
  });

  it("add mode: groups uploaded and genre-labeled built-in references and maps legacy starter ids", () => {
    const genres: GenreOption[] = [
      {
        id: "lofi_neosoul",
        label: "Lo-Fi / Neo-Soul",
        description: "Warm 9ths",
        bpm_range: [72, 96],
        default_bpm: 84,
        recommended_modes: ["minor"],
        default_swing: 0.35,
        default_swing_grid: "16th",
        default_humanize: 0.018,
      },
      {
        id: "classic_trance",
        label: "Classic Trance (Dutch)",
        description: "Euphoric 138 BPM trance",
        bpm_range: [134, 142],
        default_bpm: 138,
        recommended_modes: ["minor"],
        default_swing: 0,
        default_swing_grid: "16th",
        default_humanize: 0.005,
      },
    ];
    const groupedReferences: ReferenceClip[] = [
      {
        id: "builtin-classic-trance-arp",
        name: "Starter: Classic Trance 16th Arp",
        genre_id: "classic_trance",
        key_root: "C",
        note_count: 32,
        source: "builtin",
        role: "arp",
        mode_family: "minor",
      },
      {
        id: "builtin-lofi-chords",
        name: "Starter: Neo-Soul Rhodes 9ths",
        genre_id: "lofi_neosoul",
        key_root: "C",
        note_count: 14,
        source: "builtin",
        role: "chords",
        mode_family: "minor",
      },
      {
        id: "up-1",
        name: "User Arp Sketch",
        genre_id: "classic_trance",
        key_root: "A",
        note_count: 16,
        source: "upload",
        role: "arp",
        mode_family: "minor",
      },
    ];

    const { props, rerender } = renderDock({
      references: groupedReferences,
      genres,
      selectedReferenceId: "builtin-classic-trance",
    });

    const select = screen.getByLabelText("Reference .mid") as HTMLSelectElement;
    expect(screen.getByRole("option", { name: "Auto (genre + role match)" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "None (prompt only)" })).toBeInTheDocument();
    expect(select.value).toBe("builtin-classic-trance-arp");

    const optgroups = Array.from(select.querySelectorAll("optgroup"));
    expect(optgroups.map((group) => group.getAttribute("label"))).toEqual([
      "Uploaded",
      "Lo-Fi / Neo-Soul",
      "Classic Trance (Dutch)",
    ]);
    expect(
      Array.from(optgroups[0]!.querySelectorAll("option")).map((o) => o.textContent),
    ).toEqual(["User Arp Sketch"]);
    expect(
      Array.from(optgroups[1]!.querySelectorAll("option")).map((o) => o.textContent),
    ).toEqual(["Starter: Neo-Soul Rhodes 9ths"]);
    expect(
      Array.from(optgroups[2]!.querySelectorAll("option")).map((o) => o.textContent),
    ).toEqual(["Starter: Classic Trance 16th Arp"]);

    // Falls back to genre_id when genres prop is omitted and omits Uploaded when none exist.
    rerender(
      <ComposerDock
        {...props}
        genres={undefined}
        references={groupedReferences.filter((clip) => clip.source !== "upload")}
        selectedReferenceId="auto"
      />,
    );

    const fallbackGroups = Array.from(select.querySelectorAll("optgroup"));
    expect(fallbackGroups.map((group) => group.getAttribute("label"))).toEqual([
      "classic_trance",
      "lofi_neosoul",
    ]);
  });

  it("add mode: renders Instant strip without cost, passes role and selected instrument, and disables while busy", async () => {
    const onComposeInstant = vi.fn(async () => {});
    const instrumentsWithSynthBass = [
      ...INSTRUMENTS,
      makeInstrument("synth_bass_1", "Synth Bass 1", "Bass"),
    ];

    const { props, rerender } = renderDock({
      instruments: instrumentsWithSynthBass,
    });

    expect(screen.queryByText("Instant")).not.toBeInTheDocument();

    rerender(
      <ComposerDock
        {...props}
        instruments={instrumentsWithSynthBass}
        onComposeInstant={onComposeInstant}
      />,
    );

    expect(screen.getByText("Instant")).toBeInTheDocument();
    expect(screen.queryByText(/\$0/)).not.toBeInTheDocument();
    const chordsBtn = screen.getByRole("button", { name: "Chords" });
    const padBtn = screen.getByRole("button", { name: "Pad" });
    const bassBtn = screen.getByRole("button", { name: "Bass" });
    const arpBtn = screen.getByRole("button", { name: "Arp" });
    expect(chordsBtn).toBeEnabled();
    expect(padBtn).toBeEnabled();
    expect(bassBtn).toBeEnabled();
    expect(arpBtn).toBeEnabled();

    fireEvent.click(bassBtn);
    await waitFor(() => expect(onComposeInstant).toHaveBeenCalledWith("bass", null));

    fireEvent.change(screen.getByLabelText("Instrument"), {
      target: { value: "synth_bass_1" },
    });
    fireEvent.click(bassBtn);
    await waitFor(() =>
      expect(onComposeInstant).toHaveBeenLastCalledWith("bass", "synth_bass_1"),
    );

    fireEvent.click(chordsBtn);
    fireEvent.click(padBtn);
    fireEvent.click(arpBtn);
    expect(onComposeInstant).toHaveBeenCalledWith("chords", "synth_bass_1");
    expect(onComposeInstant).toHaveBeenCalledWith("pad", "synth_bass_1");
    expect(onComposeInstant).toHaveBeenCalledWith("arp", "synth_bass_1");

    rerender(
      <ComposerDock
        {...props}
        instruments={instrumentsWithSynthBass}
        onComposeInstant={onComposeInstant}
        isComposingInstant
      />,
    );
    expect(screen.getByRole("button", { name: "Chords" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Pad" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Bass" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Arp" })).toBeDisabled();

    rerender(
      <ComposerDock
        {...props}
        instruments={instrumentsWithSynthBass}
        onComposeInstant={onComposeInstant}
        isGenerating
      />,
    );
    expect(screen.getByRole("button", { name: "Bass" })).toBeDisabled();
  });

  it("refine mode: shows kept locked bars and disables refine when all bars are locked", () => {
    const onRefine = vi.fn(async () => true);
    const { props, rerender } = renderDock({
      selectedTrack: { ...TRACK, bars: 4, locked_bars: [0, 2] },
      selectedInstrument: INSTRUMENTS[0],
      onRefine,
    });

    expect(screen.getByText("Keeping locked bars 1, 3")).toBeInTheDocument();
    const input = screen.getByLabelText("Refine Warm Rhodes");
    expect(input).toBeEnabled();

    rerender(
      <ComposerDock
        {...props}
        selectedTrack={{ ...TRACK, bars: 4, locked_bars: [0, 1, 2, 3] }}
        selectedInstrument={INSTRUMENTS[0]}
      />,
    );

    expect(screen.getByText("All bars locked — unlock a bar to refine")).toBeInTheDocument();
    expect(screen.getByLabelText("Refine Warm Rhodes")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Refine" })).toBeDisabled();
  });

  it("shows Cancel buttons during active generation and refinement", () => {
    const onCancelGenerate = vi.fn();
    const onCancelRefine = vi.fn();
    const { props, rerender } = renderDock({
      isGenerating: true,
      onCancelGenerate,
      onCancelRefine,
    });

    const cancelGen = screen.getByRole("button", { name: "Cancel" });
    expect(cancelGen).toBeEnabled();
    fireEvent.click(cancelGen);
    expect(onCancelGenerate).toHaveBeenCalledTimes(1);

    rerender(
      <ComposerDock
        {...props}
        isGenerating={false}
        selectedTrack={TRACK}
        selectedInstrument={INSTRUMENTS[0]}
        isRefiningSelected
        onCancelGenerate={onCancelGenerate}
        onCancelRefine={onCancelRefine}
      />,
    );

    const cancelRefine = screen.getByRole("button", { name: "Cancel" });
    expect(cancelRefine).toBeEnabled();
    fireEvent.click(cancelRefine);
    expect(onCancelRefine).toHaveBeenCalledWith(TRACK.id);
  });

  it("local mode (apiKeyConfigured=false): promotes Instant controls, disables AI prompt/chips with tooltips, and toggles AI Setup disclosure", async () => {
    const onGenerate = vi.fn(async () => {});
    const onComposeInstant = vi.fn(async () => {});
    const onRefreshIdeas = vi.fn();

    renderDock({
      apiKeyConfigured: false,
      onGenerate,
      onComposeInstant,
      onRefreshIdeas,
    });

    expect(screen.getByText("INSTANT COMPOSER — ADD TRACK")).toBeInTheDocument();
    expect(screen.queryByText("AI — ADD TRACK")).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Auto (from genre)" })).toBeInTheDocument();

    // Setup instructions are hidden behind the expandable Local Mode · AI Setup disclosure
    expect(screen.queryByText(/OPENROUTER_API_KEY/i)).not.toBeInTheDocument();
    const setupToggle = screen.getByRole("button", { name: /Local Mode · AI Setup/i });
    expect(setupToggle).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(setupToggle);
    expect(setupToggle).toHaveAttribute("aria-expanded", "true");
    const setupRegion = screen.getByRole("region", { name: "AI setup instructions" });
    expect(setupToggle).toHaveAttribute("aria-controls", setupRegion.id);
    expect(setupRegion).toHaveTextContent(/OPENROUTER_API_KEY/);
    expect(setupRegion).toHaveTextContent(/\.env\.example/);
    expect(setupRegion).toHaveTextContent(/uvicorn/);

    const closeSetupBtn = screen.getByRole("button", { name: "Close AI setup instructions" });
    closeSetupBtn.focus();
    fireEvent.click(closeSetupBtn);
    expect(screen.queryByRole("region", { name: "AI setup instructions" })).not.toBeInTheDocument();
    expect(setupToggle).toHaveFocus();

    // Promoted Instant layer buttons work with selected instrument
    fireEvent.change(screen.getByLabelText("Instrument"), {
      target: { value: "electric_piano_1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "+ Chords" }));
    fireEvent.click(screen.getByRole("button", { name: "+ Pad" }));
    fireEvent.click(screen.getByRole("button", { name: "+ Bass" }));
    fireEvent.click(screen.getByRole("button", { name: "+ Arp" }));
    await waitFor(() => {
      expect(onComposeInstant).toHaveBeenCalledWith("chords", "electric_piano_1");
      expect(onComposeInstant).toHaveBeenCalledWith("pad", "electric_piano_1");
      expect(onComposeInstant).toHaveBeenCalledWith("bass", "electric_piano_1");
      expect(onComposeInstant).toHaveBeenCalledWith("arp", "electric_piano_1");
    });

    // AI controls and quick idea chips are disabled with a clear tooltip
    const generateBtn = screen.getByRole("button", { name: "Generate Track" });
    expect(generateBtn).toBeDisabled();
    expect(generateBtn).toHaveAttribute("title", expect.stringMatching(/OPENROUTER_API_KEY/i));

    const promptInput = screen.getByLabelText("Track Prompt");
    expect(promptInput).toBeDisabled();
    expect(promptInput).toHaveAttribute("title", expect.stringMatching(/OPENROUTER_API_KEY/i));

    const ideaChip = screen.getByRole("button", { name: "Neo-soul chords" });
    expect(ideaChip).toBeDisabled();
    expect(ideaChip).toHaveAttribute("title", expect.stringMatching(/OPENROUTER_API_KEY/i));

    const refreshButton = screen.getByRole("button", { name: "Refresh prompt ideas" });
    expect(refreshButton).toBeDisabled();
    expect(refreshButton).toHaveClass("mc-hit-target", "min-h-6", "min-w-6");

    // Even programmatic form submit must not invoke onGenerate
    fireEvent.submit(generateBtn.closest("form")!);
    expect(onGenerate).not.toHaveBeenCalled();
  });

  it("local mode (apiKeyConfigured=false): groups uploaded and genre-labeled built-in references", () => {
    const genres: GenreOption[] = [
      {
        id: "lofi_neosoul",
        label: "Lo-Fi / Neo-Soul",
        description: "Warm 9ths",
        bpm_range: [72, 96],
        default_bpm: 84,
        recommended_modes: ["minor"],
        default_swing: 0.35,
        default_swing_grid: "16th",
        default_humanize: 0.018,
      },
      {
        id: "classic_trance",
        label: "Classic Trance (Dutch)",
        description: "Euphoric 138 BPM trance",
        bpm_range: [134, 142],
        default_bpm: 138,
        recommended_modes: ["minor"],
        default_swing: 0,
        default_swing_grid: "16th",
        default_humanize: 0.005,
      },
    ];
    const groupedReferences: ReferenceClip[] = [
      {
        id: "builtin-classic-trance-arp",
        name: "Starter: Classic Trance 16th Arp",
        genre_id: "classic_trance",
        key_root: "C",
        note_count: 32,
        source: "builtin",
        role: "arp",
        mode_family: "minor",
      },
      {
        id: "builtin-lofi-chords",
        name: "Starter: Neo-Soul Rhodes 9ths",
        genre_id: "lofi_neosoul",
        key_root: "C",
        note_count: 14,
        source: "builtin",
        role: "chords",
        mode_family: "minor",
      },
      {
        id: "up-1",
        name: "User Arp Sketch",
        genre_id: "classic_trance",
        key_root: "A",
        note_count: 16,
        source: "upload",
        role: "arp",
        mode_family: "minor",
      },
    ];

    renderDock({
      apiKeyConfigured: false,
      references: groupedReferences,
      genres,
      selectedReferenceId: "builtin-classic-trance",
      onRefreshIdeas: vi.fn(),
    });

    const select = screen.getByLabelText("Reference .mid") as HTMLSelectElement;
    expect(select).toBeDisabled();
    expect(screen.getByRole("option", { name: "Reference .mid (Auto)" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "None (prompt only)" })).toBeInTheDocument();
    expect(select.value).toBe("builtin-classic-trance-arp");

    const optgroups = Array.from(select.querySelectorAll("optgroup"));
    expect(optgroups.map((group) => group.getAttribute("label"))).toEqual([
      "Uploaded",
      "Lo-Fi / Neo-Soul",
      "Classic Trance (Dutch)",
    ]);
    expect(
      Array.from(optgroups[0]!.querySelectorAll("option")).map((o) => o.textContent),
    ).toEqual(["User Arp Sketch"]);
    expect(
      Array.from(optgroups[1]!.querySelectorAll("option")).map((o) => o.textContent),
    ).toEqual(["Starter: Neo-Soul Rhodes 9ths"]);
    expect(
      Array.from(optgroups[2]!.querySelectorAll("option")).map((o) => o.textContent),
    ).toEqual(["Starter: Classic Trance 16th Arp"]);

    const refreshButton = screen.getByRole("button", { name: "Refresh prompt ideas" });
    expect(refreshButton).toBeDisabled();
    expect(refreshButton).toHaveClass("mc-hit-target", "min-h-6", "min-w-6");
  });

  it("local mode (apiKeyConfigured=false): disables Refine input and button with tooltip and guards submit", () => {
    const onRefine = vi.fn(async () => true);
    renderDock({
      apiKeyConfigured: false,
      selectedTrack: TRACK,
      selectedInstrument: INSTRUMENTS[0],
      onRefine,
    });

    const refineInput = screen.getByLabelText("Refine Warm Rhodes");
    const refineBtn = screen.getByRole("button", { name: "Refine" });
    expect(refineInput).toBeDisabled();
    expect(refineBtn).toBeDisabled();
    expect(refineBtn).toHaveAttribute("title", expect.stringMatching(/OPENROUTER_API_KEY/i));
    expect(screen.getByText(/AI refine requires an OpenRouter API key/i)).toBeInTheDocument();

    fireEvent.submit(refineBtn.closest("form")!);
    expect(onRefine).not.toHaveBeenCalled();
  });

  it("add mode: shows uploaded reference clips with delete controls only for uploads and disables while deleting", () => {
    const onDeleteReference = vi.fn(async () => {});
    const onSelectReferenceId = vi.fn();
    const mixedReferences: ReferenceClip[] = [
      {
        id: "builtin-lofi",
        name: "Starter: Neo-Soul Rhodes 9ths",
        genre_id: "lofi_neosoul",
        key_root: "C",
        note_count: 14,
        source: "builtin",
      },
      ...REFERENCES,
    ];

    const { props, rerender } = renderDock({
      references: mixedReferences,
      selectedReferenceId: "ref-1",
      onSelectReferenceId,
      onDeleteReference,
    });

    const region = screen.getByRole("region", { name: "Uploaded references" });
    expect(region).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Delete uploaded reference Starter: Neo-Soul Rhodes 9ths/i }),
    ).not.toBeInTheDocument();

    const selectRef2Btn = screen.getByRole("button", {
      name: "Jazz Turnaround",
    });
    expect(selectRef2Btn).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Neo Soul Groove" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(selectRef2Btn);
    expect(onSelectReferenceId).toHaveBeenCalledWith("ref-2");

    const deleteRef1Btn = screen.getByRole("button", {
      name: "Delete uploaded reference Neo Soul Groove",
    });
    expect(deleteRef1Btn).toBeEnabled();
    fireEvent.click(deleteRef1Btn);
    expect(onDeleteReference).toHaveBeenCalledWith(REFERENCES[0]);

    rerender(
      <ComposerDock
        {...props}
        references={mixedReferences}
        selectedReferenceId="ref-1"
        deletingReferenceIds={new Set(["ref-1"])}
        onDeleteReference={onDeleteReference}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Delete uploaded reference Neo Soul Groove" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Delete uploaded reference Jazz Turnaround" }),
    ).toBeEnabled();

    // Hides uploaded references strip when only built-in clips exist
    rerender(
      <ComposerDock
        {...props}
        references={[mixedReferences[0]!]}
        onDeleteReference={onDeleteReference}
      />,
    );
    expect(screen.queryByRole("region", { name: "Uploaded references" })).not.toBeInTheDocument();
  });

  it("announces busy status transitions politely via LiveAnnouncerProvider", () => {
    const props = makeProps({ onRefreshIdeas: vi.fn() });
    const { rerender } = render(
      <LiveAnnouncerProvider>
        <ComposerDock {...props} />
      </LiveAnnouncerProvider>,
    );

    const announcer = screen.getByTestId("app-live-announcer");
    expect(announcer).toHaveTextContent("");

    rerender(
      <LiveAnnouncerProvider>
        <ComposerDock {...props} isGenerating />
      </LiveAnnouncerProvider>,
    );
    expect(
      screen.getAllByRole("status").some((node) => node.textContent === "Composing part…"),
    ).toBe(true);

    rerender(
      <LiveAnnouncerProvider>
        <ComposerDock {...props} isGenerating={false} isComposingInstant />
      </LiveAnnouncerProvider>,
    );
    expect(
      screen.getAllByRole("status").some((node) => node.textContent === "Composing instant layer…"),
    ).toBe(true);

    rerender(
      <LiveAnnouncerProvider>
        <ComposerDock {...props} isComposingInstant={false} isSuggestingIdeas />
      </LiveAnnouncerProvider>,
    );
    expect(
      screen.getAllByRole("status").some((node) => node.textContent === "Refreshing prompt ideas…"),
    ).toBe(true);

    rerender(
      <LiveAnnouncerProvider>
        <ComposerDock {...props} isSuggestingIdeas={false} isUploadingRef />
      </LiveAnnouncerProvider>,
    );
    expect(
      screen.getAllByRole("status").some((node) => node.textContent === "Uploading reference MIDI…"),
    ).toBe(true);
  });

  it("keeps focus on the submit button and blocks duplicate submits while generating", () => {
    const onGenerate = vi.fn(async () => {});
    const props = makeProps({ onGenerate });
    const { rerender } = render(
      <LiveAnnouncerProvider>
        <ComposerDock {...props} />
      </LiveAnnouncerProvider>,
    );

    fireEvent.change(screen.getByLabelText("Track Prompt"), {
      target: { value: "warm rhodes chords" },
    });
    const submitBtn = screen.getByRole("button", { name: "Generate Track" });
    submitBtn.focus();
    expect(submitBtn).toHaveFocus();

    fireEvent.click(submitBtn);
    expect(onGenerate).toHaveBeenCalledTimes(1);

    rerender(
      <LiveAnnouncerProvider>
        <ComposerDock {...props} isGenerating />
      </LiveAnnouncerProvider>,
    );

    const busyBtn = screen.getByRole("button", { name: "Composing…" });
    expect(busyBtn).toHaveFocus();
    expect(document.activeElement).not.toBe(document.body);
    expect(busyBtn).toHaveAttribute("aria-disabled", "true");
    expect(busyBtn).toHaveAttribute("aria-busy", "true");

    fireEvent.click(busyBtn);
    fireEvent.submit(busyBtn.closest("form")!);
    expect(onGenerate).toHaveBeenCalledTimes(1);
  });

  it("uploaded reference chips preserve outward focus rings without overflow-hidden", () => {
    renderDock({
      references: REFERENCES,
      onDeleteReference: vi.fn(async () => {}),
    });

    const selectBtn = screen.getByRole("button", { name: "Neo Soul Groove" });
    const deleteBtn = screen.getByRole("button", {
      name: "Delete uploaded reference Neo Soul Groove",
    });
    const chipWrapper = selectBtn.parentElement;

    expect(chipWrapper).not.toBeNull();
    expect(chipWrapper).not.toHaveClass("overflow-hidden");
    expect(selectBtn).toHaveClass(
      "rounded-l-[var(--mc-radius-compact)]",
      "focus-visible:relative",
      "focus-visible:z-10",
    );
    expect(deleteBtn).toHaveClass(
      "rounded-r-[var(--mc-radius-compact)]",
      "focus-visible:relative",
      "focus-visible:z-10",
    );
  });

  it("restores keyboard focus to next chip, previous chip, and Upload .mid as uploaded chips are deleted", () => {
    const threeUploads: ReferenceClip[] = [
      ...REFERENCES,
      {
        id: "ref-3",
        name: "Bossa Comping",
        genre_id: "bossa_nova",
        key_root: "F",
        note_count: 12,
        source: "upload",
      },
    ];
    const onDeleteReference = vi.fn(async () => {});
    const { props, rerender } = renderDock({
      references: threeUploads,
      onDeleteReference,
    });

    // 1. Delete first chip -> focus moves to next chip's delete button (ref-2)
    const deleteFirst = screen.getByRole("button", {
      name: "Delete uploaded reference Neo Soul Groove",
    });
    deleteFirst.focus();
    expect(deleteFirst).toHaveFocus();
    fireEvent.click(deleteFirst);

    rerender(
      <ComposerDock
        {...props}
        references={threeUploads.slice(1)}
        onDeleteReference={onDeleteReference}
      />,
    );
    const deleteSecond = screen.getByRole("button", {
      name: "Delete uploaded reference Jazz Turnaround",
    });
    expect(deleteSecond).toHaveFocus();

    // 2. Delete last chip (ref-3) -> focus moves to previous chip's delete button (ref-2)
    const deleteThird = screen.getByRole("button", {
      name: "Delete uploaded reference Bossa Comping",
    });
    deleteThird.focus();
    fireEvent.click(deleteThird);

    rerender(
      <ComposerDock
        {...props}
        references={[threeUploads[1]!]}
        onDeleteReference={onDeleteReference}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Delete uploaded reference Jazz Turnaround" }),
    ).toHaveFocus();

    // 3. Delete final remaining chip (ref-2) -> focus moves to Upload .mid button
    const deleteFinal = screen.getByRole("button", {
      name: "Delete uploaded reference Jazz Turnaround",
    });
    fireEvent.click(deleteFinal);

    rerender(
      <ComposerDock
        {...props}
        references={[]}
        onDeleteReference={onDeleteReference}
      />,
    );
    expect(screen.getByRole("button", { name: "Upload .mid" })).toHaveFocus();
  });

  it("falls back to first remaining chip on concurrent deletion and to dock controls in Local Mode", () => {
    const threeUploads: ReferenceClip[] = [
      ...REFERENCES,
      {
        id: "ref-3",
        name: "Bossa Comping",
        genre_id: "bossa_nova",
        key_root: "F",
        note_count: 12,
        source: "upload",
      },
    ];
    const onDeleteReference = vi.fn(async () => {});
    const { props, rerender } = renderDock({
      apiKeyConfigured: false,
      references: threeUploads,
      onDeleteReference,
    });

    // Delete first chip while second chip is also concurrently removed -> focus falls back to ref-3
    const deleteFirst = screen.getByRole("button", {
      name: "Delete uploaded reference Neo Soul Groove",
    });
    deleteFirst.focus();
    fireEvent.click(deleteFirst);

    rerender(
      <ComposerDock
        {...props}
        apiKeyConfigured={false}
        references={[threeUploads[2]!]}
        onDeleteReference={onDeleteReference}
      />,
    );
    const deleteThird = screen.getByRole("button", {
      name: "Delete uploaded reference Bossa Comping",
    });
    expect(deleteThird).toHaveFocus();

    // Delete final chip in Local Mode (no Upload .mid button) -> focus moves to #dock-instrument
    fireEvent.click(deleteThird);
    rerender(
      <ComposerDock
        {...props}
        apiKeyConfigured={false}
        references={[]}
        onDeleteReference={onDeleteReference}
      />,
    );
    expect(screen.getByLabelText("Instrument")).toHaveFocus();
  });

  it("falls back to AI setup toggle in Local Mode when Instrument select is disabled", () => {
    const onDeleteReference = vi.fn(async () => {});
    const { props, rerender } = renderDock({
      apiKeyConfigured: false,
      references: [REFERENCES[0]!],
      onDeleteReference,
    });

    const deleteOnly = screen.getByRole("button", {
      name: "Delete uploaded reference Neo Soul Groove",
    });
    deleteOnly.focus();
    fireEvent.click(deleteOnly);

    rerender(
      <ComposerDock
        {...props}
        apiKeyConfigured={false}
        isGenerating
        references={[]}
        onDeleteReference={onDeleteReference}
      />,
    );
    expect(screen.getByRole("button", { name: /Local Mode · AI Setup/i })).toHaveFocus();
  });

  it("preserves external focus moves during async delete and restores focus cleanly if delete fails", async () => {
    let rejectDelete!: (reason?: unknown) => void;
    const onDeleteReference = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectDelete = reject;
        }),
    );

    const { props, rerender } = renderDock({
      references: REFERENCES,
      onDeleteReference,
    });

    // Case 1: User moves focus outside the strip while async delete is in flight
    const deleteFirst = screen.getByRole("button", {
      name: "Delete uploaded reference Neo Soul Groove",
    });
    deleteFirst.focus();
    fireEvent.click(deleteFirst);

    rerender(
      <ComposerDock
        {...props}
        references={REFERENCES}
        deletingReferenceIds={new Set(["ref-1"])}
        onDeleteReference={onDeleteReference}
      />,
    );

    const promptInput = screen.getByLabelText("Track Prompt");
    promptInput.focus();
    expect(promptInput).toHaveFocus();

    rerender(
      <ComposerDock
        {...props}
        references={[REFERENCES[1]!]}
        deletingReferenceIds={new Set()}
        onDeleteReference={onDeleteReference}
      />,
    );
    expect(promptInput).toHaveFocus();

    // Case 2: Async delete rejects while disabled, focus drops to body, then button re-enables
    const deleteSecond = screen.getByRole("button", {
      name: "Delete uploaded reference Jazz Turnaround",
    });
    deleteSecond.focus();
    fireEvent.click(deleteSecond);
    // Simulate browser dropping focus to document.body when focused button becomes disabled
    deleteSecond.blur();

    rerender(
      <ComposerDock
        {...props}
        references={[REFERENCES[1]!]}
        deletingReferenceIds={new Set(["ref-2"])}
        onDeleteReference={onDeleteReference}
      />,
    );
    expect(document.body).toHaveFocus();

    await act(async () => {
      rejectDelete(new Error("Network failure"));
      await Promise.resolve();
    });

    rerender(
      <ComposerDock
        {...props}
        references={[REFERENCES[1]!]}
        deletingReferenceIds={new Set()}
        onDeleteReference={onDeleteReference}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Delete uploaded reference Jazz Turnaround" }),
    ).toHaveFocus();
  });

  it("renders a neutral loading shell without Local Mode flash while configStatus is loading, then transitions cleanly to AI-ready or Local Mode", () => {
    const onComposeInstant = vi.fn(async () => {});
    const { props, rerender } = renderDock({
      configStatus: "loading",
      apiKeyConfigured: false,
      onComposeInstant,
    });

    expect(screen.getByText("COMPOSER — ADD TRACK")).toBeInTheDocument();
    const shell = screen.getByTestId("composer-loading-shell");
    expect(shell).toHaveAttribute("aria-busy", "true");
    expect(shell).toHaveAttribute("aria-label", "Loading composer controls");
    expect(screen.queryByRole("button", { name: /Local Mode · AI Setup/i })).not.toBeInTheDocument();
    expect(screen.queryByText("INSTANT COMPOSER — ADD TRACK")).not.toBeInTheDocument();
    expect(
      screen.queryByText("AI prompt generation requires an OpenRouter API key."),
    ).not.toBeInTheDocument();

    // Transition to AI-ready
    rerender(
      <ComposerDock
        {...props}
        configStatus="ready"
        apiKeyConfigured={true}
        onComposeInstant={onComposeInstant}
      />,
    );
    expect(screen.queryByTestId("composer-loading-shell")).not.toBeInTheDocument();
    expect(screen.getByText("AI — ADD TRACK")).toBeInTheDocument();
    expect(screen.getByLabelText("Track Prompt")).toBeEnabled();
    expect(screen.queryByRole("button", { name: /Local Mode · AI Setup/i })).not.toBeInTheDocument();

    // Transition to Local Mode
    rerender(
      <ComposerDock
        {...props}
        configStatus="ready"
        apiKeyConfigured={false}
        onComposeInstant={onComposeInstant}
      />,
    );
    expect(screen.queryByTestId("composer-loading-shell")).not.toBeInTheDocument();
    expect(screen.getByText("INSTANT COMPOSER — ADD TRACK")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Local Mode · AI Setup/i })).toBeInTheDocument();
    expect(
      screen.getByText("AI prompt generation requires an OpenRouter API key."),
    ).toBeInTheDocument();
  });

  it("hides Local Mode notices in refine mode while configStatus is loading", () => {
    renderDock({
      selectedTrack: TRACK,
      selectedInstrument: INSTRUMENTS[0],
      configStatus: "loading",
      apiKeyConfigured: false,
    });

    expect(screen.getByLabelText("Refine Warm Rhodes")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Refine" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Local Mode · AI Setup/i })).not.toBeInTheDocument();
    expect(
      screen.queryByText("AI refine requires an OpenRouter API key."),
    ).not.toBeInTheDocument();
  });
});
