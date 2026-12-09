import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import * as client from "./api/client";
import {
  MOCK_CONFIG,
} from "./test/fixtures";
import {
  GENERATED_TRACK,
  SECOND_TRACK,
  generate,
  rowFor,
  setupDefaultAppSpies,
} from "./test/appTestHarness";
import type {
  SuggestIdeasResponse,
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

describe("App workflow", () => {
  beforeEach(() => {
    setupDefaultAppSpies();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("loads config, generates, plays, selects a channel, refines via dock, and undoes", async () => {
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

    // Back button returns the dock to ADD LAYER and clears the row selection.
    fireEvent.click(screen.getByRole("button", { name: /Back to add layer/i }));
    expect(screen.getByText("AI — ADD LAYER")).toBeInTheDocument();
    expect(rowFor("Warm Rhodes")).toHaveAttribute("aria-pressed", "false");
  });

  it("updates musical settings, chords, references, exports MIDI, and resets loop", async () => {
    generate(GENERATED_TRACK);
    const fullExportSpy = vi.spyOn(client, "downloadLoopMidi").mockResolvedValue(undefined);
    const singleExportSpy = vi.spyOn(client, "downloadTrackMidi").mockResolvedValue(undefined);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Part/i });

    fireEvent.change(screen.getByLabelText(/Part Prompt/i), {
      target: { value: "lush neo-soul chords" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Generate Part/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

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

    // New loop reset via confirmation dialog.
    fireEvent.click(screen.getByRole("button", { name: /New Loop/i }));
    fireEvent.click(screen.getByRole("button", { name: /Clear Loop/i }));
    expect(await screen.findByTestId("ghost-row")).toHaveTextContent(/rack is empty/i);
    expect(screen.getByText("AI — ADD LAYER")).toBeInTheDocument();
    expect((screen.getByLabelText(/^Bar 1$/i) as HTMLInputElement).value).toBe("");
  });

  it("handles errors, dismisses alert, deletes selected track, and resets via dialog", async () => {
    const showModalSpy = vi.spyOn(HTMLDialogElement.prototype, "showModal");
    const closeSpy = vi.spyOn(HTMLDialogElement.prototype, "close");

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

  it("auto-refreshes quick-idea chips after generating tracks and resets on loop clear/delete while ignoring late responses", async () => {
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

});
