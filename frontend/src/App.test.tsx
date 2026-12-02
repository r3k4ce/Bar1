import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import * as client from "./api/client";
import type { AppConfig, TrackData, TrackGenerationResponse } from "./types/music";

const engineMocks = vi.hoisted(() => ({
  start: vi.fn().mockResolvedValue(undefined),
  stop: vi.fn(),
  dispose: vi.fn(),
  updateState: vi.fn(),
  getCurrentBeat: vi.fn().mockReturnValue(2.0),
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
  ],
  default_model: "deepseek/deepseek-v4.1-flash",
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

    // Play/Stop are separate buttons with inverse disabled states.
    const playButton = () => screen.getByRole("button", { name: /^Play$/i });
    const stopButton = () => screen.getByRole("button", { name: /^Stop$/i });

    fireEvent.click(playButton());
    await waitFor(() => expect(engineMocks.start).toHaveBeenCalledTimes(1));
    expect(playButton()).toBeDisabled();
    expect(stopButton()).toBeEnabled();

    // Stop via button click, then restart and test Spacebar shortcut.
    fireEvent.click(stopButton());
    expect(engineMocks.stop).toHaveBeenCalledTimes(1);
    expect(playButton()).toBeEnabled();
    expect(stopButton()).toBeDisabled();

    fireEvent.click(playButton());
    await waitFor(() => expect(engineMocks.start).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(playButton()).toBeDisabled());
    document.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true }));
    await waitFor(() => expect(engineMocks.stop).toHaveBeenCalledTimes(2));
    expect(playButton()).toBeEnabled();

    // Click the channel row: selection reveals refine mode in the dock.
    fireEvent.click(rowFor("Warm Rhodes"));
    expect(rowFor("Warm Rhodes")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("AI — REFINE: Warm Rhodes")).toBeInTheDocument();
    expect(screen.getByText("Am9 to Fmaj7 progression")).toBeInTheDocument();
    expect(screen.getByText("2 notes")).toBeInTheDocument();
    expect(screen.queryByText("AI — ADD LAYER")).not.toBeInTheDocument();

    // Refine with Jev instant transform.
    fireEvent.change(screen.getByLabelText(/Refine Warm Rhodes/i), {
      target: { value: "move up an octave" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Refine$/i }));

    expect(
      await screen.findByText(/Jev Instant \(transpose_up_octave\)/i),
    ).toBeInTheDocument();
    expect(refineSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/transposed \+1 octave/i)).toBeInTheDocument();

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

    // Key, Mode, Genre, Swing, BPM, Metronome, and Custom Model controls.
    fireEvent.change(screen.getByLabelText(/^Key$/i), { target: { value: "D" } });
    fireEvent.change(screen.getByLabelText(/Scale mode/i), { target: { value: "dorian" } });
    fireEvent.change(screen.getByLabelText(/^Genre$/i), { target: { value: "jazz_swing" } });
    expect(screen.getByRole("slider", { name: "Swing" })).toHaveTextContent("85%");
    expect(screen.getByRole("button", { name: "8th" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.keyDown(screen.getByRole("slider", { name: "Swing" }), { key: "ArrowUp" });
    expect(screen.getByRole("slider", { name: "Swing" })).toHaveTextContent("86%");
    fireEvent.click(screen.getByRole("button", { name: "16th" }));
    expect(screen.getByRole("button", { name: "16th" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("slider", { name: "BPM" })).toHaveTextContent("110.0");
    fireEvent.keyDown(screen.getByRole("slider", { name: "BPM" }), { key: "ArrowUp" });
    expect(screen.getByRole("slider", { name: "BPM" })).toHaveTextContent("111.0");
    fireEvent.click(screen.getByRole("button", { name: /Metronome/i }));
    expect(screen.getByRole("button", { name: /Metronome/i })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.change(screen.getByLabelText(/^Model$/i), { target: { value: "__custom__" } });
    fireEvent.change(screen.getByLabelText(/Custom OpenRouter model ID/i), {
      target: { value: "qwen/qwen3.8-flash" },
    });
    expect(screen.getByLabelText(/Custom OpenRouter model ID/i)).toHaveValue(
      "qwen/qwen3.8-flash",
    );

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
      expect(screen.getByRole("button", { name: /^Play$/i })).toBeDisabled(),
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

    // Space while the row is focused starts playback and must NOT select the row.
    fireEvent.keyDown(row, { key: " ", code: "Space" });
    await waitFor(() => expect(playButton()).toBeDisabled());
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
});
