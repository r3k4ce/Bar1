import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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

  it("loads config, generates a track, plays, refines with Jev, undoes, and exports", async () => {
    const genResponse: TrackGenerationResponse = {
      track: GENERATED_TRACK,
      usage: {
        model: "deepseek/deepseek-v4.1-flash",
        prompt_tokens: 900,
        completion_tokens: 210,
        total_tokens: 1110,
        cost_usd: 0.00025,
        routed_via: "jev_assisted_llm",
        jev_action: "electric_piano_1, chords",
      },
    };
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

    const genSpy = vi.spyOn(client, "generateTrack").mockResolvedValue(genResponse);
    const refineSpy = vi.spyOn(client, "refineTrack").mockResolvedValue(refineResponse);
    const fullExportSpy = vi.spyOn(client, "downloadLoopMidi").mockResolvedValue(undefined);
    const singleExportSpy = vi.spyOn(client, "downloadTrackMidi").mockResolvedValue(undefined);

    render(<App />);

    expect(await screen.findByText(/OPENROUTER_API_KEY/i)).toBeInTheDocument();
    expect(screen.getByText(/Your 4-bar loop is empty/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "4 Bars" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/4-Bar Chord Chart/i)).toBeInTheDocument();

    // Switch to 8 Bars and back to 4 Bars
    fireEvent.click(screen.getByRole("button", { name: "8 Bars" }));
    expect(screen.getByText(/Your 8-bar loop is empty/i)).toBeInTheDocument();
    expect(screen.getByText(/8-Bar Chord Chart/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Bar 8$/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "4 Bars" }));
    expect(screen.getByText(/Your 4-bar loop is empty/i)).toBeInTheDocument();

    // Generate first track
    fireEvent.change(screen.getByLabelText(/Part Prompt/i), {
      target: { value: "lush neo-soul chords" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));

    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();
    expect(genSpy).toHaveBeenCalledTimes(1);

    // Play/Stop are separate buttons with inverse disabled states
    const playButton = () => screen.getByRole("button", { name: /^Play$/i });
    const stopButton = () => screen.getByRole("button", { name: /^Stop$/i });

    fireEvent.click(playButton());
    await waitFor(() => expect(engineMocks.start).toHaveBeenCalledTimes(1));
    expect(playButton()).toBeDisabled();
    expect(stopButton()).toBeEnabled();

    // Stop via button click, then restart and test Spacebar shortcut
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

    // Refine with Jev instant transform
    fireEvent.change(screen.getByLabelText(/Refine Warm Rhodes/i), {
      target: { value: "move up an octave" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Refine$/i }));

    expect(
      await screen.findByText(/Jev Instant \(transpose_up_octave\)/i),
    ).toBeInTheDocument();
    expect(refineSpy).toHaveBeenCalledTimes(1);

    // Undo and mixer toggles
    fireEvent.click(screen.getByRole("button", { name: /Undo Warm Rhodes/i }));
    expect(screen.getByText("Am9 to Fmaj7 progression")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Mute Warm Rhodes/i }));
    fireEvent.click(screen.getByRole("button", { name: /Solo Warm Rhodes/i }));
    fireEvent.change(screen.getByLabelText(/Vol/i), { target: { value: "65" } });

    // Key, Mode, Genre, Swing, BPM, Metronome, and Custom Model controls
    fireEvent.change(screen.getByLabelText(/^Key$/i), { target: { value: "D" } });
    fireEvent.change(screen.getByLabelText(/Scale mode/i), { target: { value: "dorian" } });
    fireEvent.change(screen.getByLabelText(/^Genre$/i), { target: { value: "jazz_swing" } });
    expect(screen.getByRole("slider", { name: "Swing" })).toHaveTextContent("85%");
    fireEvent.keyDown(screen.getByRole("slider", { name: "Swing" }), { key: "ArrowUp" });
    expect(screen.getByRole("slider", { name: "Swing" })).toHaveTextContent("86%");
    fireEvent.change(screen.getByLabelText(/Swing grid/i), { target: { value: "16th" } });
    expect(screen.getByRole("slider", { name: "BPM" })).toHaveTextContent("110.0");
    fireEvent.keyDown(screen.getByRole("slider", { name: "BPM" }), { key: "ArrowUp" });
    expect(screen.getByRole("slider", { name: "BPM" })).toHaveTextContent("111.0");
    fireEvent.click(screen.getByRole("button", { name: /Metronome/i }));
    fireEvent.change(screen.getByLabelText(/^Model$/i), { target: { value: "__custom__" } });
    fireEvent.change(screen.getByLabelText(/Custom OpenRouter model ID/i), {
      target: { value: "qwen/qwen3.8-flash" },
    });

    // Chord strip suggest, edit, and clear
    const suggestSpy = vi.spyOn(client, "suggestChords").mockResolvedValueOnce({
      chords: ["Dm9", "G13", "Cmaj9", "A7b9", "Dm9", "G13", "Em7", "A7"],
      chord_tones: [],
      genre_used: "jazz_swing",
    });
    fireEvent.click(screen.getByRole("button", { name: /Suggest Chords/i }));
    await waitFor(() => expect(suggestSpy).toHaveBeenCalledTimes(1));
    expect((screen.getByLabelText(/^Bar 1$/i) as HTMLInputElement).value).toBe("Dm9");
    fireEvent.change(screen.getByLabelText(/^Bar 2$/i), { target: { value: "G9sus4" } });
    fireEvent.click(screen.getByRole("button", { name: /Clear chord chart/i }));
    expect((screen.getByLabelText(/^Bar 1$/i) as HTMLInputElement).value).toBe("");

    // Click Upload .mid trigger button + upload & select reference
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

    // Quick idea chip populates instrument & prompt; Space inside input does not toggle play
    fireEvent.click(screen.getByRole("button", { name: /Pocket bass/i }));
    const promptInput = screen.getByLabelText(/Part Prompt/i) as HTMLInputElement;
    expect(promptInput.value).toContain("fingerstyle bassline");
    fireEvent.keyDown(promptInput, { key: " ", code: "Space", bubbles: true });
    expect(engineMocks.stop).toHaveBeenCalledTimes(2);

    // Export full & single MIDI
    fireEvent.click(screen.getByRole("button", { name: /Export Full MIDI/i }));
    fireEvent.click(screen.getByRole("button", { name: /Download MIDI for Warm Rhodes/i }));
    await waitFor(() => {
      expect(fullExportSpy).toHaveBeenCalledTimes(1);
      expect(singleExportSpy).toHaveBeenCalledTimes(1);
    });

    // New loop reset via native dialog fallback (or showModal when mocked)
    fireEvent.click(screen.getByRole("button", { name: /New Loop/i }));
    expect(await screen.findByText(/Your 4-bar loop is empty/i)).toBeInTheDocument();
  });

  it("handles errors, dismisses alert, deletes track, and opens confirmation dialog", async () => {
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

    // Trigger generate error and dismiss it
    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Rate limited");
    fireEvent.click(screen.getByRole("button", { name: /Dismiss error/i }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    // Generate successfully (non-Jev LLM path)
    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    // Trigger refine & export errors
    fireEvent.change(screen.getByLabelText(/Refine Warm Rhodes/i), {
      target: { value: "more syncopation" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Refine$/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Refine failed");

    fireEvent.click(screen.getByRole("button", { name: /Export Full MIDI/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Export failed");

    // Confirmation dialog opens when tracks exist; Cancel keeps track, Clear Loop resets
    fireEvent.click(screen.getByRole("button", { name: /New Loop/i }));
    expect(showModalSpy).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));
    expect(closeSpy).toHaveBeenCalledWith("cancel");
    expect(screen.getByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /New Loop/i }));
    fireEvent.click(screen.getByRole("button", { name: /Clear Loop/i }));
    expect(closeSpy).toHaveBeenCalledWith("confirm");
    expect(screen.getByText(/Your 4-bar loop is empty/i)).toBeInTheDocument();

    // Re-add and delete track directly
    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Delete Warm Rhodes/i }));
    expect(screen.getByText(/Your 4-bar loop is empty/i)).toBeInTheDocument();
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

    // Ignored keys when loop is empty
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "a", code: "KeyA", bubbles: true }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true }));
    expect(engineMocks.start).not.toHaveBeenCalled();

    // Generate track and test single-track export error
    fireEvent.change(screen.getByLabelText(/Part Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Download MIDI for Warm Rhodes/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Track export error");

    // Chord suggest & reference upload errors
    vi.spyOn(client, "suggestChords").mockRejectedValueOnce(new Error("Chord error"));
    fireEvent.click(screen.getByRole("button", { name: /Suggest Chords/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Chord error");

    vi.spyOn(client, "uploadReferenceMidi").mockRejectedValueOnce(new Error("Upload error"));
    const badFile = new File([new Uint8Array([1, 2, 3])], "bad.mid", { type: "audio/midi" });
    fireEvent.change(screen.getByLabelText(/Upload reference MIDI file/i), {
      target: { files: [badFile] },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Upload error");

    // Playback failure shows error
    engineMocks.start.mockRejectedValueOnce(new Error("Audio blocked"));
    fireEvent.click(screen.getByRole("button", { name: /^Play$/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Audio blocked");

    // Successful play, then delete last track stops playback
    engineMocks.start.mockResolvedValueOnce(undefined);
    fireEvent.click(screen.getByRole("button", { name: /^Play$/i }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Play$/i })).toBeDisabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: /Delete Warm Rhodes/i }));
    expect(engineMocks.stop).toHaveBeenCalled();
  });
});
