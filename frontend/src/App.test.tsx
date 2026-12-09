import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import * as client from "./api/client";
import type {
  AppConfig,
  ChordAlternativesResponse,
  ChordAssistResponse,
  ChordLibraryResponse,
  ChordProgressionItem,
  ResyncTracksResponse,
  SuggestIdeasResponse,
  TrackData,
  TrackGenerationResponse,
} from "./types/music";

const engineMocks = vi.hoisted(() => ({
  start: vi.fn().mockResolvedValue(undefined),
  stop: vi.fn(),
  dispose: vi.fn(),
  updateState: vi.fn(),
  getCurrentBeat: vi.fn().mockReturnValue(2.0),
  seekToBeat: vi.fn(),
  previewChords: vi.fn().mockResolvedValue(true),
  previewSingleChord: vi.fn().mockResolvedValue(true),
  previewNote: vi.fn().mockResolvedValue(undefined),
  stopPreview: vi.fn(),
}));

vi.mock("./audio/engine", () => ({
  LoopAudioEngine: vi.fn(function () {
    return engineMocks;
  }),
}));

const MOCK_CONFIG: AppConfig = {
  instruments: [
    {
      id: "electric_piano_1",
      label: "Electric Piano (Rhodes)",
      category: "Keys",
      gm_program: 4,
      soundfont_name: "electric_piano_1",
      octave_range: "C2-C6",
      role_hint: "Warm chords",
    },
    {
      id: "electric_bass_finger",
      label: "Electric Bass",
      category: "Bass",
      gm_program: 33,
      soundfont_name: "electric_bass_finger",
      octave_range: "E1-G3",
      role_hint: "Bassline",
    },
  ],
  models: [
    {
      id: "minimax/minimax-m3.1-flash",
      label: "MiniMax M3.1 Flash",
      provider: "MiniMax",
      pricing_hint: "~$0.15 / $0.60 per 1M",
      notes: "Default composition model.",
    },
  ],
  default_model: "minimax/minimax-m3.1-flash",
  jev_enabled: true,
  jev_model: "typesafe/jev-latest",
  key_roots: ["C", "D", "A"],
  key_modes: ["major", "minor", "dorian", "phrygian"],
  mode_labels: {
    major: "Major",
    minor: "Minor",
    dorian: "Dorian",
    phrygian: "Phrygian",
    lydian: "Lydian",
    mixolydian: "Mixolydian",
    harmonic_minor: "Harmonic Minor",
    pentatonic_minor: "Minor Pentatonic",
  },
  genres: [
    {
      id: "lofi_neosoul",
      label: "Lo-Fi / Neo-Soul",
      description: "Warm 9ths",
      bpm_range: [72, 96],
      default_bpm: 84,
      recommended_modes: ["minor", "dorian"],
      default_swing: 0.35,
      default_swing_grid: "16th",
      default_humanize: 0.018,
    },
    {
      id: "jazz_swing",
      label: "Jazz / Swing",
      description: "Swing comping",
      bpm_range: [105, 165],
      default_bpm: 130,
      recommended_modes: ["major", "dorian"],
      default_swing: 0.85,
      default_swing_grid: "8th",
      default_humanize: 0.015,
    },
  ],
  references: [
    {
      id: "builtin-lofi",
      name: "Starter: Neo-Soul Rhodes 9ths",
      genre_id: "lofi_neosoul",
      key_root: "C",
      note_count: 13,
      source: "builtin",
    },
  ],
  api_key_configured: false,
};

const GENERATED_TRACK: TrackData = {
  id: "track-1",
  name: "Warm Rhodes",
  instrument_id: "electric_piano_1",
  prompt: "lush chords",
  musical_summary: "Am9 to Fmaj7 progression",
  notes: [
    { midi: 57, pitch: "A3", start_beat: 0, duration_beats: 2, velocity: 82 },
    { midi: 60, pitch: "C4", start_beat: 2, duration_beats: 2, velocity: 78 },
  ],
  bars: 4,
  muted: false,
  solo: false,
  volume: 0.8,
};

const SECOND_TRACK: TrackData = {
  id: "track-2",
  name: "Finger Bass",
  instrument_id: "electric_bass_finger",
  prompt: "fingerstyle bassline",
  musical_summary: "Root-fifth pocket",
  notes: [
    { midi: 36, pitch: "C2", start_beat: 0, duration_beats: 1, velocity: 104 },
    { midi: 43, pitch: "G2", start_beat: 1, duration_beats: 0.5, velocity: 98 },
    { midi: 36, pitch: "C2", start_beat: 1.5, duration_beats: 0.5, velocity: 92 },
  ],
  bars: 4,
  muted: false,
  solo: false,
  volume: 0.7,
};

const DEFAULT_USAGE: TrackGenerationResponse["usage"] = {
  model: "deepseek/deepseek-v4.1-flash",
  prompt_tokens: 900,
  completion_tokens: 210,
  total_tokens: 1110,
  cost_usd: 0.00025,
  routed_via: "jev_assisted_llm",
  jev_action: "electric_piano_1, chords",
};

function makeResponse(track: TrackData): TrackGenerationResponse {
  return { track, usage: DEFAULT_USAGE };
}

function generate(track: TrackData) {
  return vi.spyOn(client, "generateTrack").mockResolvedValueOnce(makeResponse(track));
}

function rowFor(name: string) {
  return screen.getByLabelText(`Select ${name}`);
}

