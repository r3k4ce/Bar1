import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import * as client from "./api/client";
import { MOCK_CONFIG } from "./test/fixtures";
import {
  GENERATED_TRACK,
  SECOND_TRACK,
  generate,
  setupDefaultAppSpies,
} from "./test/appTestHarness";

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

describe("App chords and preview", () => {
  beforeEach(() => {
    setupDefaultAppSpies();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("previews chords with active bar highlight, stops main playback, and cancels on stop, play, or bar-count change", async () => {
    generate(GENERATED_TRACK);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Track/i });

    // Disabled when no chords exist.
    expect(screen.getByRole("button", { name: "Preview chord progression" })).toBeDisabled();

    // Enter chords and generate a track so we can test transport interaction too.
    fireEvent.change(screen.getByLabelText("Bar 1"), { target: { value: "Am9" } });
    fireEvent.change(screen.getByLabelText("Bar 2"), { target: { value: "Fmaj7" } });
    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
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
  });

  it("cancels active chord preview on arrangement load, clear chords, and new loop reset", async () => {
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
    await screen.findByRole("button", { name: /Generate Track/i });

    fireEvent.change(screen.getByLabelText("Bar 1"), { target: { value: "Am9" } });
    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    // Loading an arrangement stops active chord preview.
    fireEvent.click(screen.getByRole("button", { name: "Preview chord progression" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Stop chord preview" })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Library (1)" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Load Saved Groove" }, { timeout: 5000 }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Load Anyway: Saved Groove" }));
    await waitFor(() => expect(screen.getByText("Saved Groove")).toBeInTheDocument());
    expect(engineMocks.stopPreview).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Preview chord progression" })).toBeInTheDocument();

    // Clearing chords stops active chord preview.
    fireEvent.click(screen.getByRole("button", { name: "Preview chord progression" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Stop chord preview" })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Clear chord chart" }));
    expect(engineMocks.stopPreview).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: "Preview chord progression" })).toBeDisabled();

    // New Loop stops active chord preview.
    fireEvent.change(screen.getByLabelText("Bar 1"), { target: { value: "Dm9" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview chord progression" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Stop chord preview" })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: /New Loop/i }));
    fireEvent.click(screen.getByRole("button", { name: /Clear Loop/i }));
    expect(await screen.findByTestId("starter-hub")).toBeInTheDocument();
    expect(engineMocks.stopPreview).toHaveBeenCalledTimes(3);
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
    await screen.findByRole("button", { name: /Generate Track/i });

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
    await waitFor(() => expect(engineMocks.previewChords).toHaveBeenCalledTimes(2));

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
    await screen.findByRole("button", { name: /Generate Track/i });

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

    vi.spyOn(client, "fetchConfig").mockResolvedValue({
      ...MOCK_CONFIG,
      api_key_configured: false,
    });
    const composeSpy = vi
      .spyOn(client, "composeTrack")
      .mockResolvedValueOnce(instantChordsV0)
      .mockResolvedValueOnce(instantChordsV1);

    render(<App />);
    expect(await screen.findByText("INSTANT COMPOSER — ADD TRACK")).toBeInTheDocument();
    expect(screen.queryByText(/OPENROUTER_API_KEY/i)).not.toBeInTheDocument();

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

    // Start chord preview on the populated chart, then click + Chords in ComposerDock -> stops preview & sends variation 1.
    fireEvent.click(screen.getByRole("button", { name: "Preview chord progression" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Stop chord preview" })).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: "+ Chords" }));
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

    vi.spyOn(client, "fetchConfig").mockResolvedValue({
      ...MOCK_CONFIG,
      api_key_configured: false,
    });
    render(<App />);
    await screen.findByRole("button", { name: "+ Bass" });

    // Pre-populate chords so chords_auto_generated is false.
    fireEvent.change(screen.getByLabelText("Bar 1"), { target: { value: "Dm9" } });
    fireEvent.change(screen.getByLabelText("Bar 2"), { target: { value: "G13" } });

    fireEvent.click(screen.getByRole("button", { name: "+ Bass" }));
    expect(await screen.findByText("Bass v0")).toBeInTheDocument();
    expect(composeSpy).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ role: "bass", variation: 0 }),
    );
    expect((screen.getByLabelText("Bar 1") as HTMLInputElement).value).toBe("Dm9");
    expect((screen.getByLabelText("Bar 2") as HTMLInputElement).value).toBe("G13");
    expect(engineMocks.stopPreview).not.toHaveBeenCalled();

    // Failed compose call displays alert and does NOT increment variation on retry.
    fireEvent.click(screen.getByRole("button", { name: "+ Bass" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Symbolic compose failed");
    expect((screen.getByLabelText("Bar 1") as HTMLInputElement).value).toBe("Dm9");

    fireEvent.click(screen.getByRole("button", { name: "+ Bass" }));
    expect(await screen.findByText("Bass v1-retry")).toBeInTheDocument();
    expect(composeSpy).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({ role: "bass", variation: 1 }),
    );

    // Loop reset resets per-role variation back to 0.
    fireEvent.click(screen.getByRole("button", { name: /New Loop/i }));
    fireEvent.click(screen.getByRole("button", { name: /Clear Loop/i }));
    expect(await screen.findByTestId("starter-hub")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "+ Bass" }));
    expect(await screen.findByText("Bass after-reset")).toBeInTheDocument();
    expect(composeSpy).toHaveBeenNthCalledWith(
      4,
      expect.objectContaining({ role: "bass", variation: 0 }),
    );

    // Arrangement load also resets per-role variation back to 0.
    fireEvent.click(screen.getByRole("button", { name: "Library (1)" }));
    fireEvent.click(screen.getByRole("button", { name: "Load Saved Groove" }));
    fireEvent.click(screen.getByRole("button", { name: "Load Anyway: Saved Groove" }));
    await waitFor(() => expect(screen.getByText("Saved Groove")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "+ Bass" }));
    expect(await screen.findByText("Bass after-load")).toBeInTheDocument();
    expect(composeSpy).toHaveBeenNthCalledWith(
      5,
      expect.objectContaining({ role: "bass", variation: 0 }),
    );
  });

  it("detects chords from existing tracks without triggering the Re-sync banner", async () => {
    generate(GENERATED_TRACK);
    const detectSpy = vi.spyOn(client, "detectChords").mockResolvedValueOnce({
      chords: ["Am9", "Am9", "Fmaj7", "E7"],
      chord_tones: [],
      detected_count: 4,
    });

    render(<App />);
    await screen.findByRole("button", { name: /Generate Track/i });
    expect(screen.queryByRole("button", { name: /Detect/i })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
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

});
