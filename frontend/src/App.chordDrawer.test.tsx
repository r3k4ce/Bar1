import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import * as client from "./api/client";
import {
  MOCK_CONFIG,
} from "./test/fixtures";
import {
  GENERATED_TRACK,
  generate,
  rowFor,
  setupDefaultAppSpies,
} from "./test/appTestHarness";
import type {
  ChordAlternativesResponse,
  ChordAssistResponse,
  ChordLibraryResponse,
  ChordProgressionItem,
  ResyncTracksResponse,
  TrackData,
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

describe("App chord drawer and resync", () => {
  beforeEach(() => {
    setupDefaultAppSpies();
  });

  afterEach(() => {
    vi.restoreAllMocks();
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
    await screen.findByRole("button", { name: /Generate Track/i });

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
    fireEvent.click(screen.getByRole("button", { name: "Chords drawer" }));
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
    await screen.findByRole("button", { name: /Generate Track/i });
    // Lock the default A minor key so genre switch doesn't randomize into C or dorian before the explicit key/mode changes below.
    fireEvent.click(screen.getByRole("button", { name: "Lock key" }));

    // Open drawer (starts request 1), then rapidly switch genre (aborts request 1, starts request 2).
    fireEvent.click(screen.getByRole("button", { name: "Chords drawer" }));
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
    await waitFor(() =>
      expect(engineMocks.previewSingleChord).toHaveBeenCalledWith("Fmaj9#11"),
    );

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
    await screen.findByRole("button", { name: /Generate Track/i });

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
    await screen.findByRole("button", { name: /Generate Track/i });

    fireEvent.click(screen.getByRole("button", { name: "Chords drawer" }));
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
    await screen.findByRole("button", { name: /Generate Track/i });

    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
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
    await screen.findByRole("button", { name: /Generate Track/i });

    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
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
    expect(await screen.findByTestId("starter-hub")).toBeInTheDocument();
    expect(screen.queryByText("Reset Test Title")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: /chord alternatives/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Track re-sync banner" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Lock bar 1" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    // Re-add track + dirty chord UI state, then Load Arrangement -> resets chord UI state cleanly.
    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Suggest Chords/i }));
    expect(await screen.findByText("Reset Test Title")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Lock bar 2" }));
    expect(screen.getByRole("region", { name: "Track re-sync banner" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Library (1)" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Load Loaded Loop" }, { timeout: 5000 }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Load Anyway: Loaded Loop" }));
    await waitFor(() => expect(screen.getByText("Loaded Loop")).toBeInTheDocument());

    expect((screen.getByLabelText("Bar 1") as HTMLInputElement).value).toBe("Cmaj9");
    expect(screen.queryByText("Reset Test Title")).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Track re-sync banner" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Lock bar 2" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  function dragBpmSlider(slider: HTMLElement, steps: number) {
    fireEvent.pointerDown(slider, { pointerId: 1, button: 0, clientX: 100, clientY: 200 });
    for (let step = 1; step <= steps; step += 1) {
      fireEvent.pointerMove(slider, {
        pointerId: 1,
        button: 0,
        clientX: 100,
        clientY: 200 - step * 4,
      });
    }
    fireEvent.pointerUp(slider, {
      pointerId: 1,
      button: 0,
      clientX: 100,
      clientY: 200 - steps * 4,
    });
  }

  it("emits zero chord library fetches during a 40-step BPM drag for an explicit genre and sends latest BPM on subsequent key changes", async () => {
    const jazzResponse: ChordLibraryResponse = {
      genre_used: "jazz_swing",
      genre_inferred: false,
      progressions: [
        {
          id: "jazz-1",
          genre_id: "jazz_swing",
          title: "Blue Note Turn",
          feeling: "Warm swing ii-V-I",
          mode: "minor",
          spice: "lush",
          mode_match: "exact",
          chords: ["Bm7b5", "E7alt", "Am9", "F#m7b5"],
          roman_numerals: ["iiø7", "V7alt", "i9", "viø7"],
        },
      ],
    };
    const librarySpy = vi.spyOn(client, "fetchChordLibrary").mockResolvedValue(jazzResponse);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Track/i });
    fireEvent.click(screen.getByRole("button", { name: "Lock key" }));

    fireEvent.change(screen.getByLabelText(/^Genre$/i), { target: { value: "jazz_swing" } });
    fireEvent.click(screen.getByRole("button", { name: "Chords drawer" }));
    await waitFor(() => expect(librarySpy).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Blue Note Turn")).toBeInTheDocument();

    const bpmSlider = screen.getByRole("slider", { name: "BPM" });
    const startBpm = Number(bpmSlider.getAttribute("aria-valuenow"));
    dragBpmSlider(bpmSlider, 40);
    expect(Number(bpmSlider.getAttribute("aria-valuenow"))).toBe(startBpm + 40);

    // Wait beyond the debounce window to confirm zero fetches fired for explicit genre.
    await new Promise((resolve) => setTimeout(resolve, 260));
    expect(librarySpy).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Blue Note Turn")).toBeInTheDocument();

    // Changing a non-BPM parameter still passes the latest rounded BPM from the ref.
    fireEvent.change(screen.getByLabelText(/^Key$/i), { target: { value: "C" } });
    await waitFor(() => expect(librarySpy).toHaveBeenCalledTimes(2));
    expect(librarySpy.mock.calls[1]?.[0]).toMatchObject({
      genre: "jazz_swing",
      key_root: "C",
      bpm: startBpm + 40,
    });
  });

  it("debounces a 40-step BPM drag in auto mode to 1 trailing fetch without unmounting progression cards", async () => {
    const initialResponse: ChordLibraryResponse = {
      genre_used: "lofi_neosoul",
      genre_inferred: true,
      progressions: [
        {
          id: "auto-lofi-1",
          genre_id: "lofi_neosoul",
          title: "Velvet Midnight",
          feeling: "Lush neo-soul sway",
          mode: "minor",
          spice: "lush",
          mode_match: "exact",
          chords: ["Am11", "Fmaj9", "Dm9", "E7alt"],
          roman_numerals: ["i11", "bVImaj9", "iv9", "V7alt"],
        },
      ],
    };
    let resolveTrailingFetch!: (value: ChordLibraryResponse) => void;
    const trailingFetchPromise = new Promise<ChordLibraryResponse>((resolve) => {
      resolveTrailingFetch = resolve;
    });
    const librarySpy = vi
      .spyOn(client, "fetchChordLibrary")
      .mockResolvedValueOnce(initialResponse)
      .mockReturnValueOnce(trailingFetchPromise);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Track/i });

    fireEvent.click(screen.getByRole("button", { name: "Chords drawer" }));
    await waitFor(() => expect(librarySpy).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Velvet Midnight")).toBeInTheDocument();

    const drawer = screen.getByRole("region", { name: "Chord progression drawer" });

    const bpmSlider = screen.getByRole("slider", { name: "BPM" });
    dragBpmSlider(bpmSlider, 40);
    expect(bpmSlider).toHaveAttribute("aria-valuenow", "150");

    // Immediately after the 40-step drag, no fetch has fired yet and cards remain mounted with no spinner.
    expect(librarySpy).toHaveBeenCalledTimes(1);
    expect(within(drawer).getByText("Velvet Midnight")).toBeInTheDocument();
    expect(within(drawer).queryByText(/Loading progressions/i)).not.toBeInTheDocument();

    // After the debounce window, exactly 1 trailing fetch fires for BPM 150.
    await waitFor(() => expect(librarySpy).toHaveBeenCalledTimes(2), { timeout: 1000 });
    expect(librarySpy.mock.calls[1]?.[0]).toMatchObject({
      genre: "auto",
      bpm: 150,
    });

    // While the trailing fetch is in flight, progression cards stay visible without spinner flicker.
    expect(within(drawer).getByText("Velvet Midnight")).toBeInTheDocument();
    expect(within(drawer).queryByText(/Loading progressions/i)).not.toBeInTheDocument();

    await act(async () => {
      resolveTrailingFetch({
        genre_used: "drum_and_bass",
        genre_inferred: true,
        progressions: [
          {
            id: "auto-fast-1",
            genre_id: "drum_and_bass",
            title: "Liquid Horizon",
            feeling: "Fast atmospheric rollers",
            mode: "minor",
            spice: "lush",
            mode_match: "exact",
            chords: ["Am9", "Cmaj9", "Dm9", "Em9"],
            roman_numerals: ["i9", "bIIImaj9", "iv9", "v9"],
          },
        ],
      });
      await trailingFetchPromise;
    });

    expect(await screen.findByText("Liquid Horizon")).toBeInTheDocument();
  });

  it("caches successful responses across drawer reopens and revisited keys, and retries cleanly after a failed fetch", async () => {
    const autoResponse: ChordLibraryResponse = {
      genre_used: "lofi_neosoul",
      genre_inferred: true,
      progressions: [
        {
          id: "cached-auto-1",
          genre_id: "lofi_neosoul",
          title: "Cached Auto Pocket",
          feeling: "Instant reopen card",
          mode: "minor",
          spice: "lush",
          mode_match: "exact",
          chords: ["Am9", "Fmaj9", "Dm9", "E7alt"],
          roman_numerals: ["i9", "bVImaj9", "iv9", "V7alt"],
        },
      ],
    };
    const jazzResponse: ChordLibraryResponse = {
      genre_used: "jazz_swing",
      genre_inferred: false,
      progressions: [
        {
          id: "cached-jazz-1",
          genre_id: "jazz_swing",
          title: "Cached Jazz Swing",
          feeling: "Smooth walking changes",
          mode: "minor",
          spice: "lush",
          mode_match: "exact",
          chords: ["Bm7b5", "E7", "Am9", "Am9"],
          roman_numerals: ["iiø7", "V7", "i9", "i9"],
        },
      ],
    };
    const retrySuccessResponse: ChordLibraryResponse = {
      genre_used: "lofi_neosoul",
      genre_inferred: true,
      progressions: [
        {
          id: "retried-d-minor-1",
          genre_id: "lofi_neosoul",
          title: "Recovered D Minor",
          feeling: "Loaded after retry",
          mode: "minor",
          spice: "lush",
          mode_match: "exact",
          chords: ["Dm9", "Bbmaj9", "Gm9", "A7alt"],
          roman_numerals: ["i9", "bVImaj9", "iv9", "V7alt"],
        },
      ],
    };
    const librarySpy = vi
      .spyOn(client, "fetchChordLibrary")
      .mockResolvedValueOnce(autoResponse)
      .mockResolvedValueOnce(jazzResponse)
      .mockRejectedValueOnce(new Error("Chord library unavailable"))
      .mockResolvedValueOnce(retrySuccessResponse);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Track/i });
    fireEvent.click(screen.getByRole("button", { name: "Lock key" }));

    // Initial open -> 1 fetch.
    fireEvent.click(screen.getByRole("button", { name: "Chords drawer" }));
    await waitFor(() => expect(librarySpy).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Cached Auto Pocket")).toBeInTheDocument();

    // Close and reopen with unchanged settings -> 0 additional fetches.
    fireEvent.click(screen.getByRole("button", { name: "Chords drawer" }));
    expect(screen.queryByRole("region", { name: "Chord progression drawer" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Chords drawer" }));
    const reopenedDrawer = screen.getByRole("region", { name: "Chord progression drawer" });
    expect(within(reopenedDrawer).getByText("Cached Auto Pocket")).toBeInTheDocument();
    expect(within(reopenedDrawer).queryByText(/Loading progressions/i)).not.toBeInTheDocument();
    expect(librarySpy).toHaveBeenCalledTimes(1);

    // Switch to jazz_swing (2nd fetch), then revisit auto (0 additional fetches).
    fireEvent.change(screen.getByLabelText(/^Genre$/i), { target: { value: "jazz_swing" } });
    await waitFor(() => expect(librarySpy).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Cached Jazz Swing")).toBeInTheDocument();

    // Reset BPM back to 110 before switching back to auto so query key matches cached auto|A|minor|4|110.
    const bpmSlider = screen.getByRole("slider", { name: "BPM" });
    fireEvent.pointerDown(bpmSlider, { pointerId: 2, button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(bpmSlider, { pointerId: 2, button: 0, clientX: 100, clientY: 180 });
    fireEvent.pointerUp(bpmSlider, { pointerId: 2, button: 0, clientX: 100, clientY: 180 });
    expect(bpmSlider).toHaveAttribute("aria-valuenow", "110");

    fireEvent.change(screen.getByLabelText(/^Genre$/i), { target: { value: "auto" } });
    expect(screen.getByText("Cached Auto Pocket")).toBeInTheDocument();
    expect(librarySpy).toHaveBeenCalledTimes(2);

    // Switch key to D -> fails (3rd fetch) -> error is NOT cached.
    fireEvent.change(screen.getByLabelText(/^Key$/i), { target: { value: "D" } });
    await waitFor(() => expect(librarySpy).toHaveBeenCalledTimes(3));
    expect(await screen.findByRole("alert")).toHaveTextContent("Chord library unavailable");

    // Close and reopen drawer -> retries cleanly (4th fetch) and renders recovered cards.
    fireEvent.click(screen.getByRole("button", { name: "Chords drawer" }));
    fireEvent.click(screen.getByRole("button", { name: "Chords drawer" }));
    await waitFor(() => expect(librarySpy).toHaveBeenCalledTimes(4));
    expect(await screen.findByText("Recovered D Minor")).toBeInTheDocument();
  });

  it("cancels pending auto-mode BPM debounce when closing the drawer or switching key before the timer fires", async () => {
    const librarySpy = vi.spyOn(client, "fetchChordLibrary").mockResolvedValue({
      genre_used: "lofi_neosoul",
      genre_inferred: true,
      progressions: [
        {
          id: "cancel-test-1",
          genre_id: "lofi_neosoul",
          title: "Debounce Guard",
          feeling: "Steady pocket",
          mode: "minor",
          spice: "lush",
          mode_match: "exact",
          chords: ["Am7", "Fmaj7", "Dm7", "E7"],
          roman_numerals: ["i7", "bVImaj7", "iv7", "V7"],
        },
      ],
    });

    render(<App />);
    await screen.findByRole("button", { name: /Generate Track/i });

    fireEvent.click(screen.getByRole("button", { name: "Chords drawer" }));
    await waitFor(() => expect(librarySpy).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Debounce Guard")).toBeInTheDocument();

    // Drag BPM in auto mode and close drawer before debounce fires -> pending timer must be canceled.
    const bpmSlider = screen.getByRole("slider", { name: "BPM" });
    dragBpmSlider(bpmSlider, 10);
    expect(bpmSlider).toHaveAttribute("aria-valuenow", "120");
    fireEvent.click(screen.getByRole("button", { name: "Chords drawer" }));
    await new Promise((resolve) => setTimeout(resolve, 260));
    expect(librarySpy).toHaveBeenCalledTimes(1);

    // Reopen drawer at BPM 120 -> immediate fetch (2nd call).
    fireEvent.click(screen.getByRole("button", { name: "Chords drawer" }));
    await waitFor(() => expect(librarySpy).toHaveBeenCalledTimes(2));
    expect(librarySpy.mock.calls[1]?.[0]).toMatchObject({ key_root: "A", bpm: 120 });

    // Drag BPM to 125, then immediately change Key to C before debounce fires -> immediate fetch for C@125, no fetch for A@125.
    dragBpmSlider(bpmSlider, 5);
    expect(bpmSlider).toHaveAttribute("aria-valuenow", "125");
    fireEvent.change(screen.getByLabelText(/^Key$/i), { target: { value: "C" } });
    await waitFor(() => expect(librarySpy).toHaveBeenCalledTimes(3));
    expect(librarySpy.mock.calls[2]?.[0]).toMatchObject({ key_root: "C", bpm: 125 });

    await new Promise((resolve) => setTimeout(resolve, 260));
    expect(librarySpy).toHaveBeenCalledTimes(3);
  });

});
