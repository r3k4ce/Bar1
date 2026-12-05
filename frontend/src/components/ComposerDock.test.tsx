import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  GenreOption,
  InstrumentCategory,
  InstrumentOption,
  ModelOption,
  QuickIdea,
  ReferenceClip,
  TrackData,
  UsageStats,
} from "../types/music";
import { ComposerDock, QUICK_IDEAS, type ComposerDockProps } from "./ComposerDock";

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

const MODELS: ModelOption[] = [
  {
    id: "deepseek/deepseek-v4.1-flash",
    label: "DeepSeek V4.1 Flash",
    provider: "DeepSeek",
    pricing_hint: "$0.05/$0.20",
    notes: "Default",
  },
  {
    id: "qwen/qwen3.8-flash",
    label: "Qwen 3.8 Flash",
    provider: "Qwen",
    pricing_hint: "$0.15/$0.47",
    notes: "Fast",
  },
];

function makeProps(overrides: Partial<ComposerDockProps> = {}): ComposerDockProps {
  return {
    loopBars: 4,
    instruments: INSTRUMENTS,
    references: REFERENCES,
    models: MODELS,
    selectedModel: "deepseek/deepseek-v4.1-flash",
    customModel: "",
    lastUsage: null,
    selectedReferenceId: "auto",
    jevEnabled: true,
    selectedTrack: null,
    isGenerating: false,
    isUploadingRef: false,
    isRefiningSelected: false,
    onSelectModel: vi.fn(),
    onCustomModelChange: vi.fn(),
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

  it("renders model select in both add and refine modes and notifies onSelectModel", () => {
    const { props, rerender } = renderDock();

    const model = screen.getByLabelText("Model");
    expect(model).toHaveValue("deepseek/deepseek-v4.1-flash");
    expect(model).toHaveClass("mc-select", "appearance-none");

    fireEvent.change(model, { target: { value: "qwen/qwen3.8-flash" } });
    expect(props.onSelectModel).toHaveBeenCalledWith("qwen/qwen3.8-flash");

    rerender(
      <ComposerDock
        {...props}
        selectedTrack={TRACK}
        selectedInstrument={INSTRUMENTS[0]}
      />,
    );

    expect(screen.getByLabelText("Model")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Back to add layer" })).toBeInTheDocument();
  });

  it("renders custom model input only when custom option is selected", () => {
    const { props, rerender } = renderDock({
      selectedModel: "deepseek/deepseek-v4.1-flash",
    });

    expect(screen.queryByLabelText("Custom OpenRouter model ID")).not.toBeInTheDocument();

    rerender(
      <ComposerDock
        {...props}
        selectedModel="__custom__"
        customModel="anthropic/claude-sonnet"
      />,
    );

    const input = screen.getByLabelText("Custom OpenRouter model ID");
    expect(input).toHaveValue("anthropic/claude-sonnet");

    fireEvent.change(input, { target: { value: "openai/gpt-5" } });
    expect(props.onCustomModelChange).toHaveBeenCalledWith("openai/gpt-5");
  });

  it("usage readout shows jev routing, tokens, and optional cost", () => {
    const lastUsage: UsageStats = {
      model: "typesafe/jev-latest",
      prompt_tokens: 110,
      completion_tokens: 0,
      total_tokens: 1110,
      cost_usd: 0.00025,
      routed_via: "jev_deterministic",
      jev_action: "transpose_up_octave",
    };

    const { rerender, props } = renderDock({ lastUsage });

    const readout = screen
      .getByText(/Jev Instant \(transpose_up_octave\)/)
      .closest("[aria-live='polite']");
    expect(readout).toHaveTextContent("1110 tok");
    expect(readout).toHaveTextContent("$0.00025");

    rerender(
      <ComposerDock
        {...props}
        lastUsage={{
          model: "deepseek/deepseek-v4.1-flash",
          prompt_tokens: 400,
          completion_tokens: 100,
          total_tokens: 500,
          cost_usd: null,
          routed_via: "jev_assisted_llm",
          jev_action: "chords",
        }}
      />,
    );
    const assistedReadout = screen
      .getByText(/Jev \+ deepseek\/deepseek-v4\.1-flash \(chords\)/)
      .closest("[aria-live='polite']");
    expect(assistedReadout).toHaveTextContent("500 tok");
    expect(assistedReadout).not.toHaveTextContent("$");

    rerender(
      <ComposerDock
        {...props}
        lastUsage={{
          model: "qwen/qwen3.8-flash",
          prompt_tokens: 300,
          completion_tokens: 100,
          total_tokens: 400,
          cost_usd: null,
          routed_via: "llm",
          jev_action: null,
        }}
      />,
    );
    const llmReadout = screen.getByText(/qwen\/qwen3\.8-flash/).closest("[aria-live='polite']");
    expect(llmReadout).toHaveTextContent("400 tok");
    expect(llmReadout).not.toHaveTextContent("Jev");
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
    expect(screen.getByLabelText("Part Prompt")).toHaveValue(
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

  it("add mode: renders Instant ($0) strip, passes role and selected instrument, and disables while busy", async () => {
    const onComposeInstant = vi.fn(async () => {});
    const instrumentsWithSynthBass = [
      ...INSTRUMENTS,
      makeInstrument("synth_bass_1", "Synth Bass 1", "Bass"),
    ];

    const { props, rerender } = renderDock({
      instruments: instrumentsWithSynthBass,
    });

    expect(screen.queryByText("Instant ($0)")).not.toBeInTheDocument();

    rerender(
      <ComposerDock
        {...props}
        instruments={instrumentsWithSynthBass}
        onComposeInstant={onComposeInstant}
      />,
    );

    expect(screen.getByText("Instant ($0)")).toBeInTheDocument();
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

  it("usage readout formats symbolic_engine and [symbolic: <role>] annotations", () => {
    const { props, rerender } = renderDock({
      lastUsage: {
        model: "bar1-symbolic",
        prompt_tokens: 0,
        completion_tokens: 0,
        total_tokens: 0,
        cost_usd: 0,
        routed_via: "symbolic_engine",
        jev_action: "arp",
        symbolic_engine: "arp",
      } as UsageStats,
    });

    const symbolicReadout = screen
      .getByText(/Symbolic Instant \(arp\)/)
      .closest("[aria-live='polite']");
    expect(symbolicReadout).toHaveTextContent("0 tok");
    expect(symbolicReadout).toHaveTextContent("$0.00000");

    rerender(
      <ComposerDock
        {...props}
        lastUsage={{
          model: "deepseek/deepseek-v4.1-flash",
          prompt_tokens: 400,
          completion_tokens: 100,
          total_tokens: 500,
          cost_usd: 0.00012,
          routed_via: "jev_assisted_llm",
          jev_action: "electric_piano_1, chords",
          symbolic_engine: "chords",
        } as UsageStats}
      />,
    );

    const assistedWithSymbolic = screen
      .getByText(/\[symbolic: chords\]/)
      .closest("[aria-live='polite']");
    expect(assistedWithSymbolic).toHaveTextContent(
      "Jev + deepseek/deepseek-v4.1-flash (electric_piano_1, chords) [symbolic: chords]",
    );
    expect(assistedWithSymbolic).toHaveTextContent("500 tok");
    expect(assistedWithSymbolic).not.toHaveTextContent("best of");

    rerender(
      <ComposerDock
        {...props}
        lastUsage={{
          model: "deepseek/deepseek-v4.1-flash",
          prompt_tokens: 420,
          completion_tokens: 130,
          total_tokens: 550,
          cost_usd: 0.00025,
          routed_via: "jev_assisted_llm",
          jev_action: "lead_2_sawtooth, melody",
          best_of_n: 2,
          reasoning_effort: "low",
        }}
      />,
    );

    const bestOfReadout = screen
      .getByText(/best of 2/)
      .closest("[aria-live='polite']");
    expect(bestOfReadout).toHaveTextContent("Jev + deepseek/deepseek-v4.1-flash");
    expect(bestOfReadout).toHaveTextContent("550 tok");
    expect(bestOfReadout).toHaveTextContent("best of 2");

    rerender(
      <ComposerDock
        {...props}
        lastUsage={{
          model: "bar1-symbolic",
          prompt_tokens: 0,
          completion_tokens: 0,
          total_tokens: 0,
          cost_usd: 0,
          routed_via: "symbolic_engine",
          jev_action: "chords",
          symbolic_engine: "chords",
          best_of_n: 2,
        }}
      />,
    );

    const instantReadout = screen
      .getByText(/Symbolic Instant \(chords\)/)
      .closest("[aria-live='polite']");
    expect(instantReadout).not.toHaveTextContent("best of");
  });
});