describe("App studio workflow", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.clearAllMocks();
    vi.spyOn(client, "fetchConfig").mockResolvedValue(MOCK_CONFIG);
    vi.spyOn(client, "listArrangements").mockResolvedValue([]);
    vi.spyOn(client, "generateStarterGroove").mockResolvedValue({
      genre_id: "lofi_neosoul",
      chords: [],
      tracks: [],
      drum_variation: "A",
      starter_label: "Starter",
      usage: DEFAULT_USAGE,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("loads config, generates, plays, selects a channel, refines via dock, undoes, exports", async () => {
    const refineResponse: TrackGenerationResponse = {
      track: {
        ...GENERATED_TRACK,
        musical_summary: "Am9 to Fmaj7 progression [transposed +1 octave]",
        notes: GENERATED_TRACK.notes.map((n) => ({ ...n, midi: n.midi + 12 })),
      },
      usage: {
        model: "typesafe/jev-latest",
        prompt_tokens: 110,
        completion_tokens: 0,
        total_tokens: 110,
        cost_usd: 0.000005,
        routed_via: "jev_deterministic",
        jev_action: "transpose_up_octave",
      },
    };

    const genSpy = generate(GENERATED_TRACK);
    const refineSpy = vi.spyOn(client, "refineTrack").mockResolvedValue(refineResponse);
    const fullExportSpy = vi.spyOn(client, "downloadLoopMidi").mockResolvedValue(undefined);
    const singleExportSpy = vi.spyOn(client, "downloadTrackMidi").mockResolvedValue(undefined);

    render(<App />);

    // Config load + missing API key warning strip.
    expect(await screen.findByText(/OPENROUTER_API_KEY/i)).toBeInTheDocument();
    expect(screen.getByTestId("ghost-row")).toHaveTextContent(/rack is empty/i);
    expect(screen.getByRole("button", { name: /Export Full MIDI/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: "4 Bars" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/CHANNEL RACK — 4 Bars/i)).toBeInTheDocument();

    // Bars 4/8 segment flips the rack caption and the per-bar chord cells.
    fireEvent.click(screen.getByRole("button", { name: "8 Bars" }));
    expect(screen.getByTestId("ghost-row")).toHaveTextContent(/rack is empty/i);
    expect(screen.getByText(/CHANNEL RACK — 8 Bars/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Bar 8$/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "4 Bars" }));
    expect(screen.getByText(/CHANNEL RACK — 4 Bars/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Bar 5$/i)).not.toBeInTheDocument();

    // Quick-idea chip populates instrument & prompt; Space inside the input does not toggle play.
    fireEvent.click(screen.getByRole("button", { name: /Pocket bass/i }));
    const promptInput = screen.getByLabelText(/Part Prompt/i) as HTMLInputElement;
    expect(promptInput.value).toContain("fingerstyle bassline");
    expect(screen.getByLabelText(/^Instrument$/i)).toHaveValue("electric_bass_finger");
    fireEvent.keyDown(promptInput, { key: " ", code: "Space", bubbles: true });
    expect(engineMocks.start).not.toHaveBeenCalled();
    expect(engineMocks.stop).not.toHaveBeenCalled();

    // Generate first track via the dock.
    fireEvent.change(promptInput, { target: { value: "lush neo-soul chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));

    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();
    expect(genSpy).toHaveBeenCalledTimes(1);
    expect(genSpy.mock.calls[0]?.[0]).not.toHaveProperty("model");

    // Play/Stop is a single button that toggles between Play and Stop.
    const playButton = () => screen.getByRole("button", { name: /^Play$/i });
    const stopButton = () => screen.getByRole("button", { name: /^Stop$/i });

    fireEvent.click(playButton());
    await waitFor(() => expect(engineMocks.start).toHaveBeenCalledTimes(1));
    expect(stopButton()).toBeEnabled();
    expect(screen.queryByRole("button", { name: /^Play$/i })).not.toBeInTheDocument();

    // Stop via button click, then restart and test Spacebar shortcut.
    fireEvent.click(stopButton());
    expect(engineMocks.stop).toHaveBeenCalledTimes(1);
    expect(playButton()).toBeEnabled();
    expect(screen.queryByRole("button", { name: /^Stop$/i })).not.toBeInTheDocument();

    fireEvent.click(playButton());
    await waitFor(() => expect(engineMocks.start).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(stopButton()).toBeEnabled());
    document.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true }));
    await waitFor(() => expect(engineMocks.stop).toHaveBeenCalledTimes(2));
    expect(playButton()).toBeEnabled();
    expect(screen.queryByRole("button", { name: /^Stop$/i })).not.toBeInTheDocument();

    // Click the channel row: selection reveals refine mode in the dock.
    fireEvent.click(rowFor("Warm Rhodes"));
    expect(rowFor("Warm Rhodes")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("AI — REFINE: Warm Rhodes")).toBeInTheDocument();
    expect(screen.getByText("Am9 to Fmaj7 progression")).toBeInTheDocument();
    expect(screen.getByText("2 notes")).toBeInTheDocument();
    expect(screen.queryByText("AI — ADD LAYER")).not.toBeInTheDocument();

    // Refine with instant transform without exposing Jev, tokens, or cost in the UI.
    fireEvent.change(screen.getByLabelText(/Refine Warm Rhodes/i), {
      target: { value: "move up an octave" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Refine$/i }));

    await waitFor(() => expect(refineSpy).toHaveBeenCalledTimes(1));
    expect(refineSpy.mock.calls[0]?.[0]).not.toHaveProperty("model");
    expect(await screen.findByText(/transposed \+1 octave/i)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\bjev\b/i);
    expect(document.body.textContent).not.toMatch(/\btok\b/i);
    expect(document.body.textContent).not.toMatch(/\$0/);
    expect(document.body.textContent).not.toContain("typesafe/jev-latest");
    expect(document.body.textContent).not.toContain("deepseek/deepseek-v4.1-flash");
    expect(document.body.textContent).not.toContain("minimax/minimax-m3.1-flash");

    // Undo via the selected row's revealed control.
    fireEvent.click(screen.getByRole("button", { name: /Undo Warm Rhodes/i }));
    expect(screen.getByText("Am9 to Fmaj7 progression")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Undo Warm Rhodes/i })).toBeDisabled();

    // Mute LED aria state + dimmed strip, solo, and volume knob aria values.
    const muteLed = screen.getByLabelText("Mute Warm Rhodes");
    const noteStripContainer = screen
      .getByLabelText("4-bar piano roll preview with 2 notes")
      .parentElement?.parentElement;
    expect(muteLed).toHaveAttribute("aria-pressed", "false");
    expect(noteStripContainer).not.toHaveClass("opacity-50");
    fireEvent.click(muteLed);
    expect(muteLed).toHaveAttribute("aria-pressed", "true");
    expect(noteStripContainer).toHaveClass("opacity-50");

    fireEvent.click(screen.getByRole("button", { name: /Solo Warm Rhodes/i }));
    expect(screen.getByRole("button", { name: /Solo Warm Rhodes/i })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    const volumeKnob = screen.getByRole("slider", { name: "Volume for Warm Rhodes" });
    expect(volumeKnob).toHaveAttribute("aria-valuenow", "80");
    fireEvent.keyDown(volumeKnob, { key: "ArrowUp" });
    expect(volumeKnob).toHaveAttribute("aria-valuenow", "81");

    // Key, Mode, Genre, Swing, BPM, Drums companion, and Custom Model controls.
    fireEvent.change(screen.getByLabelText(/^Key$/i), { target: { value: "D" } });
    fireEvent.change(screen.getByLabelText(/Scale mode/i), { target: { value: "dorian" } });
    fireEvent.change(screen.getByLabelText(/^Genre$/i), { target: { value: "jazz_swing" } });
    expect(screen.getByRole("slider", { name: "Swing" })).toHaveTextContent("85%");
    expect(screen.getByRole("button", { name: "8th" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.keyDown(screen.getByRole("slider", { name: "Swing" }), { key: "ArrowUp" });
    expect(screen.getByRole("slider", { name: "Swing" })).toHaveTextContent("86%");
    fireEvent.click(screen.getByRole("button", { name: "16th" }));
    expect(screen.getByRole("button", { name: "16th" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("slider", { name: "BPM" })).toHaveTextContent("130.0");
    fireEvent.keyDown(screen.getByRole("slider", { name: "BPM" }), { key: "ArrowUp" });
    expect(screen.getByRole("slider", { name: "BPM" })).toHaveTextContent("131.0");
    fireEvent.click(screen.getByRole("button", { name: /Drums/i }));
    expect(screen.getByRole("button", { name: /Drums/i })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "B" }));
    expect(screen.getByRole("button", { name: "B" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("slider", { name: "Drum volume" })).toHaveAttribute("aria-valuenow", "75");
    expect(screen.queryByRole("button", { name: /Metronome/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/^Model$/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Custom OpenRouter model ID/i)).not.toBeInTheDocument();

    // Chord suggest, inline edit, and clear via the rack caption.
    const suggestSpy = vi.spyOn(client, "suggestChords").mockResolvedValueOnce({
      chords: ["Dm9", "G13", "Cmaj9", "A7b9", "Dm9", "G13", "Em7", "A7"],
      chord_tones: [],
      genre_used: "jazz_swing",
    });
    fireEvent.click(screen.getByRole("button", { name: /Suggest Chords/i }));
    await waitFor(() => expect(suggestSpy).toHaveBeenCalledTimes(1));
    expect((screen.getByLabelText(/^Bar 1$/i) as HTMLInputElement).value).toBe("Dm9");
    expect(screen.getByRole("button", { name: /Shuffle Chords/i })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Bar 2$/i), { target: { value: "G9sus4" } });
    expect((screen.getByLabelText(/^Bar 2$/i) as HTMLInputElement).value).toBe("G9sus4");
    fireEvent.click(screen.getByRole("button", { name: /Clear chord chart/i }));
    expect((screen.getByLabelText(/^Bar 1$/i) as HTMLInputElement).value).toBe("");

    // Back button returns the dock to ADD LAYER and clears the row selection.
    fireEvent.click(screen.getByRole("button", { name: /Back to add layer/i }));
    expect(screen.getByText("AI — ADD LAYER")).toBeInTheDocument();
    expect(rowFor("Warm Rhodes")).toHaveAttribute("aria-pressed", "false");

    // Reference upload & select.
    const uploadSpy = vi.spyOn(client, "uploadReferenceMidi").mockResolvedValueOnce({
      id: "up-99",
      name: "My Groove",
      genre_id: "jazz_swing",
      key_root: "D",
      note_count: 10,
      source: "upload",
    });
    fireEvent.click(screen.getByRole("button", { name: /Upload \.mid/i }));
    const fileInput = screen.getByLabelText(/Upload reference MIDI file/i);
    const refFile = new File([new Uint8Array([77, 84, 104, 100])], "my-groove.mid", {
      type: "audio/midi",
    });
    fireEvent.change(fileInput, { target: { files: [refFile] } });
    await waitFor(() => expect(uploadSpy).toHaveBeenCalledTimes(1));
    expect((screen.getByLabelText(/Reference \.mid/i) as HTMLSelectElement).value).toBe("up-99");
    fireEvent.change(screen.getByLabelText(/Reference \.mid/i), { target: { value: "auto" } });
    fireEvent.change(screen.getByLabelText(/^Genre$/i), { target: { value: "auto" } });
    expect(screen.getByRole("slider", { name: "BPM" })).toHaveTextContent("131.0");

    // Export full MIDI, then export the selected channel's .mid.
    fireEvent.click(screen.getByRole("button", { name: /Export Full MIDI/i }));
    await waitFor(() => expect(fullExportSpy).toHaveBeenCalledTimes(1));

    fireEvent.click(rowFor("Warm Rhodes"));
    expect(screen.getByText("AI — REFINE: Warm Rhodes")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Download MIDI for Warm Rhodes/i }));
    await waitFor(() => expect(singleExportSpy).toHaveBeenCalledTimes(1));

    // New loop reset via native dialog fallback (or showModal when mocked).
    fireEvent.click(screen.getByRole("button", { name: /New Loop/i }));
    expect(await screen.findByTestId("ghost-row")).toHaveTextContent(/rack is empty/i);
    expect(screen.getByText("AI — ADD LAYER")).toBeInTheDocument();
    expect((screen.getByLabelText(/^Bar 1$/i) as HTMLInputElement).value).toBe("");
  }, 15_000);

  it("handles errors, dismisses alert, deletes selected track, and resets via dialog", async () => {
    const showModalSpy = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    });
    const closeSpy = vi.fn(function (this: HTMLDialogElement, value?: string) {
      this.returnValue = value ?? "";
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    });
    HTMLDialogElement.prototype.showModal = showModalSpy;
    HTMLDialogElement.prototype.close = closeSpy;

    vi.spyOn(client, "generateTrack")
      .mockRejectedValueOnce(new Error("Rate limited"))
      .mockResolvedValue({
        track: GENERATED_TRACK,
        usage: {
          model: "qwen/qwen3.8-flash",
          prompt_tokens: 500,
          completion_tokens: 150,
          total_tokens: 650,
          cost_usd: null,
          routed_via: "llm",
          jev_action: null,
        },
      });
    vi.spyOn(client, "refineTrack").mockRejectedValueOnce(new Error("Refine failed"));
    vi.spyOn(client, "downloadLoopMidi").mockRejectedValueOnce(new Error("Export failed"));

    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });

    // Trigger generate error and dismiss it.
    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Rate limited");
    fireEvent.click(screen.getByRole("button", { name: /Dismiss error/i }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    // Generate successfully (non-Jev LLM path), then select the channel.
    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();
    fireEvent.click(rowFor("Warm Rhodes"));
    expect(screen.getByText("AI — REFINE: Warm Rhodes")).toBeInTheDocument();

    // Trigger refine & export errors.
    fireEvent.change(screen.getByLabelText(/Refine Warm Rhodes/i), {
      target: { value: "more syncopation" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Refine$/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Refine failed");
    expect(screen.getByLabelText(/Refine Warm Rhodes/i)).toHaveValue("more syncopation");

    fireEvent.click(screen.getByRole("button", { name: /Export Full MIDI/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Export failed");

    // Confirmation dialog opens when tracks exist; Cancel keeps track, Clear Loop resets.
    fireEvent.click(screen.getByRole("button", { name: /New Loop/i }));
    expect(showModalSpy).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));
    expect(closeSpy).toHaveBeenCalledWith("cancel");
    expect(screen.getByText("Warm Rhodes")).toBeInTheDocument();
    expect(screen.getByText("AI — REFINE: Warm Rhodes")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /New Loop/i }));
    fireEvent.click(screen.getByRole("button", { name: /Clear Loop/i }));
    expect(closeSpy).toHaveBeenCalledWith("confirm");
    expect(await screen.findByTestId("ghost-row")).toHaveTextContent(/rack is empty/i);
    expect(screen.getByText("AI — ADD LAYER")).toBeInTheDocument();
    expect(engineMocks.stop).toHaveBeenCalled();
    expect(screen.getByLabelText(/^Genre$/i)).toHaveValue("auto");
    expect(screen.getByRole("slider", { name: "BPM" })).toHaveTextContent("110.0");
    expect(screen.getByLabelText(/^Key$/i)).toHaveValue("A");
    expect(screen.getByLabelText(/Scale mode/i)).toHaveValue("minor");

    // Re-add, select, and delete the selected track directly.
    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();
    fireEvent.click(rowFor("Warm Rhodes"));
    expect(screen.getByText("AI — REFINE: Warm Rhodes")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Delete Warm Rhodes/i }));
    expect(screen.getByTestId("ghost-row")).toHaveTextContent(/rack is empty/i);
    expect(screen.getByText("AI — ADD LAYER")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Refine Warm Rhodes/i)).not.toBeInTheDocument();
  });

  it("handles config failure, playback errors, ignored keys, and stopping on last track delete", async () => {
    vi.spyOn(client, "fetchConfig").mockRejectedValueOnce(new Error("Backend offline"));
    vi.spyOn(client, "generateTrack").mockResolvedValueOnce({
      track: GENERATED_TRACK,
      usage: {
        model: "deepseek/deepseek-v4.1-flash",
        prompt_tokens: 400,
        completion_tokens: 100,
        total_tokens: 500,
        cost_usd: 0.0001,
        routed_via: "llm",
        jev_action: null,
      },
    });
    vi.spyOn(client, "downloadTrackMidi").mockRejectedValueOnce(new Error("Track export error"));

    render(<App />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Backend offline");

    // Ignored keys when loop is empty.
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "a", code: "KeyA", bubbles: true }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true }));
    expect(engineMocks.start).not.toHaveBeenCalled();

    // Generate track and test single-track export error.
    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Download MIDI for Warm Rhodes/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Track export error");

    // Chord suggest & reference upload errors.
    vi.spyOn(client, "suggestChords").mockRejectedValueOnce(new Error("Chord error"));
    fireEvent.click(screen.getByRole("button", { name: /Suggest Chords/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Chord error");

    vi.spyOn(client, "uploadReferenceMidi").mockRejectedValueOnce(new Error("Upload error"));
    const badFile = new File([new Uint8Array([1, 2, 3])], "bad.mid", { type: "audio/midi" });
    fireEvent.change(screen.getByLabelText(/Upload reference MIDI file/i), {
      target: { files: [badFile] },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Upload error");

    // Playback failure shows error.
    engineMocks.start.mockRejectedValueOnce(new Error("Audio blocked"));
    fireEvent.click(screen.getByRole("button", { name: /^Play$/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Audio blocked");

    // Successful play, then delete last track stops playback.
    engineMocks.start.mockResolvedValueOnce(undefined);
    fireEvent.click(screen.getByRole("button", { name: /^Play$/i }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Stop$/i })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: /Delete Warm Rhodes/i }));
    expect(await screen.findByTestId("ghost-row")).toHaveTextContent(/rack is empty/i);
    expect(engineMocks.stop).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /^Play$/i })).toBeDisabled();
  });

  it("selecting a channel toggles: second click deselects, back button clears, retarget follows clicks", async () => {
    generate(GENERATED_TRACK);
    generate(SECOND_TRACK);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });

    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "bass" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Finger Bass")).toBeInTheDocument();

    const rowA = () => rowFor("Warm Rhodes");
    const rowB = () => rowFor("Finger Bass");
    expect(rowA()).toHaveAttribute("aria-pressed", "false");
    expect(rowB()).toHaveAttribute("aria-pressed", "false");

    // First click selects.
    fireEvent.click(rowA());
    expect(rowA()).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("AI — REFINE: Warm Rhodes")).toBeInTheDocument();

    // Second click on the same row deselects.
    fireEvent.click(rowA());
    expect(rowA()).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("AI — ADD LAYER")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Refine Warm Rhodes/i)).not.toBeInTheDocument();

    // Back button also clears the selection.
    fireEvent.click(rowA());
    expect(screen.getByText("AI — REFINE: Warm Rhodes")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Back to add layer/i }));
    expect(rowA()).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("AI — ADD LAYER")).toBeInTheDocument();

    // Retarget follows the clicked row.
    fireEvent.click(rowA());
    expect(screen.getByText("AI — REFINE: Warm Rhodes")).toBeInTheDocument();
    fireEvent.click(rowB());
    expect(rowA()).toHaveAttribute("aria-pressed", "false");
    expect(rowB()).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("AI — REFINE: Finger Bass")).toBeInTheDocument();
    expect(screen.queryByText("AI — REFINE: Warm Rhodes")).not.toBeInTheDocument();
    expect(screen.getByText("Root-fifth pocket")).toBeInTheDocument();
    expect(screen.getByText("3 notes")).toBeInTheDocument();
  });

  it("deleting the selected channel returns the dock to add mode", async () => {
    generate(GENERATED_TRACK);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });

    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.click(rowFor("Warm Rhodes"));
    expect(screen.getByText("AI — REFINE: Warm Rhodes")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Delete Warm Rhodes/i }));

    expect(await screen.findByTestId("ghost-row")).toHaveTextContent(/rack is empty/i);
    expect(screen.getByText("AI — ADD LAYER")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Refine Warm Rhodes/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Part Prompt/i)).toBeInTheDocument();
  });

  it("selection retargets refine while another track is busy", async () => {
    generate(GENERATED_TRACK);
    generate(SECOND_TRACK);

    let resolveRefine!: (response: TrackGenerationResponse) => void;
    const refinePromise = new Promise<TrackGenerationResponse>((resolve) => {
      resolveRefine = resolve;
    });
    const refineSpy = vi.spyOn(client, "refineTrack").mockReturnValue(refinePromise);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });

    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "bass" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Finger Bass")).toBeInTheDocument();

    // Start refining Warm Rhodes and leave it pending.
    fireEvent.click(rowFor("Warm Rhodes"));
    fireEvent.change(screen.getByLabelText(/Refine Warm Rhodes/i), {
      target: { value: "more syncopation" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Refine$/i }));

    expect(
      await screen.findByRole("status", { name: "Refining Warm Rhodes" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Refine Warm Rhodes/i)).toBeDisabled();
    expect(screen.getByRole("button", { name: /Refining…/i })).toBeDisabled();
    expect(refineSpy).toHaveBeenCalledTimes(1);

    // Retarget to Finger Bass while Warm Rhodes is still busy.
    fireEvent.click(rowFor("Finger Bass"));
    expect(screen.getByText("AI — REFINE: Finger Bass")).toBeInTheDocument();
    expect(
      screen.queryByRole("status", { name: "Refining Finger Bass" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Refining Warm Rhodes" })).toBeInTheDocument();

    const refineBass = screen.getByLabelText(/Refine Finger Bass/i);
    expect(refineBass).toBeEnabled();
    fireEvent.change(refineBass, { target: { value: "add slides" } });
    expect(screen.getByRole("button", { name: /^Refine$/i })).toBeEnabled();

    // Resolve the background refine: the busy row clears and the retarget stays put.
    await act(async () => {
      resolveRefine({
        track: {
          ...GENERATED_TRACK,
          musical_summary: "Am9 to Fmaj7 progression [refined]",
        },
        usage: DEFAULT_USAGE,
      });
      await refinePromise;
    });

    await waitFor(() =>
      expect(
        screen.queryByRole("status", { name: "Refining Warm Rhodes" }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByText("AI — REFINE: Finger Bass")).toBeInTheDocument();
    expect(rowFor("Finger Bass")).toHaveAttribute("aria-pressed", "true");
    expect(refineSpy).toHaveBeenCalledTimes(1);
  });

  it("overlapping refines stay busy until each track's own call settles", async () => {
    generate(GENERATED_TRACK);
    generate(SECOND_TRACK);

    let resolveRhodes!: (response: TrackGenerationResponse) => void;
    let resolveBass!: (response: TrackGenerationResponse) => void;
    const rhodesPromise = new Promise<TrackGenerationResponse>((resolve) => {
      resolveRhodes = resolve;
    });
    const bassPromise = new Promise<TrackGenerationResponse>((resolve) => {
      resolveBass = resolve;
    });
    const refineSpy = vi
      .spyOn(client, "refineTrack")
      .mockReturnValueOnce(rhodesPromise)
      .mockReturnValueOnce(bassPromise);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });

    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "bass" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Finger Bass")).toBeInTheDocument();

    // Start refining Warm Rhodes, then retarget and start Finger Bass while it is in flight.
    fireEvent.click(rowFor("Warm Rhodes"));
    fireEvent.change(screen.getByLabelText(/Refine Warm Rhodes/i), {
      target: { value: "tighten Rhodes" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Refine$/i }));
    expect(
      await screen.findByRole("status", { name: "Refining Warm Rhodes" }),
    ).toBeInTheDocument();

    fireEvent.click(rowFor("Finger Bass"));
    fireEvent.change(screen.getByLabelText(/Refine Finger Bass/i), {
      target: { value: "add bass slides" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Refine$/i }));
    expect(
      await screen.findByRole("status", { name: "Refining Finger Bass" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Refining Warm Rhodes" })).toBeInTheDocument();
    expect(refineSpy).toHaveBeenCalledTimes(2);

    // Resolving Rhodes first must only clear Rhodes; Bass keeps its own busy state.
    await act(async () => {
      resolveRhodes({
        track: {
          ...GENERATED_TRACK,
          musical_summary: "Am9 to Fmaj7 progression [refined]",
        },
        usage: DEFAULT_USAGE,
      });
      await rhodesPromise;
    });

    expect(
      screen.queryByRole("status", { name: "Refining Warm Rhodes" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Refining Finger Bass" })).toBeInTheDocument();
    expect(screen.getByLabelText(/Refine Finger Bass/i)).toBeDisabled();
    expect(screen.getByRole("button", { name: /Refining…/i })).toBeDisabled();

    await act(async () => {
      resolveBass({
        track: {
          ...SECOND_TRACK,
          musical_summary: "Root-fifth pocket [refined]",
        },
        usage: DEFAULT_USAGE,
      });
      await bassPromise;
    });

    await waitFor(() =>
      expect(
        screen.queryByRole("status", { name: "Refining Finger Bass" }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByLabelText(/Refine Finger Bass/i)).toBeEnabled();
  });

  it("space toggles play while a channel row is focused", async () => {
    generate(GENERATED_TRACK);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });

    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    const row = rowFor("Warm Rhodes");
    row.focus();
    expect(row).toHaveFocus();

    const playButton = () => screen.getByRole("button", { name: /^Play$/i });
    const stopButton = () => screen.getByRole("button", { name: /^Stop$/i });

    // Space while the row is focused starts playback and must NOT select the row.
    fireEvent.keyDown(row, { key: " ", code: "Space" });
    await waitFor(() => expect(stopButton()).toBeEnabled());
    expect(engineMocks.start).toHaveBeenCalledTimes(1);
    expect(row).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByText("AI — REFINE: Warm Rhodes")).not.toBeInTheDocument();

    // Space again stops playback; still no selection.
    fireEvent.keyDown(row, { key: " ", code: "Space" });
    await waitFor(() => expect(playButton()).toBeEnabled());
    expect(engineMocks.stop).toHaveBeenCalledTimes(1);
    expect(row).toHaveAttribute("aria-pressed", "false");

    // Enter does select while the row is focused.
    fireEvent.keyDown(row, { key: "Enter" });
    expect(row).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("AI — REFINE: Warm Rhodes")).toBeInTheDocument();
  });

  it("shifts part octaves for playback and export without clobbering refine undo", async () => {
    generate(GENERATED_TRACK);
    const refineSpy = vi.spyOn(client, "refineTrack").mockResolvedValueOnce({
      track: {
        ...GENERATED_TRACK,
        musical_summary: "Am9 to Fmaj7 progression [softer]",
        notes: GENERATED_TRACK.notes.map((n) => ({ ...n, velocity: 60 })),
      },
      usage: DEFAULT_USAGE,
    });
    const trackExportSpy = vi.spyOn(client, "downloadTrackMidi").mockResolvedValue(undefined);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });

    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "lush chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();
    expect(screen.getByText("A3\u2013C4")).toBeInTheDocument();

    // Refine first so an Undo snapshot exists, then shift octave up.
    fireEvent.click(rowFor("Warm Rhodes"));
    fireEvent.change(screen.getByLabelText(/Refine Warm Rhodes/i), {
      target: { value: "softer" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Refine$/i }));
    expect(await screen.findByText(/\[softer\]/)).toBeInTheDocument();
    expect(refineSpy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Octave up for Warm Rhodes" }));
    expect(screen.getByText("A4\u2013C5")).toBeInTheDocument();
    const lastEngineUpdate = engineMocks.updateState.mock.calls.at(-1)?.[0] as {
      tracks: TrackData[];
    };
    expect(lastEngineUpdate.tracks[0]?.notes.map((n) => n.midi)).toEqual([69, 72]);

    fireEvent.click(screen.getByRole("button", { name: "Download MIDI for Warm Rhodes" }));
    await waitFor(() => expect(trackExportSpy).toHaveBeenCalledTimes(1));
    expect(trackExportSpy.mock.calls[0]?.[1].notes.map((n) => n.midi)).toEqual([69, 72]);

    fireEvent.click(screen.getByRole("button", { name: "Octave down for Warm Rhodes" }));
    expect(screen.getByText("A3\u2013C4")).toBeInTheDocument();

    // Undo still reverts to pre-refine track (not clobbered by octave shifts).
    fireEvent.click(screen.getByRole("button", { name: "Octave up for Warm Rhodes" }));
    expect(screen.getByText("A4\u2013C5")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Undo Warm Rhodes/i }));
    expect(screen.getByText("Am9 to Fmaj7 progression")).toBeInTheDocument();
    expect(screen.getByText("A3\u2013C4")).toBeInTheDocument();
  });

  it("regenerates a part in place from its original prompt, preserving id and live mixer state", async () => {
    let resolveRegen!: (response: TrackGenerationResponse) => void;
    const regenPromise = new Promise<TrackGenerationResponse>((resolve) => {
      resolveRegen = resolve;
    });

    const genSpy = vi
      .spyOn(client, "generateTrack")
      .mockResolvedValueOnce(makeResponse(GENERATED_TRACK))
      .mockResolvedValueOnce(makeResponse(SECOND_TRACK))
      .mockReturnValueOnce(regenPromise);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });

    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "lush chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "bass" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Finger Bass")).toBeInTheDocument();

    fireEvent.click(rowFor("Warm Rhodes"));
    fireEvent.click(screen.getByRole("button", { name: "Regenerate Warm Rhodes" }));

    expect(
      await screen.findByRole("status", { name: "Regenerating Warm Rhodes" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Refine Warm Rhodes/i)).toBeDisabled();
    expect(genSpy).toHaveBeenCalledTimes(3);
    expect(genSpy.mock.calls[2]?.[0]).toMatchObject({
      prompt: "lush chords",
      instrument_id: "electric_piano_1",
      existing_tracks: [SECOND_TRACK],
      reference_id: "auto",
    });

    // Toggle mute while regeneration is in flight.
    fireEvent.click(screen.getByLabelText("Mute Warm Rhodes"));
    expect(screen.getByLabelText("Mute Warm Rhodes")).toHaveAttribute("aria-pressed", "true");

    await act(async () => {
      resolveRegen({
        track: {
          ...GENERATED_TRACK,
          id: "brand-new-backend-id",
          name: "Fresh Rhodes",
          musical_summary: "New Fmaj9 turnaround",
          muted: false,
          notes: [{ midi: 65, pitch: "F4", start_beat: 0, duration_beats: 2, velocity: 90 }],
        },
        usage: DEFAULT_USAGE,
      });
      await regenPromise;
    });

    expect(await screen.findByText("Fresh Rhodes")).toBeInTheDocument();
    expect(screen.getByText("AI — REFINE: Fresh Rhodes")).toBeInTheDocument();
    expect(screen.getByLabelText("Mute Fresh Rhodes")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("F4")).toBeInTheDocument();

    // Undo restores the previous take.
    fireEvent.click(screen.getByRole("button", { name: "Undo Fresh Rhodes" }));
    expect(screen.getByText("Warm Rhodes")).toBeInTheDocument();
    expect(screen.getByText("A3\u2013C4")).toBeInTheDocument();
  });

  it("handles regenerate errors, legacy prompt fallback, and deleted-while-inflight safely", async () => {
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    });
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement, value?: string) {
      this.returnValue = value ?? "";
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    });

    const legacyTrack: TrackData = {
      ...GENERATED_TRACK,
      id: "legacy-1",
      name: "Legacy Rhodes",
      prompt: "",
      musical_summary: "Legacy summary chords",
    };
    const namelessFallbackTrack: TrackData = {
      ...GENERATED_TRACK,
      id: "legacy-2",
      name: "Fallback Pad",
      prompt: "",
      musical_summary: "",
    };

    let resolveLate!: (response: TrackGenerationResponse) => void;
    const latePromise = new Promise<TrackGenerationResponse>((resolve) => {
      resolveLate = resolve;
    });

    const genSpy = vi
      .spyOn(client, "generateTrack")
      .mockResolvedValueOnce(makeResponse(legacyTrack))
      .mockResolvedValueOnce(makeResponse(namelessFallbackTrack))
      .mockRejectedValueOnce(new Error("Regenerate failed"))
      .mockResolvedValueOnce(makeResponse({ ...namelessFallbackTrack, name: "Fallback Pad v2" }))
      .mockReturnValueOnce(latePromise);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });

    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "seed 1" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Legacy Rhodes")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "seed 2" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Fallback Pad")).toBeInTheDocument();

    // First regenerate fails and falls back to musical_summary.
    fireEvent.click(screen.getByRole("button", { name: "Regenerate Legacy Rhodes" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Regenerate failed");
    expect(genSpy.mock.calls[2]?.[0].prompt).toBe("Legacy summary chords");
    expect(
      screen.queryByRole("status", { name: "Regenerating Legacy Rhodes" }),
    ).not.toBeInTheDocument();

    // Second regenerate uses name fallback when both prompt and musical_summary are empty.
    fireEvent.click(screen.getByRole("button", { name: "Regenerate Fallback Pad" }));
    await waitFor(() => expect(genSpy).toHaveBeenCalledTimes(4));
    expect(genSpy.mock.calls[3]?.[0].prompt).toBe("Fallback Pad");

    // Start regenerate on Legacy Rhodes and reset loop via New Loop before the response arrives.
    fireEvent.click(screen.getByRole("button", { name: "Regenerate Legacy Rhodes" }));
    expect(
      await screen.findByRole("status", { name: "Regenerating Legacy Rhodes" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete Legacy Rhodes" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /New Loop/i }));
    fireEvent.click(screen.getByRole("button", { name: /Clear Loop/i }));
    expect(await screen.findByTestId("ghost-row")).toHaveTextContent(/rack is empty/i);

    await act(async () => {
      resolveLate(makeResponse({ ...legacyTrack, name: "Ghost Revival" }));
      await latePromise;
    });
    expect(screen.queryByText("Ghost Revival")).not.toBeInTheDocument();
    expect(screen.getByTestId("ghost-row")).toBeInTheDocument();
  });

  it("extends a 4-bar track independently to 8 bars with ghosted 4-bar siblings, undo, and live mixer preservation", async () => {
    let resolveExtend!: (response: TrackGenerationResponse) => void;
    const extendPromise = new Promise<TrackGenerationResponse>((resolve) => {
      resolveExtend = resolve;
    });

    const genSpy = vi
      .spyOn(client, "generateTrack")
      .mockResolvedValueOnce(makeResponse(GENERATED_TRACK))
      .mockResolvedValueOnce(makeResponse(SECOND_TRACK))
      .mockResolvedValueOnce(
        makeResponse({
          ...GENERATED_TRACK,
          bars: 8,
          name: "Warm Rhodes Regen 8B",
        }),
      );
    const extendSpy = vi.spyOn(client, "extendTrack").mockReturnValueOnce(extendPromise);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });

    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "lush chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "bass" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Finger Bass")).toBeInTheDocument();
    expect(screen.getByText("CHANNEL RACK — 4 BARS")).toBeInTheDocument();

    // Select Warm Rhodes and click +4 extend.
    fireEvent.click(rowFor("Warm Rhodes"));
    fireEvent.click(screen.getByRole("button", { name: "Extend Warm Rhodes to 8 bars" }));

    expect(
      await screen.findByRole("status", { name: "Extending Warm Rhodes" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Refine Warm Rhodes/i)).toBeDisabled();
    expect(extendSpy).toHaveBeenCalledTimes(1);
    expect(extendSpy.mock.calls[0]?.[0]).not.toHaveProperty("model");
    expect(extendSpy.mock.calls[0]?.[0]).toMatchObject({
      target_track: GENERATED_TRACK,
      other_tracks: [SECOND_TRACK],
      reference_id: "auto",
    });

    // Mutate mixer state while extend is in flight.
    fireEvent.click(screen.getByLabelText("Mute Warm Rhodes"));
    expect(screen.getByLabelText("Mute Warm Rhodes")).toHaveAttribute("aria-pressed", "true");

    await act(async () => {
      resolveExtend({
        track: {
          ...GENERATED_TRACK,
          bars: 8,
          muted: false,
          musical_summary: "8-bar A-A' chords with bar-8 lift",
          notes: [
            ...GENERATED_TRACK.notes,
            { midi: 64, pitch: "E4", start_beat: 16, duration_beats: 2, velocity: 86 },
          ],
        },
        usage: {
          ...DEFAULT_USAGE,
          routed_via: "llm",
          jev_action: null,
          total_tokens: 420,
        },
      });
      await extendPromise;
    });

    // Rack expands to 8 bars; Rhodes shows 8B and preserves mute; Bass stays 4b with ghosted repeat.
    expect(await screen.findByText("CHANNEL RACK — 8 BARS")).toBeInTheDocument();
    expect(screen.getByLabelText("8-bar track")).toHaveTextContent("8B");
    expect(screen.getByLabelText("Mute Warm Rhodes")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Extend Finger Bass to 8 bars" })).toBeEnabled();
    expect(screen.getByTestId("loop-repeat-overlay")).toBeInTheDocument();
    expect(screen.getByText("8 bars")).toBeInTheDocument();

    // Regenerating the 8-bar track while toolbar is still 4 Bars preserves bars=8.
    fireEvent.click(screen.getByRole("button", { name: "Regenerate Warm Rhodes" }));
    await waitFor(() => expect(genSpy).toHaveBeenCalledTimes(3));
    expect(genSpy.mock.calls[2]?.[0].settings.bars).toBe(8);
    expect(await screen.findByText("Warm Rhodes Regen 8B")).toBeInTheDocument();

    // Undo restores the 8-bar extended track, and another Undo isn't needed — verify extend Undo directly on a fresh extend:
    fireEvent.click(screen.getByRole("button", { name: "Undo Warm Rhodes Regen 8B" }));
    expect(screen.getByText("Warm Rhodes")).toBeInTheDocument();
  });

  it("reverts rack to 4 bars on extend Undo, handles extend errors, and ignores late extend after reset", async () => {
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    });
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement, value?: string) {
      this.returnValue = value ?? "";
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    });

    let resolveLate!: (response: TrackGenerationResponse) => void;
    const latePromise = new Promise<TrackGenerationResponse>((resolve) => {
      resolveLate = resolve;
    });

    vi.spyOn(client, "generateTrack").mockResolvedValueOnce(makeResponse(GENERATED_TRACK));
    vi.spyOn(client, "extendTrack")
      .mockRejectedValueOnce(new Error("Extend failed"))
      .mockResolvedValueOnce(
        makeResponse({
          ...GENERATED_TRACK,
          bars: 8,
          notes: [
            ...GENERATED_TRACK.notes,
            { midi: 64, pitch: "E4", start_beat: 16, duration_beats: 2, velocity: 85 },
          ],
        }),
      )
      .mockReturnValueOnce(latePromise);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });
    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    // Error keeps track at 4 bars and shows alert.
    fireEvent.click(screen.getByRole("button", { name: "Extend Warm Rhodes to 8 bars" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Extend failed");
    expect(screen.getByText("CHANNEL RACK — 4 BARS")).toBeInTheDocument();

    // Successful extend expands to 8 bars, then Undo collapses back to 4 bars.
    fireEvent.click(screen.getByRole("button", { name: "Extend Warm Rhodes to 8 bars" }));
    expect(await screen.findByText("CHANNEL RACK — 8 BARS")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Undo Warm Rhodes" }));
    expect(screen.getByText("CHANNEL RACK — 4 BARS")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Extend Warm Rhodes to 8 bars" })).toBeEnabled();

    // Reset loop while extend is in flight -> late resolve is discarded cleanly.
    fireEvent.click(screen.getByRole("button", { name: "Extend Warm Rhodes to 8 bars" }));
    expect(
      await screen.findByRole("status", { name: "Extending Warm Rhodes" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /New Loop/i }));
    fireEvent.click(screen.getByRole("button", { name: /Clear Loop/i }));
    expect(await screen.findByTestId("ghost-row")).toBeInTheDocument();

    await act(async () => {
      resolveLate(makeResponse({ ...GENERATED_TRACK, bars: 8, name: "Ghost Extended" }));
      await latePromise;
    });
    expect(screen.queryByText("Ghost Extended")).not.toBeInTheDocument();
    expect(screen.getByTestId("ghost-row")).toBeInTheDocument();
  });

  it("saves new arrangements, overwrites cleanly, renames, and loads over a dirty playing workspace", async () => {
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    });
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement, value?: string) {
      this.returnValue = value ?? "";
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    });

    const savedOne = {
      id: "arr-1",
      name: "Midnight Rhodes",
      created_at: "2026-12-02T20:00:00Z",
      updated_at: "2026-12-02T20:00:00Z",
      settings: {
        key_root: "A",
        key_mode: "minor" as const,
        bpm: 110,
        bars: 4 as const,
        genre: "auto",
        swing: 0,
        swing_grid: "16th" as const,
        humanize: 0,
        chords: [],
      },
      tracks: [GENERATED_TRACK],
      drums_enabled: false,
      drum_variation: "A" as const,
      drum_volume: 0.75,
    };
    const savedTwo = {
      id: "arr-2",
      name: "Funk Jam",
      created_at: "2026-12-02T19:00:00Z",
      updated_at: "2026-12-02T19:00:00Z",
      settings: {
        key_root: "D",
        key_mode: "dorian" as const,
        bpm: 104,
        bars: 4 as const,
        genre: "auto",
        swing: 0,
        swing_grid: "16th" as const,
        humanize: 0,
        chords: ["Dm9"],
      },
      tracks: [SECOND_TRACK],
      metronome_enabled: true,
      drums_enabled: false,
      drum_variation: "A" as const,
      drum_volume: 0.75,
    };
    vi.spyOn(client, "listArrangements").mockResolvedValue([
      {
        id: "arr-2",
        name: "Funk Jam",
        created_at: savedTwo.created_at,
        updated_at: savedTwo.updated_at,
        key_root: "D",
        key_mode: "dorian",
        bpm: 104,
        bars: 4,
        genre: "auto",
        track_count: 1,
      },
    ]);
    const createSpy = vi.spyOn(client, "createArrangement").mockResolvedValueOnce(savedOne);
    const updateSpy = vi
      .spyOn(client, "updateArrangement")
      .mockResolvedValueOnce({
        ...savedOne,
        updated_at: "2026-12-02T20:05:00Z",
        settings: { ...savedOne.settings, bpm: 111 },
      });
    const renameSpy = vi.spyOn(client, "renameArrangement").mockResolvedValueOnce({
      id: "arr-1",
      name: "Midnight Rhodes v2",
      created_at: savedOne.created_at,
      updated_at: "2026-12-02T20:06:00Z",
      key_root: "A",
      key_mode: "minor",
      bpm: 111,
      bars: 4,
      genre: "auto",
      track_count: 1,
    });
    const getSpy = vi.spyOn(client, "getArrangement").mockResolvedValueOnce(savedTwo);
    generate(GENERATED_TRACK);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });
    expect(await screen.findByRole("button", { name: "Library (1)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

    // Generate a track and save it with a custom name.
    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "lush chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const nameInput = screen.getByLabelText("Arrangement name");
    expect(nameInput).toHaveValue("A Minor · 110 BPM");
    fireEvent.change(nameInput, { target: { value: "Midnight Rhodes" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Arrangement" }));

    await waitFor(() => expect(createSpy).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Midnight Rhodes")).toBeInTheDocument();
    expect(screen.queryByLabelText("Unsaved changes")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Library (2)" })).toBeInTheDocument();

    // Edit BPM -> shows unsaved marker; click Save -> overwrites directly without modal.
    fireEvent.click(screen.getByRole("button", { name: "Increase BPM" }));
    expect(screen.getByLabelText("Unsaved changes")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(updateSpy).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByLabelText("Unsaved changes")).not.toBeInTheDocument());

    // Rename active arrangement in Library -> header syncs.
    fireEvent.click(screen.getByRole("button", { name: "Library (2)" }));
    fireEvent.click(screen.getByRole("button", { name: "Rename Midnight Rhodes" }));
    fireEvent.change(screen.getByLabelText("New name for Midnight Rhodes"), {
      target: { value: "Midnight Rhodes v2" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save rename" }));
    await waitFor(() => expect(renameSpy).toHaveBeenCalledWith("arr-1", "Midnight Rhodes v2"));
    expect(screen.getAllByText("Midnight Rhodes v2").length).toBeGreaterThanOrEqual(1);
    fireEvent.click(screen.getByRole("button", { name: "Close dialog" }));

    // Dirty the workspace and start playing, then load Funk Jam with dirty confirm.
    fireEvent.click(screen.getByRole("button", { name: "Increase BPM" }));
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Stop" })).toBeEnabled());

    fireEvent.click(screen.getByRole("button", { name: "Library (2)" }));
    fireEvent.click(screen.getByRole("button", { name: "Load Funk Jam" }));
    expect(screen.getByText(/Replace unsaved changes/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Confirm load Funk Jam" }));

    await waitFor(() => expect(getSpy).toHaveBeenCalledWith("arr-2"));
    expect(await screen.findByText("Finger Bass")).toBeInTheDocument();
    expect(screen.queryByText("Warm Rhodes")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Play" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Stop" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Unsaved changes")).not.toBeInTheDocument();
  });

  it("handles 404 fallback on overwrite Save and detaches cleanly when deleting active arrangement", async () => {
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    });
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement, value?: string) {
      this.returnValue = value ?? "";
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    });

    const saved = {
      id: "arr-old",
      name: "Old Save",
      created_at: "2026-12-02T20:00:00Z",
      updated_at: "2026-12-02T20:00:00Z",
      settings: {
        key_root: "A",
        key_mode: "minor" as const,
        bpm: 110,
        bars: 4 as const,
        genre: "auto",
        swing: 0,
        swing_grid: "16th" as const,
        humanize: 0,
        chords: [],
      },
      tracks: [GENERATED_TRACK],
      metronome_enabled: false,
    };

    vi.spyOn(client, "createArrangement")
      .mockResolvedValueOnce(saved)
      .mockResolvedValueOnce({ ...saved, id: "arr-recreated" });
    vi.spyOn(client, "updateArrangement").mockRejectedValueOnce(
      new client.ApiError("Saved arrangement not found.", 404),
    );
    const deleteSpy = vi.spyOn(client, "deleteArrangement").mockResolvedValueOnce(undefined);
    generate(GENERATED_TRACK);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });
    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    // Initial save.
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.change(screen.getByLabelText("Arrangement name"), { target: { value: "Old Save" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Arrangement" }));
    expect(await screen.findByText("Old Save")).toBeInTheDocument();

    // Simulate external file deletion -> overwrite Save gets 404 -> falls back to save-new pre-filled with "Old Save".
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const recreateInput = await screen.findByLabelText("Arrangement name");
    expect(recreateInput).toHaveValue("Old Save");
    fireEvent.click(screen.getByRole("button", { name: "Save Arrangement" }));
    expect(await screen.findByText("Old Save")).toBeInTheDocument();

    // Delete the active arrangement in Library -> header clears active name, tracks remain in rack.
    fireEvent.click(screen.getByRole("button", { name: "Library (1)" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete Old Save" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm delete Old Save" }));
    await waitFor(() => expect(deleteSpy).toHaveBeenCalledWith("arr-recreated"));
    expect(screen.queryByText("Old Save")).not.toBeInTheDocument();
    expect(screen.getByText("Warm Rhodes")).toBeInTheDocument();
  });

  it("ignores global Spacebar playback shortcut while a modal dialog is open", async () => {
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    });
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement, value?: string) {
      this.returnValue = value ?? "";
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    });

    generate(GENERATED_TRACK);
    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });

    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Library" }));
    const closeBtn = screen.getByRole("button", { name: "Close dialog" });
    closeBtn.focus();
    const spaceEvent = new KeyboardEvent("keydown", {
      key: " ",
      code: "Space",
      bubbles: true,
      cancelable: true,
    });
    closeBtn.dispatchEvent(spaceEvent);

    expect(spaceEvent.defaultPrevented).toBe(false);
    expect(engineMocks.start).not.toHaveBeenCalled();
  });

  it("prevents Spacebar keyup button activation after global shortcut toggles focused Play/Stop button", async () => {
    generate(GENERATED_TRACK);
    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });

    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    const transportButton = screen.getByRole("button", { name: /^Play$/i });
    transportButton.focus();
    fireEvent.click(transportButton);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Stop$/i })).toBeEnabled(),
    );

    const keyDownEvent = new KeyboardEvent("keydown", {
      key: " ",
      code: "Space",
      bubbles: true,
      cancelable: true,
    });
    transportButton.dispatchEvent(keyDownEvent);
    expect(keyDownEvent.defaultPrevented).toBe(true);
    await waitFor(() => expect(engineMocks.stop).toHaveBeenCalledTimes(1));

    const keyUpEvent = new KeyboardEvent("keyup", {
      key: " ",
      code: "Space",
      bubbles: true,
      cancelable: true,
    });
    transportButton.dispatchEvent(keyUpEvent);
    expect(keyUpEvent.defaultPrevented).toBe(true);
  });

  it("auto-refreshes quick-idea chips after generating tracks and resets on loop clear/delete while ignoring late responses", async () => {
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    });
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement, value?: string) {
      this.returnValue = value ?? "";
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    });

    vi.spyOn(client, "fetchConfig").mockResolvedValue({
      ...MOCK_CONFIG,
      api_key_configured: true,
    });

    let resolveFirstSuggest!: (value: SuggestIdeasResponse) => void;
    const firstSuggestPromise = new Promise<SuggestIdeasResponse>((resolve) => {
      resolveFirstSuggest = resolve;
    });
    let resolveStaleSuggest!: (value: SuggestIdeasResponse) => void;
    const staleSuggestPromise = new Promise<SuggestIdeasResponse>((resolve) => {
      resolveStaleSuggest = resolve;
    });

    const suggestIdeasSpy = vi
      .spyOn(client, "suggestIdeas")
      .mockReturnValueOnce(firstSuggestPromise)
      .mockReturnValueOnce(staleSuggestPromise);

    generate(GENERATED_TRACK);
    generate(SECOND_TRACK);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });
    expect(suggestIdeasSpy).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Neo-soul chords" })).toBeInTheDocument();

    // Generating first track triggers background suggestIdeas with existing_tracks.
    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "lush chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    await waitFor(() => expect(suggestIdeasSpy).toHaveBeenCalledTimes(1));
    expect(suggestIdeasSpy.mock.calls[0]?.[0]).toMatchObject({
      existing_tracks: [GENERATED_TRACK],
    });
    expect(suggestIdeasSpy.mock.calls[0]?.[1]).toBeInstanceOf(AbortSignal);

    await act(async () => {
      resolveFirstSuggest({
        ideas: [
          {
            label: "Walking bass",
            instrument_id: "electric_bass_finger",
            prompt: "Lock a walking bassline under the Rhodes chords",
          },
        ],
        model_used: "openai/gpt-5.4-nano",
        fallback_used: false,
      });
      await firstSuggestPromise;
    });

    expect(await screen.findByRole("button", { name: "Walking bass" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Neo-soul chords" })).not.toBeInTheDocument();

    // Generate second track, triggering an in-flight suggestion request, then clear loop before it settles.
    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "bass" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Finger Bass")).toBeInTheDocument();
    await waitFor(() => expect(suggestIdeasSpy).toHaveBeenCalledTimes(2));
    const staleSignal = suggestIdeasSpy.mock.calls[1]?.[1];
    expect(staleSignal?.aborted).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: /New Loop/i }));
    fireEvent.click(screen.getByRole("button", { name: /Clear Loop/i }));
    expect(await screen.findByTestId("ghost-row")).toBeInTheDocument();
    expect(staleSignal?.aborted).toBe(true);
    expect(screen.getByRole("button", { name: "Neo-soul chords" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Walking bass" })).not.toBeInTheDocument();

    // Resolving the stale response afterwards must NOT overwrite QUICK_IDEAS.
    await act(async () => {
      resolveStaleSuggest({
        ideas: [
          {
            label: "Stale ghost idea",
            instrument_id: "electric_piano_1",
            prompt: "Should be ignored",
          },
        ],
        model_used: "openai/gpt-5.4-nano",
        fallback_used: false,
      });
      await staleSuggestPromise;
    });
    expect(screen.queryByRole("button", { name: "Stale ghost idea" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Neo-soul chords" })).toBeInTheDocument();
  });

  it("manual refresh passes current chip labels as exclude_labels even with zero tracks and resets on last track delete", async () => {
    vi.spyOn(client, "fetchConfig").mockResolvedValue({
      ...MOCK_CONFIG,
      api_key_configured: true,
    });

    const suggestIdeasSpy = vi
      .spyOn(client, "suggestIdeas")
      .mockResolvedValueOnce({
        ideas: [
          {
            label: "Bouncy clav",
            instrument_id: "electric_piano_1",
            prompt: "Syncopated funk clavinet comp",
          },
        ],
        model_used: null,
        fallback_used: true,
      })
      .mockResolvedValueOnce({
        ideas: [
          {
            label: "Sub bass drop",
            instrument_id: "electric_bass_finger",
            prompt: "Deep sub bass groove",
          },
        ],
        model_used: "openai/gpt-5.4-nano",
        fallback_used: false,
      });
    generate(GENERATED_TRACK);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });

    // Manual refresh works even when tracks.length === 0 and excludes current labels.
    fireEvent.click(screen.getByRole("button", { name: "Refresh prompt ideas" }));
    await waitFor(() => expect(suggestIdeasSpy).toHaveBeenCalledTimes(1));
    expect(suggestIdeasSpy.mock.calls[0]?.[0]).toMatchObject({
      existing_tracks: [],
      exclude_labels: ["Neo-soul chords", "Pocket bass", "Top-line lead", "Warm pad bed"],
    });
    expect(await screen.findByRole("button", { name: "Bouncy clav" })).toBeInTheDocument();

    // Generate a track -> auto-refreshes -> then delete last track -> resets back to QUICK_IDEAS.
    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Sub bass drop" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Delete Warm Rhodes/i }));
    expect(await screen.findByTestId("ghost-row")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Neo-soul chords" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sub bass drop" })).not.toBeInTheDocument();
  });

  it("previews chords with active bar highlight, stops main playback, and cancels on transport/reset/clear/load", async () => {
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    });
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement, value?: string) {
      this.returnValue = value ?? "";
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    });

    const savedArrangement = {
      id: "arr-preview",
      name: "Saved Groove",
      created_at: "2026-12-02T20:00:00Z",
      updated_at: "2026-12-02T20:00:00Z",
      settings: {
        key_root: "C",
        key_mode: "major" as const,
        bpm: 96,
        bars: 4 as const,
        genre: "auto",
        swing: 0,
        swing_grid: "16th" as const,
        humanize: 0,
        chords: ["Cmaj9", "Am9", "Dm9", "G13"],
      },
      tracks: [GENERATED_TRACK],
      metronome_enabled: false,
    };
    vi.spyOn(client, "listArrangements").mockResolvedValue([
      {
        id: savedArrangement.id,
        name: savedArrangement.name,
        created_at: savedArrangement.created_at,
        updated_at: savedArrangement.updated_at,
        key_root: "C",
        key_mode: "major",
        bpm: 96,
        bars: 4,
        genre: "auto",
        track_count: 1,
      },
    ]);
    vi.spyOn(client, "getArrangement").mockResolvedValueOnce(savedArrangement);
    generate(GENERATED_TRACK);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });

    // Disabled when no chords exist.
    expect(screen.getByRole("button", { name: "Preview chord progression" })).toBeDisabled();

    // Enter chords and generate a track so we can test transport interaction too.
    fireEvent.change(screen.getByLabelText("Bar 1"), { target: { value: "Am9" } });
    fireEvent.change(screen.getByLabelText("Bar 2"), { target: { value: "Fmaj7" } });
    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    // Start main playback first, then start chord preview -> stops main playback.
    fireEvent.click(screen.getByRole("button", { name: /^Play$/i }));
    await waitFor(() => expect(screen.getByRole("button", { name: /^Stop$/i })).toBeEnabled());

    fireEvent.click(screen.getByRole("button", { name: "Preview chord progression" }));
    expect(engineMocks.stop).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: /^Play$/i })).toBeEnabled();
    await waitFor(() => expect(engineMocks.previewChords).toHaveBeenCalledTimes(1));
    expect(engineMocks.previewChords.mock.calls[0]?.[0]).toEqual(["Am9", "Fmaj7", "", ""]);
    expect(engineMocks.previewChords.mock.calls[0]?.[1]).toMatchObject({
      bars: 4,
      bpm: 110,
    });
    expect(screen.getByRole("button", { name: "Stop chord preview" })).toBeInTheDocument();

    // Active bar highlight follows onBarChange and clears on onComplete.
    const firstCallOpts = engineMocks.previewChords.mock.calls[0]?.[1] as {
      onBarChange?: (barIndex: number | null) => void;
      onComplete?: () => void;
    };
    act(() => {
      firstCallOpts.onBarChange?.(1);
    });
    expect(screen.getByLabelText("Bar 2")).toHaveClass("border-[var(--mc-orange)]");

    act(() => {
      firstCallOpts.onComplete?.();
    });
    expect(screen.getByRole("button", { name: "Preview chord progression" })).toBeInTheDocument();
    expect(screen.getByLabelText("Bar 2")).not.toHaveClass("border-[var(--mc-orange)]");

    // Clicking Stop chord preview stops active preview.
    fireEvent.click(screen.getByRole("button", { name: "Preview chord progression" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Stop chord preview" })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Stop chord preview" }));
    expect(engineMocks.stopPreview).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Preview chord progression" })).toBeInTheDocument();

    // Starting main Play stops active chord preview.
    fireEvent.click(screen.getByRole("button", { name: "Preview chord progression" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Stop chord preview" })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: /^Play$/i }));
    await waitFor(() => expect(engineMocks.start).toHaveBeenCalledTimes(2));
    expect(engineMocks.stopPreview).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: "Preview chord progression" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Stop$/i }));

    // Changing bars stops active chord preview.
    fireEvent.click(screen.getByRole("button", { name: "Preview chord progression" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Stop chord preview" })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: "8 Bars" }));
    expect(engineMocks.stopPreview).toHaveBeenCalledTimes(3);
    expect(screen.getByRole("button", { name: "Preview chord progression" })).toBeInTheDocument();

    // Loading an arrangement stops active chord preview.
    fireEvent.click(screen.getByRole("button", { name: "Preview chord progression" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Stop chord preview" })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Library (1)" }));
    fireEvent.click(screen.getByRole("button", { name: "Load Saved Groove" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm load Saved Groove" }));
    await waitFor(() => expect(screen.getByText("Saved Groove")).toBeInTheDocument());
    expect(engineMocks.stopPreview).toHaveBeenCalledTimes(4);
    expect(screen.getByRole("button", { name: "Preview chord progression" })).toBeInTheDocument();

    // Clearing chords stops active chord preview.
    fireEvent.click(screen.getByRole("button", { name: "Preview chord progression" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Stop chord preview" })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Clear chord chart" }));
    expect(engineMocks.stopPreview).toHaveBeenCalledTimes(5);
    expect(screen.getByRole("button", { name: "Preview chord progression" })).toBeDisabled();

    // New Loop stops active chord preview.
    fireEvent.change(screen.getByLabelText("Bar 1"), { target: { value: "Dm9" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview chord progression" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Stop chord preview" })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: /New Loop/i }));
    fireEvent.click(screen.getByRole("button", { name: /Clear Loop/i }));
    expect(await screen.findByTestId("ghost-row")).toBeInTheDocument();
    expect(engineMocks.stopPreview).toHaveBeenCalledTimes(6);
    expect(screen.getByRole("button", { name: "Preview chord progression" })).toBeDisabled();
  });

  it("resets cleanly when previewChords returns false and ignores stale callbacks after stop", async () => {
    let resolvePending!: (started: boolean) => void;
    const pendingPromise = new Promise<boolean>((resolve) => {
      resolvePending = resolve;
    });
    engineMocks.previewChords
      .mockResolvedValueOnce(false)
      .mockReturnValueOnce(pendingPromise);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });

    fireEvent.change(screen.getByLabelText("Bar 1"), { target: { value: "???bad" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview chord progression" }));

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Preview chord progression" })).toBeEnabled(),
    );
    expect(screen.queryByRole("button", { name: "Stop chord preview" })).not.toBeInTheDocument();

    // Start a second preview, cancel via Clear before previewChords resolves, then resolve late.
    fireEvent.change(screen.getByLabelText("Bar 1"), { target: { value: "Cm9" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview chord progression" }));
    expect(screen.getByRole("button", { name: "Stop chord preview" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Clear chord chart" }));
    expect(engineMocks.stopPreview).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Preview chord progression" })).toBeDisabled();

    const secondCallOpts = engineMocks.previewChords.mock.calls[1]?.[1] as {
      onBarChange?: (barIndex: number | null) => void;
    };
    await act(async () => {
      resolvePending(true);
      await pendingPromise;
    });
    act(() => {
      secondCallOpts.onBarChange?.(0);
    });

    expect(screen.getByRole("button", { name: "Preview chord progression" })).toBeDisabled();
    expect(screen.getByLabelText("Bar 1")).not.toHaveClass("border-[var(--mc-orange)]");
  });

  it("stops active chord preview when Shuffle Chords replaces the chart", async () => {
    const suggestSpy = vi.spyOn(client, "suggestChords").mockResolvedValueOnce({
      chords: ["Dm9", "G13", "Cmaj9", "A7b9"],
      chord_tones: [],
      genre_used: "lofi_neosoul",
    });

    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });

    fireEvent.change(screen.getByLabelText("Bar 1"), { target: { value: "Am9" } });
    fireEvent.change(screen.getByLabelText("Bar 2"), { target: { value: "Fmaj7" } });

    fireEvent.click(screen.getByRole("button", { name: "Preview chord progression" }));
    await waitFor(() => expect(engineMocks.previewChords).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "Stop chord preview" })).toBeInTheDocument();

    const callOpts = engineMocks.previewChords.mock.calls[0]?.[1] as {
      onBarChange?: (barIndex: number | null) => void;
    };
    act(() => {
      callOpts.onBarChange?.(0);
    });
    expect(screen.getByLabelText("Bar 1")).toHaveClass("border-[var(--mc-orange)]");

    fireEvent.click(screen.getByRole("button", { name: /Shuffle Chords/i }));
    await waitFor(() => expect(suggestSpy).toHaveBeenCalledTimes(1));

    await waitFor(() => expect(engineMocks.stopPreview).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "Preview chord progression" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Stop chord preview" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Bar 1")).not.toHaveClass("border-[var(--mc-orange)]");
    expect((screen.getByLabelText("Bar 1") as HTMLInputElement).value).toBe("Dm9");
  });

  it("passes config.genres to ComposerDock so built-in references render grouped by genre label", async () => {
    vi.spyOn(client, "fetchConfig").mockResolvedValueOnce({
      ...MOCK_CONFIG,
      genres: [
        ...MOCK_CONFIG.genres,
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
      ],
      references: [
        {
          id: "builtin-lofi-chords",
          name: "Starter: Neo-Soul Rhodes 9ths",
          genre_id: "lofi_neosoul",
          key_root: "C",
          note_count: 14,
          source: "builtin",
        },
        {
          id: "builtin-classic-trance-arp",
          name: "Starter: Classic Trance 16th Arp",
          genre_id: "classic_trance",
          key_root: "C",
          note_count: 32,
          source: "builtin",
        },
      ],
    });

    render(<App />);
    const select = (await screen.findByLabelText("Reference .mid")) as HTMLSelectElement;
    await waitFor(() => {
      expect(select.querySelector('optgroup[label="Classic Trance (Dutch)"]')).toBeInTheDocument();
    });

    expect(screen.getByRole("option", { name: "Auto (genre + role match)" })).toBeInTheDocument();
    const lofiGroup = select.querySelector('optgroup[label="Lo-Fi / Neo-Soul"]');
    const tranceGroup = select.querySelector('optgroup[label="Classic Trance (Dutch)"]');
    expect(lofiGroup).toBeInTheDocument();
    expect(tranceGroup).toBeInTheDocument();
    expect(tranceGroup?.querySelector('option[value="builtin-classic-trance-arp"]')).toBeInTheDocument();
  });

  it("composes instant Chords without API key, syncs Chord Chart, stops preview, and increments variation", async () => {
    const instantChordsV0 = {
      track: {
        ...GENERATED_TRACK,
        id: "sym-chords-0",
        name: "Rhodes Chords",
        prompt: "Instant symbolic chords",
        musical_summary: "Am9 · Fmaj7 · Dm9 · E7alt",
      },
      usage: {
        model: "bar1-symbolic",
        prompt_tokens: 0,
        completion_tokens: 0,
        total_tokens: 0,
        cost_usd: 0,
        routed_via: "symbolic_engine" as const,
        jev_action: "chords",
        symbolic_engine: "chords" as const,
      },
      chords_used: ["Am9", "Fmaj7", "Dm9", "E7alt"],
      chords_auto_generated: true,
    };
    const instantChordsV1 = {
      ...instantChordsV0,
      track: {
        ...instantChordsV0.track,
        id: "sym-chords-1",
        name: "Rhodes Chords Alt",
      },
      chords_used: ["Am7", "Dm7", "G7", "Cmaj7"],
      chords_auto_generated: true,
    };

    const composeSpy = vi
      .spyOn(client, "composeTrack")
      .mockResolvedValueOnce(instantChordsV0)
      .mockResolvedValueOnce(instantChordsV1);

    render(<App />);
    expect(await screen.findByText(/OPENROUTER_API_KEY/i)).toBeInTheDocument();

    const chordsButton = screen.getByRole("button", { name: "Chords" });
    expect(chordsButton).toBeEnabled();

    fireEvent.click(chordsButton);

    expect(await screen.findByText("Rhodes Chords")).toBeInTheDocument();
    expect(composeSpy).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        role: "chords",
        instrument_id: null,
        existing_tracks: [],
        variation: 0,
      }),
    );
    expect(document.body.textContent).not.toMatch(/Symbolic Instant/);
    expect(document.body.textContent).not.toMatch(/\btok\b/i);
    expect(document.body.textContent).not.toMatch(/\$0/);
    expect((screen.getByLabelText("Bar 1") as HTMLInputElement).value).toBe("Am9");
    expect((screen.getByLabelText("Bar 4") as HTMLInputElement).value).toBe("E7alt");

    // Start chord preview on the populated chart, then click Chords again -> stops preview & sends variation 1.
    fireEvent.click(screen.getByRole("button", { name: "Preview chord progression" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Stop chord preview" })).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: "Chords" }));
    expect(await screen.findByText("Rhodes Chords Alt")).toBeInTheDocument();
    expect(composeSpy).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        role: "chords",
        variation: 1,
      }),
    );
    expect(engineMocks.stopPreview).toHaveBeenCalledTimes(1);
    expect((screen.getByLabelText("Bar 1") as HTMLInputElement).value).toBe("Am7");
  });

  it("preserves existing Chord Chart when chords_auto_generated is false, handles errors without advancing variation, and resets variations on loop reset and arrangement load", async () => {
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    });
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement, value?: string) {
      this.returnValue = value ?? "";
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    });

    const savedArrangement = {
      id: "arr-sym",
      name: "Saved Groove",
      created_at: "2026-12-02T20:00:00Z",
      updated_at: "2026-12-02T20:00:00Z",
      settings: {
        key_root: "A",
        key_mode: "minor" as const,
        bpm: 110,
        bars: 4 as const,
        genre: "auto",
        swing: 0,
        swing_grid: "16th" as const,
        humanize: 0,
        chords: ["Am9", "Dm9", "G13", "Cmaj9"],
      },
      tracks: [GENERATED_TRACK],
      metronome_enabled: false,
    };
    vi.spyOn(client, "listArrangements").mockResolvedValue([
      {
        id: savedArrangement.id,
        name: savedArrangement.name,
        created_at: savedArrangement.created_at,
        updated_at: savedArrangement.updated_at,
        key_root: "A",
        key_mode: "minor",
        bpm: 110,
        bars: 4,
        genre: "auto",
        track_count: 1,
      },
    ]);
    vi.spyOn(client, "getArrangement").mockResolvedValueOnce(savedArrangement);

    const bassResponse = (id: string) => ({
      track: {
        ...SECOND_TRACK,
        id,
        name: `Bass ${id}`,
      },
      usage: {
        model: "bar1-symbolic",
        prompt_tokens: 0,
        completion_tokens: 0,
        total_tokens: 0,
        cost_usd: 0,
        routed_via: "symbolic_engine" as const,
        jev_action: "bass",
        symbolic_engine: "bass" as const,
      },
      chords_used: ["Cm9", "Fm9", "Bb13", "Ebmaj9"],
      chords_auto_generated: false,
    });

    const composeSpy = vi
      .spyOn(client, "composeTrack")
      .mockResolvedValueOnce(bassResponse("v0"))
      .mockRejectedValueOnce(new Error("Symbolic compose failed"))
      .mockResolvedValueOnce(bassResponse("v1-retry"))
      .mockResolvedValueOnce(bassResponse("after-reset"))
      .mockResolvedValueOnce(bassResponse("after-load"));

    render(<App />);
    await screen.findByRole("button", { name: "Bass" });

    // Pre-populate chords so chords_auto_generated is false.
    fireEvent.change(screen.getByLabelText("Bar 1"), { target: { value: "Dm9" } });
    fireEvent.change(screen.getByLabelText("Bar 2"), { target: { value: "G13" } });

    fireEvent.click(screen.getByRole("button", { name: "Bass" }));
    expect(await screen.findByText("Bass v0")).toBeInTheDocument();
    expect(composeSpy).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ role: "bass", variation: 0 }),
    );
    expect((screen.getByLabelText("Bar 1") as HTMLInputElement).value).toBe("Dm9");
    expect((screen.getByLabelText("Bar 2") as HTMLInputElement).value).toBe("G13");
    expect(engineMocks.stopPreview).not.toHaveBeenCalled();

    // Failed compose call displays alert and does NOT increment variation on retry.
    fireEvent.click(screen.getByRole("button", { name: "Bass" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Symbolic compose failed");
    expect((screen.getByLabelText("Bar 1") as HTMLInputElement).value).toBe("Dm9");

    fireEvent.click(screen.getByRole("button", { name: "Bass" }));
    expect(await screen.findByText("Bass v1-retry")).toBeInTheDocument();
    expect(composeSpy).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({ role: "bass", variation: 1 }),
    );

    // Loop reset resets per-role variation back to 0.
    fireEvent.click(screen.getByRole("button", { name: /New Loop/i }));
    fireEvent.click(screen.getByRole("button", { name: /Clear Loop/i }));
    expect(await screen.findByTestId("ghost-row")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Bass" }));
    expect(await screen.findByText("Bass after-reset")).toBeInTheDocument();
    expect(composeSpy).toHaveBeenNthCalledWith(
      4,
      expect.objectContaining({ role: "bass", variation: 0 }),
    );

    // Arrangement load also resets per-role variation back to 0.
    fireEvent.click(screen.getByRole("button", { name: "Library (1)" }));
    fireEvent.click(screen.getByRole("button", { name: "Load Saved Groove" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm load Saved Groove" }));
    await waitFor(() => expect(screen.getByText("Saved Groove")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "Bass" }));
    expect(await screen.findByText("Bass after-load")).toBeInTheDocument();
    expect(composeSpy).toHaveBeenNthCalledWith(
      5,
      expect.objectContaining({ role: "bass", variation: 0 }),
    );
  });

  it("allows solo drum auditioning via Play and Spacebar when tracks are empty and keeps drums playing when deleting last track", async () => {
    generate(GENERATED_TRACK);
    render(<App />);
    await screen.findByRole("button", { name: /Drums/i });

    const playBtn = screen.getByRole("button", { name: "Play" });
    expect(playBtn).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

    // Spacebar with 0 tracks and Drums OFF does nothing
    fireEvent.keyDown(document, { code: "Space", key: " " });
    expect(engineMocks.start).not.toHaveBeenCalled();

    // Turn Drums ON -> Play and Spacebar enable while Save stays disabled
    fireEvent.click(screen.getByRole("button", { name: /Drums/i }));
    expect(screen.getByRole("button", { name: "Play" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(engineMocks.updateState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        drumsEnabled: true,
        drumVariation: "A",
        drumVolume: 0.75,
        genre: "auto",
      }),
    );

    fireEvent.keyDown(document, { code: "Space", key: " " });
    await waitFor(() => expect(engineMocks.start).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("button", { name: "Stop" })).toBeEnabled();

    fireEvent.keyDown(document, { code: "Space", key: " " });
    expect(engineMocks.stop).toHaveBeenCalledTimes(1);

    // Deleting the last melodic track while Drums is enabled keeps drum playback alive
    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Stop" })).toBeEnabled());
    const stopsBeforeDelete = engineMocks.stop.mock.calls.length;

    fireEvent.click(screen.getByRole("button", { name: /Delete Warm Rhodes/i }));
    expect(await screen.findByTestId("ghost-row")).toHaveTextContent(/rack is empty/i);
    expect(engineMocks.stop).toHaveBeenCalledTimes(stopsBeforeDelete);
    expect(screen.getByRole("button", { name: "Stop" })).toBeEnabled();
  });

  it("opens PianoRoll expanded by default, supports Split/Expand/Quantize/Undo/previewNote/Space, and closes on track delete or reset", async () => {
    const offGridTrack: TrackData = {
      ...GENERATED_TRACK,
      notes: [
        { midi: 57, pitch: "A3", start_beat: 0.12, duration_beats: 1.5, velocity: 82 },
        { midi: 60, pitch: "C4", start_beat: 2.11, duration_beats: 1.5, velocity: 78 },
      ],
    };
    generate(offGridTrack);
    generate(SECOND_TRACK);
    render(<App />);

    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "bass" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Finger Bass")).toBeInTheDocument();

    // Opening PianoRoll enters Expanded mode by default and selects the track in ComposerDock
    fireEvent.click(screen.getByRole("button", { name: "Edit notes for Warm Rhodes" }));
    expect(screen.getByRole("region", { name: "Piano Roll for Warm Rhodes" })).toBeInTheDocument();
    expect(screen.queryByText(/CHANNEL RACK/)).not.toBeInTheDocument();
    expect(screen.getByText(/AI — REFINE: Warm Rhodes/)).toBeInTheDocument();

    // Auditioning a piano key calls engine.previewNote
    fireEvent.click(screen.getByRole("button", { name: "Audition C4" }));
    expect(engineMocks.previewNote).toHaveBeenCalledWith("electric_piano_1", 60, undefined);

    // Spacebar still toggles playback while PianoRoll is open
    fireEvent.keyDown(document, { code: "Space", key: " " });
    await waitFor(() => expect(engineMocks.start).toHaveBeenCalledTimes(1));

    // Quantize commits snapped beats to store + audio engine, and Undo reverts them
    fireEvent.click(screen.getByRole("button", { name: "Quantize" }));
    expect(engineMocks.updateState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        tracks: expect.arrayContaining([
          expect.objectContaining({
            id: "track-1",
            notes: [
              expect.objectContaining({ midi: 57, start_beat: 0 }),
              expect.objectContaining({ midi: 60, start_beat: 2 }),
            ],
          }),
        ]),
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Undo Warm Rhodes" }));
    expect(engineMocks.updateState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        tracks: expect.arrayContaining([
          expect.objectContaining({
            id: "track-1",
            notes: [
              expect.objectContaining({ midi: 57, start_beat: 0.12 }),
              expect.objectContaining({ midi: 60, start_beat: 2.11 }),
            ],
          }),
        ]),
      }),
    );

    // Toggle Split -> shows both ChannelRack and PianoRoll; Expand hides ChannelRack again
    fireEvent.click(screen.getByRole("button", { name: "Split view with Channel Rack" }));
    expect(screen.getByText(/CHANNEL RACK/)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Piano Roll for Warm Rhodes" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Expand piano roll" }));
    expect(screen.queryByText(/CHANNEL RACK/)).not.toBeInTheDocument();

    // Close button returns to ChannelRack and deselects the track back to ADD LAYER
    fireEvent.click(screen.getByRole("button", { name: "Close piano roll" }));
    expect(screen.getByText(/CHANNEL RACK/)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Piano Roll for Warm Rhodes" })).not.toBeInTheDocument();
    expect(screen.getByText("AI — ADD LAYER")).toBeInTheDocument();

    // Deleting the edited track in Split mode closes PianoRoll cleanly
    fireEvent.click(screen.getByRole("button", { name: "Edit notes for Warm Rhodes" }));
    fireEvent.click(screen.getByRole("button", { name: "Split view with Channel Rack" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete Warm Rhodes" }));
    expect(screen.queryByRole("region", { name: "Piano Roll for Warm Rhodes" })).not.toBeInTheDocument();
    expect(screen.getByText(/CHANNEL RACK/)).toBeInTheDocument();

    // Resetting loop while PianoRoll is open closes it cleanly
    fireEvent.click(screen.getByRole("button", { name: "Edit notes for Finger Bass" }));
    expect(screen.getByRole("region", { name: "Piano Roll for Finger Bass" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /New Loop/i }));
    const clearBtn = screen.queryByRole("button", { name: /Clear Loop/i });
    if (clearBtn) {
      fireEvent.click(clearBtn);
    }
    expect(screen.queryByRole("region", { name: "Piano Roll for Finger Bass" })).not.toBeInTheDocument();
    expect(await screen.findByTestId("ghost-row")).toBeInTheDocument();
  });

  it("defers chord library fetch until drawer opens, renders progression cards, previews, applies with spice sync and locked bars", async () => {
    const progressions: ChordProgressionItem[] = [
      {
        id: "lofi-adventurous-1",
        genre_id: "lofi_neosoul",
        title: "Velvet Midnight",
        feeling: "Lush extended neo-soul sway",
        mode: "minor",
        spice: "adventurous",
        mode_match: "exact",
        chords: ["Am11", "Fmaj9", "Dm9", "E7alt"],
        roman_numerals: ["i11", "bVImaj9", "iv9", "V7alt"],
      },
      {
        id: "lofi-classic-1",
        genre_id: "lofi_neosoul",
        title: "Sunday Pocket",
        feeling: "Warm grounded triads",
        mode: "minor",
        spice: "classic",
        mode_match: "exact",
        chords: ["Am7", "Fmaj7", "Dm7", "E7"],
        roman_numerals: ["i7", "bVImaj7", "iv7", "V7"],
      },
    ];
    const librarySpy = vi.spyOn(client, "fetchChordLibrary").mockResolvedValue({
      genre_used: "lofi_neosoul",
      genre_inferred: true,
      progressions,
    });

    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });

    // Must NOT fetch /api/chords/library on initial mount while drawer is closed.
    expect(librarySpy).not.toHaveBeenCalled();

    // Put a chord in Bar 1 and lock Bar 1 before applying a progression.
    fireEvent.change(screen.getByLabelText("Bar 1"), { target: { value: "Cm9" } });
    fireEvent.click(screen.getByRole("button", { name: "Lock bar 1" }));
    expect(screen.getByRole("button", { name: "Lock bar 1" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // Open Chord Drawer -> fetches library with AbortSignal and renders cards.
    fireEvent.click(screen.getByRole("button", { name: "Chord drawer" }));
    await waitFor(() => expect(librarySpy).toHaveBeenCalledTimes(1));
    expect(librarySpy.mock.calls[0]?.[0]).toEqual({
      genre: "auto",
      key_root: "A",
      key_mode: "minor",
      bars: 4,
      bpm: 110,
    });
    expect(librarySpy.mock.calls[0]?.[1]).toBeInstanceOf(AbortSignal);

    expect(await screen.findByTestId("progression-card-lofi-adventurous-1")).toBeInTheDocument();
    const drawer = screen.getByRole("region", { name: "Chord progression drawer" });
    expect(within(drawer).getByText("Lo-Fi / Neo-Soul")).toBeInTheDocument();
    expect(within(drawer).getByText("(Auto)")).toBeInTheDocument();
    expect(within(drawer).getByText("A Minor")).toBeInTheDocument();

    // Preview card plays progression via audio engine.
    fireEvent.click(screen.getByRole("button", { name: "Preview Velvet Midnight" }));
    await waitFor(() => expect(engineMocks.previewChords).toHaveBeenCalledTimes(1));
    expect(engineMocks.previewChords).toHaveBeenLastCalledWith(
      ["Am11", "Fmaj9", "Dm9", "E7alt"],
      expect.objectContaining({ bars: 4, bpm: 110 }),
    );

    // Apply card updates unlocked bars, preserves locked Bar 1 verbatim, sets title badge, and syncs Spice.
    fireEvent.click(screen.getByRole("button", { name: "Apply Velvet Midnight" }));
    expect((screen.getByLabelText("Bar 1") as HTMLInputElement).value).toBe("Cm9");
    expect((screen.getByLabelText("Bar 2") as HTMLInputElement).value).toBe("Fmaj9");
    expect((screen.getByLabelText("Bar 3") as HTMLInputElement).value).toBe("Dm9");
    expect((screen.getByLabelText("Bar 4") as HTMLInputElement).value).toBe("E7alt");
    expect(screen.getByTitle("Lush extended neo-soul sway")).toHaveTextContent("Velvet Midnight");
    expect(screen.getByRole("button", { name: "Adventurous" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("discards stale chord library and bar alternatives responses on rapid changes", async () => {
    let resolveFirstLib!: (value: ChordLibraryResponse) => void;
    const firstLibPromise = new Promise<ChordLibraryResponse>((resolve) => {
      resolveFirstLib = resolve;
    });
    let resolveSecondLib!: (value: ChordLibraryResponse) => void;
    const secondLibPromise = new Promise<ChordLibraryResponse>((resolve) => {
      resolveSecondLib = resolve;
    });
    let resolveThirdLib!: (value: ChordLibraryResponse) => void;
    const thirdLibPromise = new Promise<ChordLibraryResponse>((resolve) => {
      resolveThirdLib = resolve;
    });
    let resolveFourthLib!: (value: ChordLibraryResponse) => void;
    const fourthLibPromise = new Promise<ChordLibraryResponse>((resolve) => {
      resolveFourthLib = resolve;
    });
    const librarySpy = vi
      .spyOn(client, "fetchChordLibrary")
      .mockReturnValueOnce(firstLibPromise)
      .mockReturnValueOnce(secondLibPromise)
      .mockReturnValueOnce(thirdLibPromise)
      .mockReturnValueOnce(fourthLibPromise);

    let resolveFirstAlt!: (value: ChordAlternativesResponse) => void;
    const firstAltPromise = new Promise<ChordAlternativesResponse>((resolve) => {
      resolveFirstAlt = resolve;
    });
    let resolveSecondAlt!: (value: ChordAlternativesResponse) => void;
    const secondAltPromise = new Promise<ChordAlternativesResponse>((resolve) => {
      resolveSecondAlt = resolve;
    });
    const altSpy = vi
      .spyOn(client, "fetchChordAlternatives")
      .mockReturnValueOnce(firstAltPromise)
      .mockReturnValueOnce(secondAltPromise);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });
    // Lock the default A minor key so genre switch doesn't randomize into C or dorian before the explicit key/mode changes below.
    fireEvent.click(screen.getByRole("button", { name: "Lock key" }));

    // Open drawer (starts request 1), then rapidly switch genre (aborts request 1, starts request 2).
    fireEvent.click(screen.getByRole("button", { name: "Chord drawer" }));
    await waitFor(() => expect(librarySpy).toHaveBeenCalledTimes(1));
    const firstLibSignal = librarySpy.mock.calls[0]?.[1];
    expect(firstLibSignal?.aborted).toBe(false);

    fireEvent.change(screen.getByLabelText(/^Genre$/i), { target: { value: "jazz_swing" } });
    await waitFor(() => expect(librarySpy).toHaveBeenCalledTimes(2));
    expect(firstLibSignal?.aborted).toBe(true);

    // Request 2 resolves first with Jazz cards.
    await act(async () => {
      resolveSecondLib({
        genre_used: "jazz_swing",
        genre_inferred: false,
        progressions: [
          {
            id: "jazz-fresh",
            genre_id: "jazz_swing",
            title: "Fresh Jazz II-V",
            feeling: "Crisp swing turnaround",
            mode: "major",
            spice: "lush",
            mode_match: "exact",
            chords: ["Dm9", "G13", "Cmaj9", "A7alt"],
            roman_numerals: ["ii9", "V13", "Imaj9", "VI7alt"],
          },
        ],
      });
      await secondLibPromise;
    });
    expect(await screen.findByText("Fresh Jazz II-V")).toBeInTheDocument();

    // Request 1 resolves late -> must be ignored!
    await act(async () => {
      resolveFirstLib({
        genre_used: "lofi_neosoul",
        genre_inferred: true,
        progressions: [
          {
            id: "stale-lofi",
            genre_id: "lofi_neosoul",
            title: "Stale Lo-Fi Card",
            feeling: "Should never appear",
            mode: "minor",
            spice: "classic",
            mode_match: "exact",
            chords: ["Am7", "Fmaj7", "Dm7", "E7"],
            roman_numerals: [],
          },
        ],
      });
      await firstLibPromise;
    });
    expect(screen.getByText("Fresh Jazz II-V")).toBeInTheDocument();
    expect(screen.queryByText("Stale Lo-Fi Card")).not.toBeInTheDocument();

    // Rapid key_root and key_mode changes while drawer is open also abort earlier requests and ignore stale responses.
    fireEvent.change(screen.getByLabelText(/^Key$/i), { target: { value: "C" } });
    await waitFor(() => expect(librarySpy).toHaveBeenCalledTimes(3));
    const thirdLibSignal = librarySpy.mock.calls[2]?.[1];
    expect(thirdLibSignal?.aborted).toBe(false);

    fireEvent.change(screen.getByLabelText(/Scale mode/i), { target: { value: "dorian" } });
    await waitFor(() => expect(librarySpy).toHaveBeenCalledTimes(4));
    expect(thirdLibSignal?.aborted).toBe(true);
    expect(librarySpy.mock.calls[3]?.[0]).toEqual({
      genre: "jazz_swing",
      key_root: "C",
      key_mode: "dorian",
      bars: 4,
      bpm: 130,
    });

    await act(async () => {
      resolveFourthLib({
        genre_used: "jazz_swing",
        genre_inferred: false,
        progressions: [
          {
            id: "jazz-c-dorian",
            genre_id: "jazz_swing",
            title: "C Dorian Modal",
            feeling: "Modern modal jazz vamp",
            mode: "dorian",
            spice: "lush",
            mode_match: "exact",
            chords: ["Cm9", "F13", "Cm9", "Bb13"],
            roman_numerals: ["i9", "IV13", "i9", "bVII13"],
          },
        ],
      });
      await fourthLibPromise;
    });
    expect(await screen.findByText("C Dorian Modal")).toBeInTheDocument();

    await act(async () => {
      resolveThirdLib({
        genre_used: "jazz_swing",
        genre_inferred: false,
        progressions: [
          {
            id: "stale-c-minor",
            genre_id: "jazz_swing",
            title: "Stale C Minor Card",
            feeling: "Should be discarded",
            mode: "minor",
            spice: "classic",
            mode_match: "exact",
            chords: ["Cm7", "Fm7", "G7", "Cm7"],
            roman_numerals: [],
          },
        ],
      });
      await thirdLibPromise;
    });
    expect(screen.getByText("C Dorian Modal")).toBeInTheDocument();
    expect(screen.queryByText("Stale C Minor Card")).not.toBeInTheDocument();

    // Per-bar alternatives stale response guard + single-chord preview + selection.
    fireEvent.change(screen.getByLabelText("Bar 1"), { target: { value: "Am9" } });
    fireEvent.change(screen.getByLabelText("Bar 2"), { target: { value: "Fmaj7" } });
    fireEvent.click(screen.getByRole("button", { name: "Alternatives for bar 1" }));
    await waitFor(() => expect(altSpy).toHaveBeenCalledTimes(1));
    const firstAltSignal = altSpy.mock.calls[0]?.[1];
    expect(firstAltSignal?.aborted).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Alternatives for bar 2" }));
    await waitFor(() => expect(altSpy).toHaveBeenCalledTimes(2));
    expect(firstAltSignal?.aborted).toBe(true);

    await act(async () => {
      resolveSecondAlt({
        bar_index: 1,
        current_symbol: "Fmaj7",
        alternatives: [
          { symbol: "Fmaj9#11", category: "color", label: "Lydian #11 lift" },
        ],
      });
      await secondAltPromise;
    });
    expect(await screen.findByText("Fmaj9#11")).toBeInTheDocument();

    await act(async () => {
      resolveFirstAlt({
        bar_index: 0,
        current_symbol: "Am9",
        alternatives: [
          { symbol: "StaleSub13", category: "substitute", label: "Stale option" },
        ],
      });
      await firstAltPromise;
    });
    expect(screen.getByText("Fmaj9#11")).toBeInTheDocument();
    expect(screen.queryByText("StaleSub13")).not.toBeInTheDocument();

    // Preview single chord & select alternative updates Bar 2.
    fireEvent.click(screen.getByRole("button", { name: "Preview Fmaj9#11" }));
    expect(engineMocks.previewSingleChord).toHaveBeenCalledWith("Fmaj9#11");

    fireEvent.click(screen.getByText("Fmaj9#11"));
    expect((screen.getByLabelText("Bar 2") as HTMLInputElement).value).toBe("Fmaj9#11");
    expect(screen.queryByRole("dialog", { name: /chord alternatives/i })).not.toBeInTheDocument();
  });

  it("prunes locked bar indices >= 4 when switching 8 Bars to 4 Bars before calling /api/chords/suggest", async () => {
    const suggestSpy = vi.spyOn(client, "suggestChords").mockResolvedValueOnce({
      chords: ["Am9", "Dm9", "G13", "Cmaj9"],
      chord_tones: [],
      genre_used: "lofi_neosoul",
      progression_id: "p-1",
      title: "Midnight Walk",
      feeling: "Moody late-night pocket",
      roman_numerals: ["i9", "iv9", "bVII13", "bIIImaj9"],
      spice: "lush",
    });
    vi.spyOn(client, "fetchChordAlternatives").mockResolvedValue({
      bar_index: 5,
      current_symbol: "",
      alternatives: [{ symbol: "Dm9", category: "substitute", label: "ii9" }],
    });

    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });

    fireEvent.click(screen.getByRole("button", { name: "8 Bars" }));
    fireEvent.change(screen.getByLabelText("Bar 1"), { target: { value: "Am9" } });
    fireEvent.change(screen.getByLabelText("Bar 6"), { target: { value: "Fmaj7" } });
    fireEvent.click(screen.getByRole("button", { name: "Lock bar 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Lock bar 6" }));
    fireEvent.click(screen.getByRole("button", { name: "Alternatives for bar 6" }));
    expect(await screen.findByRole("dialog", { name: /chord alternatives for bar 6/i })).toBeInTheDocument();

    // Switch back to 4 Bars -> must prune bar 6 lock and close bar 6 alternatives popover.
    fireEvent.click(screen.getByRole("button", { name: "4 Bars" }));
    expect(screen.queryByRole("dialog", { name: /chord alternatives for bar 6/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Shuffle Chords/i }));
    await waitFor(() => expect(suggestSpy).toHaveBeenCalledTimes(1));
    expect(suggestSpy.mock.calls[0]?.[0]).toMatchObject({
      bars: 4,
      spice: "lush",
      locked_bars: [0],
      bpm: 110,
      current_chords: ["Am9", "", "", ""],
    });
    expect(screen.getByText("Midnight Walk")).toBeInTheDocument();
  });

  it("handles AI Vibe assist and Re-spice transform without exposing models, Jev, or token usage", async () => {
    vi.spyOn(client, "fetchConfig").mockResolvedValue({
      ...MOCK_CONFIG,
      api_key_configured: true,
    });
    vi.spyOn(client, "fetchChordLibrary").mockResolvedValue({
      genre_used: "lofi_neosoul",
      genre_inferred: true,
      progressions: [],
    });
    const assistResponse: ChordAssistResponse = {
      chords: ["Am11", "Fmaj9", "Dm11", "E7#9"],
      chord_tones: [],
      genre_used: "lofi_neosoul",
      title: "Dark Neo-Soul Turn",
      feeling: "Smoky late-night turnaround",
      roman_numerals: ["i11", "bVImaj9", "iv11", "V7#9"],
      progression_id: null,
      usage: {
        model: "deepseek/deepseek-v4.1-flash",
        prompt_tokens: 420,
        completion_tokens: 95,
        total_tokens: 515,
        cost_usd: 0.00012,
        routed_via: "jev_assisted_llm",
        jev_action: "compose_chords",
      },
    };
    const assistSpy = vi.spyOn(client, "assistChords").mockResolvedValueOnce(assistResponse);
    const transformSpy = vi.spyOn(client, "transformChords").mockResolvedValueOnce({
      chords: ["Am7", "Fmaj7", "Dm7", "E7"],
      chord_tones: [],
      genre_used: "lofi_neosoul",
      transform_applied: "classic",
    });

    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });

    fireEvent.click(screen.getByRole("button", { name: "Chord drawer" }));
    await screen.findByRole("region", { name: "Chord progression drawer" });

    fireEvent.change(screen.getByLabelText(/Harmonic vibe/i), {
      target: { value: "darker neo-soul turnaround" },
    });
    fireEvent.click(screen.getByRole("button", { name: "AI Invent" }));

    await waitFor(() => expect(assistSpy).toHaveBeenCalledTimes(1));
    expect(assistSpy.mock.calls[0]?.[0]).not.toHaveProperty("model");
    expect(assistSpy.mock.calls[0]?.[0]).toMatchObject({
      prompt: "darker neo-soul turnaround",
      spice: "lush",
      locked_bars: [],
      force_llm: true,
    });
    expect((screen.getByLabelText("Bar 1") as HTMLInputElement).value).toBe("Am11");
    expect((screen.getByLabelText("Bar 4") as HTMLInputElement).value).toBe("E7#9");
    expect(screen.getByText("Dark Neo-Soul Turn")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\bjev\b/i);
    expect(document.body.textContent).not.toMatch(/\btok\b/i);
    expect(document.body.textContent).not.toContain("deepseek/deepseek-v4.1-flash");

    // Switch Spice to Classic and click Re-spice -> calls transformChords.
    fireEvent.click(screen.getByRole("button", { name: "Classic" }));
    fireEvent.click(screen.getByRole("button", { name: /Re-spice/i }));
    await waitFor(() => expect(transformSpy).toHaveBeenCalledTimes(1));
    expect(transformSpy.mock.calls[0]?.[0]).toMatchObject({
      spice: "classic",
      chords: ["Am11", "Fmaj9", "Dm11", "E7#9"],
      locked_bars: [],
    });
    expect((screen.getByLabelText("Bar 1") as HTMLInputElement).value).toBe("Am7");
  });

  it("detects chords from existing tracks without triggering the Re-sync banner", async () => {
    generate(GENERATED_TRACK);
    const detectSpy = vi.spyOn(client, "detectChords").mockResolvedValueOnce({
      chords: ["Am9", "Am9", "Fmaj7", "E7"],
      chord_tones: [],
      detected_count: 4,
    });

    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });
    expect(screen.queryByRole("button", { name: /Detect/i })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Detect/i }));
    await waitFor(() => expect(detectSpy).toHaveBeenCalledTimes(1));
    expect(detectSpy.mock.calls[0]?.[0]).toMatchObject({
      existing_tracks: [GENERATED_TRACK],
    });
    expect((screen.getByLabelText("Bar 1") as HTMLInputElement).value).toBe("Am9");
    expect((screen.getByLabelText("Bar 3") as HTMLInputElement).value).toBe("Fmaj7");
    expect(screen.queryByRole("region", { name: "Track re-sync banner" })).not.toBeInTheDocument();
  });

  it("shows Re-sync banner when chords change with tracks, performs undoable track resync, surfaces warnings, and resets cleanly", async () => {
    const chordTrack: TrackData = {
      ...GENERATED_TRACK,
      role: "chords",
    };
    const resyncedTrack: TrackData = {
      ...chordTrack,
      musical_summary: "Cm9 to Abmaj7 [synced]",
      notes: [{ midi: 60, pitch: "C4", start_beat: 0, duration_beats: 4, velocity: 88 }],
    };
    generate(chordTrack);

    const resyncPartialResponse: ResyncTracksResponse = {
      tracks: [resyncedTrack],
      synced_track_ids: [chordTrack.id],
      skipped_track_ids: [],
      failed_track_ids: ["ghost-lead"],
      warnings: ["Lead track timed out; backing chords updated."],
      usage: {
        model: "bar1-symbolic",
        prompt_tokens: 0,
        completion_tokens: 0,
        total_tokens: 0,
        cost_usd: 0,
        routed_via: "symbolic_engine",
        jev_action: "resync:backing_only",
        symbolic_engine: "chords",
      },
    };
    const resyncCleanResponse: ResyncTracksResponse = {
      ...resyncPartialResponse,
      failed_track_ids: [],
      warnings: [],
    };
    const resyncSpy = vi
      .spyOn(client, "resyncTracks")
      .mockResolvedValueOnce(resyncPartialResponse)
      .mockResolvedValueOnce(resyncCleanResponse);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });

    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();
    fireEvent.click(rowFor("Warm Rhodes"));
    expect(screen.getByText("Am9 to Fmaj7 progression")).toBeInTheDocument();

    // Edit chord -> Re-sync banner appears.
    fireEvent.change(screen.getByLabelText("Bar 1"), { target: { value: "Cm9" } });
    expect(screen.getByRole("region", { name: "Track re-sync banner" })).toBeInTheDocument();

    // First resync returns partial failure warning -> banner stays, warning surfaces, track updated with Undo.
    fireEvent.click(screen.getByRole("button", { name: "Re-sync Tracks" }));
    await waitFor(() => expect(resyncSpy).toHaveBeenCalledTimes(1));
    expect(resyncSpy.mock.calls[0]?.[0]).not.toHaveProperty("model");
    expect(resyncSpy.mock.calls[0]?.[0]).toMatchObject({
      mode: "backing_only",
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Lead track timed out; backing chords updated.",
    );
    expect(screen.getByText("Cm9 to Abmaj7 [synced]")).toBeInTheDocument();
    expect(screen.getByLabelText("4-bar piano roll preview with 1 notes")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Symbolic Instant/);
    expect(document.body.textContent).not.toMatch(/\$0/);
    expect(screen.getByRole("region", { name: "Track re-sync banner" })).toBeInTheDocument();

    // Undo reverts the resynced track cleanly.
    fireEvent.click(screen.getByRole("button", { name: /Undo Warm Rhodes/i }));
    expect(screen.getByText("Am9 to Fmaj7 progression")).toBeInTheDocument();
    expect(screen.getByLabelText("4-bar piano roll preview with 2 notes")).toBeInTheDocument();

    // Clean resync (failed_track_ids: []) clears the banner.
    fireEvent.click(screen.getByRole("button", { name: "Re-sync Tracks" }));
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Track re-sync banner" })).not.toBeInTheDocument(),
    );

    // Editing again shows banner; Clear chord chart clears banner and locks.
    fireEvent.click(screen.getByRole("button", { name: "Lock bar 1" }));
    fireEvent.change(screen.getByLabelText("Bar 2"), { target: { value: "Abmaj7" } });
    expect(screen.getByRole("region", { name: "Track re-sync banner" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Clear chord chart/i }));
    expect(screen.queryByRole("region", { name: "Track re-sync banner" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Lock bar 1" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("resets locked bars, active chord meta, alternatives popover, and resync banner on New Loop and Load Arrangement", async () => {
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    });
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement, value?: string) {
      this.returnValue = value ?? "";
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    });

    const savedArrangement = {
      id: "arr-chord-reset",
      name: "Loaded Loop",
      created_at: "2026-12-06T12:00:00Z",
      updated_at: "2026-12-06T12:00:00Z",
      settings: {
        key_root: "C",
        key_mode: "major" as const,
        bpm: 100,
        bars: 4 as const,
        genre: "lofi_neosoul",
        swing: 0.35,
        swing_grid: "16th" as const,
        humanize: 0.018,
        chords: ["Cmaj9", "Am9", "Dm9", "G13"],
      },
      tracks: [GENERATED_TRACK],
      metronome_enabled: false,
    };
    vi.spyOn(client, "listArrangements").mockResolvedValue([
      {
        id: savedArrangement.id,
        name: savedArrangement.name,
        created_at: savedArrangement.created_at,
        updated_at: savedArrangement.updated_at,
        key_root: "C",
        key_mode: "major",
        bpm: 100,
        bars: 4,
        genre: "lofi_neosoul",
        track_count: 1,
      },
    ]);
    vi.spyOn(client, "getArrangement").mockResolvedValueOnce(savedArrangement);
    vi.spyOn(client, "fetchChordAlternatives").mockResolvedValue({
      bar_index: 0,
      current_symbol: "Am9",
      alternatives: [{ symbol: "Am11", category: "color", label: "Add 11th" }],
    });
    vi.spyOn(client, "suggestChords").mockResolvedValue({
      chords: ["Am9", "Fmaj7", "Dm9", "E7alt"],
      chord_tones: [],
      genre_used: "lofi_neosoul",
      progression_id: "p-reset",
      title: "Reset Test Title",
      feeling: "Moody",
      roman_numerals: ["i9", "bVImaj7", "iv9", "V7alt"],
      spice: "lush",
    });
    generate(GENERATED_TRACK);
    generate(GENERATED_TRACK);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });

    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Suggest Chords/i }));
    expect(await screen.findByText("Reset Test Title")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Lock bar 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Alternatives for bar 1" }));
    expect(await screen.findByRole("dialog", { name: /chord alternatives for bar 1/i })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Track re-sync banner" })).toBeInTheDocument();

    // New Loop clears all chord UI state.
    fireEvent.click(screen.getByRole("button", { name: /New Loop/i }));
    fireEvent.click(screen.getByRole("button", { name: /Clear Loop/i }));
    expect(await screen.findByTestId("ghost-row")).toBeInTheDocument();
    expect(screen.queryByText("Reset Test Title")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: /chord alternatives/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Track re-sync banner" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Lock bar 1" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    // Re-add track + dirty chord UI state, then Load Arrangement -> resets chord UI state cleanly.
    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Suggest Chords/i }));
    expect(await screen.findByText("Reset Test Title")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Lock bar 2" }));
    expect(screen.getByRole("region", { name: "Track re-sync banner" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Library (1)" }));
    fireEvent.click(screen.getByRole("button", { name: "Load Loaded Loop" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm load Loaded Loop" }));
    await waitFor(() => expect(screen.getByText("Loaded Loop")).toBeInTheDocument());

    expect((screen.getByLabelText("Bar 1") as HTMLInputElement).value).toBe("Cmaj9");
    expect(screen.queryByText("Reset Test Title")).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Track re-sync banner" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Lock bar 2" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("preserves Add Layer prompt on error, supports undoable track delete toast, inline rename/instrument/duplicate, shortcuts, dynamic title, seek, and progression preview toggle", async () => {
    const originalShowModal = HTMLDialogElement.prototype.showModal;
    const originalClose = HTMLDialogElement.prototype.close;
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    });
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    });

    try {
      vi.spyOn(client, "generateTrack")
        .mockRejectedValueOnce(new Error("Temporary generation error"))
        .mockResolvedValueOnce(makeResponse(GENERATED_TRACK));
      const createSpy = vi.spyOn(client, "createArrangement").mockResolvedValue({
        id: "arr-qol",
        name: "My QoL Loop",
        created_at: "2026-12-07T12:00:00Z",
        updated_at: "2026-12-07T12:00:00Z",
        settings: {
          key_root: "A",
          key_mode: "minor",
          bpm: 110,
          bars: 4,
          genre: "auto",
          swing: 0,
          swing_grid: "16th",
          humanize: 0,
          chords: [],
        },
        tracks: [GENERATED_TRACK],
        drums_enabled: false,
        drum_variation: "A",
        drum_volume: 0.75,
      });
      const updateSpy = vi.spyOn(client, "updateArrangement").mockResolvedValue({
        id: "arr-qol",
        name: "My QoL Loop",
        created_at: "2026-12-07T12:00:00Z",
        updated_at: "2026-12-07T12:00:00Z",
        settings: {
          key_root: "A",
          key_mode: "minor",
          bpm: 110,
          bars: 4,
          genre: "auto",
          swing: 0,
          swing_grid: "16th",
          humanize: 0,
          chords: [],
        },
        tracks: [GENERATED_TRACK],
        drums_enabled: true,
        drum_variation: "A",
        drum_volume: 0.75,
      });
      const chordLib: ChordLibraryResponse = {
        genre_used: "lofi_neosoul",
        genre_inferred: true,
        progressions: [
          {
            id: "prog-qol-1",
            genre_id: "lofi_neosoul",
            title: "Midnight Sway",
            feeling: "Lush",
            mode: "minor",
            spice: "lush",
            mode_match: "exact",
            chords: ["Am9", "Dm9", "G13", "Cmaj9"],
            roman_numerals: ["i9", "iv9", "VII13", "IIImaj9"],
          },
        ],
      };
      vi.spyOn(client, "fetchChordLibrary").mockResolvedValue(chordLib);

      render(<App />);
      await screen.findByRole("button", { name: /Generate Part/i });
      expect(document.title).toBe("Bar1 — MIDI Idea Studio");

      // 1. Failed generate preserves Part Prompt
      const partPrompt = screen.getByLabelText(/Part Prompt/i);
      fireEvent.change(partPrompt, { target: { value: "keep this on fail" } });
      fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
      expect(await screen.findByText("Temporary generation error")).toBeInTheDocument();
      expect(partPrompt).toHaveValue("keep this on fail");

      // Succeeding clears Part Prompt and updates document.title
      fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
      expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();
      expect(partPrompt).toHaveValue("");
      expect(document.title).toBe("A Minor · 110 BPM — Bar1");

      // 2. Inline instrument swap, inline rename, and duplicate track
      const instSelect = screen.getByLabelText("Instrument for Warm Rhodes");
      fireEvent.change(instSelect, { target: { value: "electric_bass_finger" } });
      expect(instSelect).toHaveValue("electric_bass_finger");

      fireEvent.doubleClick(screen.getByText("Warm Rhodes"));
      const renameInput = screen.getByLabelText("Rename Warm Rhodes");
      fireEvent.change(renameInput, { target: { value: "Sub Rhodes" } });
      fireEvent.keyDown(renameInput, { key: "Enter" });
      expect(screen.getByText("Sub Rhodes")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Duplicate Sub Rhodes" }));
      expect(screen.getByText("Sub Rhodes (Copy)")).toBeInTheDocument();
      expect(screen.getByText("Duplicated Sub Rhodes (Copy)")).toBeInTheDocument();

      // 3. Delete track shows 5s Undo toast and restores track when clicked
      fireEvent.click(screen.getByRole("button", { name: "Delete Sub Rhodes (Copy)" }));
      expect(screen.queryByText("Sub Rhodes (Copy)")).not.toBeInTheDocument();
      expect(screen.getByText("Removed Sub Rhodes (Copy)")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
      expect(screen.getByText("Sub Rhodes (Copy)")).toBeInTheDocument();

      // Remove duplicate so we work cleanly with Sub Rhodes
      fireEvent.click(screen.getByRole("button", { name: "Delete Sub Rhodes (Copy)" }));

      // 4. Global shortcuts: D toggles drums, M/S mute & solo selected track, Ctrl+S saves, ? opens ShortcutsDialog, Esc closes Chord Drawer / selection
      fireEvent.keyDown(document, { key: "d" });
      expect(screen.getByRole("button", { name: /Drums/i })).toHaveAttribute("aria-pressed", "true");

      fireEvent.click(rowFor("Sub Rhodes"));
      expect(screen.getByText("AI — REFINE: Sub Rhodes")).toBeInTheDocument();
      fireEvent.keyDown(document, { key: "m" });
      expect(screen.getByLabelText("Mute Sub Rhodes")).toHaveAttribute("aria-pressed", "true");
      fireEvent.keyDown(document, { key: "s" });
      expect(screen.getByRole("button", { name: "Solo Sub Rhodes" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );

      // Esc clears selection (exits Refine mode)
      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.getByText("AI — ADD LAYER")).toBeInTheDocument();

      // Ctrl+S opens Save dialog for unsaved arrangement, then saves and updates title; second Ctrl+S updates in place
      fireEvent.keyDown(document, { key: "s", ctrlKey: true });
      const saveInput = await screen.findByLabelText("Arrangement name");
      fireEvent.change(saveInput, { target: { value: "My QoL Loop" } });
      fireEvent.click(screen.getByRole("button", { name: "Save Arrangement" }));
      await waitFor(() => expect(createSpy).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(document.title).toBe("My QoL Loop — Bar1"));

      // Dirty change adds "*" to title, Ctrl+S saves directly
      fireEvent.keyDown(document, { key: "d" });
      await waitFor(() => expect(document.title).toBe("My QoL Loop* — Bar1"));
      fireEvent.keyDown(document, { key: "s", ctrlKey: true });
      await waitFor(() => expect(updateSpy).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(document.title).toBe("My QoL Loop — Bar1"));

      // ? opens ShortcutsDialog
      fireEvent.keyDown(document, { key: "?" });
      expect(screen.getByRole("heading", { name: "Keyboard Shortcuts" })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Close shortcuts" }));

      // 5. Chord Drawer preview Play/Stop toggle + Esc closes Chord Drawer
      fireEvent.click(screen.getByRole("button", { name: "Chord drawer" }));
      const previewCardBtn = await screen.findByRole("button", { name: "Preview Midnight Sway" });
      fireEvent.click(previewCardBtn);
      const stopCardBtn = await screen.findByRole("button", {
        name: "Stop previewing Midnight Sway",
      });
      expect(stopCardBtn).toHaveAttribute("aria-pressed", "true");
      fireEvent.click(stopCardBtn);
      expect(engineMocks.stopPreview).toHaveBeenCalled();

      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.queryByRole("region", { name: "Chord progression drawer" })).not.toBeInTheDocument();

      // 6. PianoRoll bar ruler click-to-seek when stopped and while playing
      fireEvent.click(screen.getByRole("button", { name: "Edit notes for Sub Rhodes" }));
      fireEvent.click(screen.getByRole("button", { name: "Play from Bar 2" }));
      await waitFor(() => expect(engineMocks.start).toHaveBeenCalledWith(4));
      await waitFor(() => expect(document.title).toMatch(/^▶ /));

      fireEvent.click(screen.getByRole("button", { name: "Play from Bar 3" }));
      expect(engineMocks.seekToBeat).toHaveBeenCalledWith(8);

      // 7. Quick deselect: Esc in PianoRoll closes + deselects; clicking main background and Esc in Refine input deselect
      fireEvent.keyDown(window, { key: "Escape" });
      expect(screen.queryByRole("region", { name: "Piano Roll for Sub Rhodes" })).not.toBeInTheDocument();
      expect(screen.getByText("AI — ADD LAYER")).toBeInTheDocument();

      fireEvent.click(rowFor("Sub Rhodes"));
      expect(screen.getByText("AI — REFINE: Sub Rhodes")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("main"));
      expect(screen.getByText("AI — ADD LAYER")).toBeInTheDocument();

      fireEvent.click(rowFor("Sub Rhodes"));
      const refineInput = screen.getByLabelText("Refine Sub Rhodes");
      fireEvent.keyDown(refineInput, { key: "Escape" });
      expect(screen.getByText("AI — ADD LAYER")).toBeInTheDocument();
    } finally {
      HTMLDialogElement.prototype.showModal = originalShowModal;
      HTMLDialogElement.prototype.close = originalClose;
    }
  });

  it("locks individual and all-layer bars, routes partial single-track regenerate, and triggers rack Regen Unlocked", async () => {
    vi.spyOn(client, "generateTrack")
      .mockResolvedValueOnce(makeResponse(GENERATED_TRACK))
      .mockResolvedValueOnce(makeResponse(SECOND_TRACK));

    const regenUnlockedSpy = vi
      .spyOn(client, "regenerateUnlockedTracks")
      .mockResolvedValueOnce({
        tracks: [
          {
            ...GENERATED_TRACK,
            locked_bars: [0],
            notes: [
              ...GENERATED_TRACK.notes,
              { midi: 64, pitch: "E4", start_beat: 4, duration_beats: 1, velocity: 90 },
            ],
          },
          SECOND_TRACK,
        ],
        regenerated_track_ids: [GENERATED_TRACK.id],
        skipped_track_ids: [],
        failed_track_ids: [],
        warnings: [],
        usage: DEFAULT_USAGE,
      })
      .mockResolvedValueOnce({
        tracks: [
          {
            ...GENERATED_TRACK,
            locked_bars: [0, 1],
            notes: [{ midi: 67, pitch: "G4", start_beat: 8, duration_beats: 1, velocity: 92 }],
          },
          {
            ...SECOND_TRACK,
            locked_bars: [1],
            notes: [{ midi: 43, pitch: "G2", start_beat: 8, duration_beats: 1, velocity: 95 }],
          },
        ],
        regenerated_track_ids: [GENERATED_TRACK.id, SECOND_TRACK.id],
        skipped_track_ids: [],
        failed_track_ids: [],
        warnings: [],
        usage: DEFAULT_USAGE,
      });

    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });

    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "bass" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Finger Bass")).toBeInTheDocument();

    // Lock Bar 1 on Warm Rhodes and click single-track Regenerate -> calls regenerateUnlockedTracks
    fireEvent.click(screen.getByRole("button", { name: "Lock Bar 1 of Warm Rhodes" }));
    expect(
      screen.getByRole("button", { name: "Unlock Bar 1 of Warm Rhodes" }),
    ).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByRole("button", { name: "Regenerate Warm Rhodes" }));
    await waitFor(() => expect(regenUnlockedSpy).toHaveBeenCalledTimes(1));
    expect(regenUnlockedSpy.mock.calls[0]?.[0]).toMatchObject({
      target_track_ids: [GENERATED_TRACK.id],
    });
    await waitFor(() => expect(screen.getByText("A3–E4")).toBeInTheDocument());

    // Lock Bar 2 on all layers via LAYER BARS strip -> click Regen Unlocked
    fireEvent.click(screen.getByRole("button", { name: "Lock Bar 2 on all layers" }));
    expect(screen.getByRole("region", { name: "Layer bar locks" })).toHaveTextContent("3 locked");

    fireEvent.click(screen.getByRole("button", { name: "Regenerate unlocked bars" }));
    await waitFor(() => expect(regenUnlockedSpy).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Regenerated unlocked bars (2 layers)")).toBeInTheDocument();
    expect(screen.getByText("G4")).toBeInTheDocument();
    expect(screen.getByText("G2")).toBeInTheDocument();

    // Unlock All clears all locks
    fireEvent.click(screen.getByRole("button", { name: "Unlock all layer bars" }));
    expect(screen.getByRole("button", { name: "Regenerate unlocked bars" })).toBeDisabled();
  });

  it("updates BPM to genre default_bpm when switching curated genres and preserves BPM on auto", async () => {
    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });

    expect(screen.getByRole("slider", { name: "BPM" })).toHaveTextContent("110.0");

    fireEvent.change(screen.getByLabelText(/^Genre$/i), { target: { value: "lofi_neosoul" } });
    expect(screen.getByRole("slider", { name: "BPM" })).toHaveTextContent("84.0");

    fireEvent.change(screen.getByLabelText(/^Genre$/i), { target: { value: "jazz_swing" } });
    expect(screen.getByRole("slider", { name: "BPM" })).toHaveTextContent("130.0");

    fireEvent.keyDown(screen.getByRole("slider", { name: "BPM" }), { key: "ArrowUp" });
    expect(screen.getByRole("slider", { name: "BPM" })).toHaveTextContent("131.0");

    fireEvent.change(screen.getByLabelText(/^Genre$/i), { target: { value: "auto" } });
    expect(screen.getByRole("slider", { name: "BPM" })).toHaveTextContent("131.0");
  });

  it("auto-populates starter groove on genre select, aborts stale requests, protects custom tracks, and supports regenerate + toggle", async () => {
    let resolveFirst!: (value: Awaited<ReturnType<typeof client.generateStarterGroove>>) => void;
    const starterSpy = vi.spyOn(client, "generateStarterGroove");
    starterSpy
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValueOnce({
        genre_id: "jazz_swing",
        chords: ["Dm9", "G13", "Cmaj9", "A7b9"],
        chord_title: "Autumn Comp",
        chord_feeling: "Warm swing",
        progression_id: "jazz-1",
        roman_numerals: ["ii9", "V13", "Imaj9", "VI7"],
        tracks: [
          {
            id: "starter-jazz-chords",
            name: "Jazz / Swing Chords",
            instrument_id: "acoustic_grand_piano",
            prompt: "jazz chords",
            musical_summary: "Chords",
            role: "chords",
            notes: [{ midi: 60, pitch: "C4", start_beat: 0, duration_beats: 1, velocity: 80 }],
            bars: 4,
            muted: false,
            solo: false,
            volume: 0.8,
            is_starter: true,
          },
          {
            id: "starter-jazz-bass",
            name: "Jazz / Swing Bass",
            instrument_id: "electric_bass_finger",
            prompt: "walking bass",
            musical_summary: "Bass",
            role: "bass",
            notes: [{ midi: 38, pitch: "D2", start_beat: 0, duration_beats: 1, velocity: 88 }],
            bars: 4,
            muted: false,
            solo: false,
            volume: 0.86,
            is_starter: true,
          },
        ],
        drum_variation: "A",
        starter_label: "Jazz / Swing: Autumn Comp",
        usage: DEFAULT_USAGE,
      })
      .mockResolvedValueOnce({
        genre_id: "jazz_swing",
        chords: ["Dm9", "G13", "Cmaj9", "A7b9"],
        tracks: [
          {
            id: "starter-jazz-chords-v2",
            name: "Jazz / Swing Chords v2",
            instrument_id: "acoustic_grand_piano",
            prompt: "jazz chords v2",
            musical_summary: "Chords v2",
            role: "chords",
            notes: [{ midi: 64, pitch: "E4", start_beat: 0, duration_beats: 1, velocity: 82 }],
            bars: 4,
            muted: false,
            solo: false,
            volume: 0.8,
            is_starter: true,
          },
        ],
        drum_variation: "B",
        starter_label: "Jazz / Swing Starter",
        usage: DEFAULT_USAGE,
      });

    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });

    // Rapid switch: lofi_neosoul -> jazz_swing aborts first request and applies latest
    fireEvent.change(screen.getByLabelText(/^Genre$/i), { target: { value: "lofi_neosoul" } });
    const firstSignal = starterSpy.mock.calls[0]?.[1];
    expect(firstSignal?.aborted).toBe(false);

    fireEvent.change(screen.getByLabelText(/^Genre$/i), { target: { value: "jazz_swing" } });
    expect(firstSignal?.aborted).toBe(true);

    expect(await screen.findByText("Jazz / Swing Chords")).toBeInTheDocument();
    expect(screen.getByText("Jazz / Swing Bass")).toBeInTheDocument();
    expect((screen.getByLabelText("Bar 1") as HTMLInputElement).value).toBe("Dm9");
    expect(screen.getByRole("button", { name: /Drums/i })).toHaveAttribute("aria-pressed", "true");

    // Stale resolution from aborted first request is ignored
    await act(async () => {
      resolveFirst({
        genre_id: "lofi_neosoul",
        chords: ["Am9", "Fmaj9", "Dm9", "E7alt"],
        tracks: [
          {
            id: "stale-lofi",
            name: "Stale Lo-Fi",
            instrument_id: "electric_piano_1",
            prompt: "lofi",
            musical_summary: "",
            notes: [],
            bars: 4,
            muted: false,
            solo: false,
            volume: 0.8,
            is_starter: true,
          },
        ],
        drum_variation: "A",
        starter_label: "Lo-Fi",
        usage: DEFAULT_USAGE,
      });
    });
    expect(screen.queryByText("Stale Lo-Fi")).not.toBeInTheDocument();

    // Add a custom user track -> Smart Browser Mode protects it on genre switch
    generate(GENERATED_TRACK);
    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "custom keys" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    const callsBeforeSwitch = starterSpy.mock.calls.length;
    fireEvent.change(screen.getByLabelText(/^Genre$/i), { target: { value: "lofi_neosoul" } });
    expect(starterSpy).toHaveBeenCalledTimes(callsBeforeSwitch);
    expect(screen.getByText("Warm Rhodes")).toBeInTheDocument();
    expect(await screen.findByText(/Kept your custom tracks/i)).toBeInTheDocument();

    // Switch back to jazz_swing with Auto-Groove OFF and click Regenerate -> preserves custom track & existing chords
    fireEvent.click(screen.getByRole("button", { name: /Auto-Groove/i }));
    expect(screen.getByRole("button", { name: /Auto-Groove/i })).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(screen.getByRole("button", { name: "Regenerate starter groove" }));
    expect(await screen.findByText("Jazz / Swing Chords v2")).toBeInTheDocument();
    expect(screen.getByText("Warm Rhodes")).toBeInTheDocument();
    expect(screen.queryByText("Jazz / Swing Chords")).not.toBeInTheDocument();
    expect(starterSpy.mock.calls.at(-1)?.[0]).toMatchObject({
      variation: 1,
      keep_existing_chords: true,
    });
  });

  it("randomizes key root + genre mode on starter generation when unlocked, auto-locks on manual key edits, and protects custom tracks", async () => {
    const starterSpy = vi.spyOn(client, "generateStarterGroove").mockResolvedValue({
      genre_id: "jazz_swing",
      chords: ["Fmaj9", "Gm9", "C13", "Fmaj9"],
      tracks: [
        {
          id: "starter-1",
          name: "Starter Keys",
          instrument_id: "acoustic_grand_piano",
          prompt: "keys",
          musical_summary: "",
          notes: [{ midi: 60, pitch: "C4", start_beat: 0, duration_beats: 1, velocity: 80 }],
          bars: 4,
          muted: false,
          solo: false,
          volume: 0.8,
          is_starter: true,
        },
      ],
      drum_variation: "A",
      starter_label: "Starter",
      usage: DEFAULT_USAGE,
    });

    const randSpy = vi
      .spyOn(Math, "random")
      .mockReturnValueOnce(0.25)
      .mockReturnValueOnce(0.75)
      .mockReturnValueOnce(0.5);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });

    expect(screen.getByRole("button", { name: "Lock key" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    // 1. Genre switch while unlocked randomizes key root & genre-recommended mode
    fireEvent.change(screen.getByLabelText(/^Genre$/i), { target: { value: "jazz_swing" } });
    await waitFor(() => expect(starterSpy).toHaveBeenCalledTimes(1));
    const firstKey = starterSpy.mock.calls[0]?.[0].settings;
    expect(MOCK_CONFIG.key_roots).toContain(firstKey?.key_root);
    expect(["major", "dorian"]).toContain(firstKey?.key_mode);
    expect(`${firstKey?.key_root}|${firstKey?.key_mode}`).not.toBe("A|minor");
    expect((screen.getByLabelText(/^Key$/i) as HTMLSelectElement).value).toBe(firstKey?.key_root);
    expect((screen.getByLabelText(/Scale mode/i) as HTMLSelectElement).value).toBe(
      firstKey?.key_mode,
    );

    // 2. Regenerate while unlocked picks a new random key
    fireEvent.click(screen.getByRole("button", { name: "Regenerate starter groove" }));
    await waitFor(() => expect(starterSpy).toHaveBeenCalledTimes(2));
    const secondKey = starterSpy.mock.calls[1]?.[0].settings;
    expect(["major", "dorian"]).toContain(secondKey?.key_mode);
    expect(`${secondKey?.key_root}|${secondKey?.key_mode}`).not.toBe(
      `${firstKey?.key_root}|${firstKey?.key_mode}`,
    );

    // 3. Manual key edit auto-locks Key -> subsequent Regenerate keeps chosen key
    fireEvent.change(screen.getByLabelText(/^Key$/i), { target: { value: "D" } });
    fireEvent.change(screen.getByLabelText(/Scale mode/i), { target: { value: "minor" } });
    expect(screen.getByRole("button", { name: "Unlock key" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    fireEvent.click(screen.getByRole("button", { name: "Regenerate starter groove" }));
    await waitFor(() => expect(starterSpy).toHaveBeenCalledTimes(3));
    expect(starterSpy.mock.calls[2]?.[0].settings).toMatchObject({
      key_root: "D",
      key_mode: "minor",
    });

    // 4. Unlocking resumes randomization, and custom user tracks keep the key steady on Regenerate
    fireEvent.click(screen.getByRole("button", { name: "Unlock key" }));
    expect(screen.getByRole("button", { name: "Lock key" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    generate(GENERATED_TRACK);
    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "custom" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Regenerate starter groove" }));
    await waitFor(() => expect(starterSpy).toHaveBeenCalledTimes(4));
    expect(starterSpy.mock.calls[3]?.[0].settings).toMatchObject({
      key_root: "D",
      key_mode: "minor",
    });
    randSpy.mockRestore();
  });
});
