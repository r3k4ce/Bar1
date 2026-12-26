import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import * as client from "./api/client";
import {
  DEFAULT_USAGE,
  MOCK_CONFIG,
} from "./test/fixtures";
import {
  GENERATED_TRACK,
  SECOND_TRACK,
  generate,
  makeResponse,
  rowFor,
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

describe("App starter groove and bar locking", () => {
  beforeEach(() => {
    setupDefaultAppSpies();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("does not intercept Space on the channel select button, and toggles play from non-interactive row areas", async () => {
    generate(GENERATED_TRACK);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Track/i });

    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    const row = rowFor("Warm Rhodes");
    row.focus();
    expect(row).toHaveFocus();
    expect(row.tagName).toBe("BUTTON");

    const playButton = () => screen.getByRole("button", { name: /^Play$/i });
    const stopButton = () => screen.getByRole("button", { name: /^Stop$/i });

    // Space on the focused native select button is not intercepted by global playback.
    const buttonSpace = new KeyboardEvent("keydown", {
      key: " ",
      code: "Space",
      bubbles: true,
      cancelable: true,
    });
    row.dispatchEvent(buttonSpace);
    expect(buttonSpace.defaultPrevented).toBe(false);
    expect(engineMocks.start).not.toHaveBeenCalled();

    // Space on a non-interactive container starts playback and must NOT select the row.
    const rowContainer = row.closest("div")!;
    fireEvent.keyDown(rowContainer, { key: " ", code: "Space" });
    await waitFor(() => expect(stopButton()).toBeEnabled());
    expect(engineMocks.start).toHaveBeenCalledTimes(1);
    expect(row).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByText("AI — REFINE: Warm Rhodes")).not.toBeInTheDocument();

    // Space again stops playback; still no selection.
    fireEvent.keyDown(rowContainer, { key: " ", code: "Space" });
    await waitFor(() => expect(playButton()).toBeEnabled());
    expect(engineMocks.stop).toHaveBeenCalledTimes(1);
    expect(row).toHaveAttribute("aria-pressed", "false");

    // Native select button activates on click while focused.
    fireEvent.click(row);
    expect(row).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("AI — REFINE: Warm Rhodes")).toBeInTheDocument();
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

    fireEvent.keyDown(document, { code: "Space", key: " " });
    await waitFor(() => expect(engineMocks.start).toHaveBeenCalledTimes(1));
    expect(engineMocks.updateState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        drumsEnabled: true,
        drumVariation: "A",
        drumVolume: 0.75,
        genre: "auto",
      }),
    );
    expect(await screen.findByRole("button", { name: "Stop" })).toBeEnabled();

    fireEvent.keyDown(document, { code: "Space", key: " " });
    expect(engineMocks.stop).toHaveBeenCalledTimes(1);

    // Deleting the last melodic track while Drums is enabled keeps drum playback alive
    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Stop" })).toBeEnabled());
    const stopsBeforeDelete = engineMocks.stop.mock.calls.length;

    fireEvent.click(screen.getByRole("button", { name: /Delete Warm Rhodes/i }));
    expect(await screen.findByTestId("starter-hub")).toBeInTheDocument();
    expect(engineMocks.stop).toHaveBeenCalledTimes(stopsBeforeDelete);
    expect(screen.getByRole("button", { name: "Stop" })).toBeEnabled();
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
    await screen.findByRole("button", { name: /Generate Track/i });

    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "bass" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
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

    // Lock Bar 2 on all tracks via LAYER BARS strip -> click Regen Unlocked
    fireEvent.click(screen.getByRole("button", { name: "Lock Bar 2 on all tracks" }));
    expect(screen.getByRole("region", { name: "Track bar locks" })).toHaveTextContent("3 locked");

    fireEvent.click(screen.getByRole("button", { name: "Regen Unlocked bars" }));
    await waitFor(() => expect(regenUnlockedSpy).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Regenerated unlocked bars (2 tracks)")).toBeInTheDocument();
    expect(screen.getByText("G4")).toBeInTheDocument();
    expect(screen.getByText("G2")).toBeInTheDocument();

    // Unlock All clears all locks
    fireEvent.click(screen.getByRole("button", { name: "Unlock all track bars" }));
    expect(screen.getByRole("button", { name: "Regen Unlocked bars" })).toBeDisabled();
  });

  it("updates BPM to genre default_bpm when switching curated genres and preserves BPM on auto", async () => {
    render(<App />);
    await screen.findByRole("button", { name: /Generate Track/i });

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
    await screen.findByRole("button", { name: /Generate Track/i });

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
    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "custom keys" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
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
    await screen.findByRole("button", { name: /Generate Track/i });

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
    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "custom" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Regenerate starter groove" }));
    await waitFor(() => expect(starterSpy).toHaveBeenCalledTimes(4));
    expect(starterSpy.mock.calls[3]?.[0].settings).toMatchObject({
      key_root: "D",
      key_mode: "minor",
    });
    randSpy.mockRestore();
  });

  it("renders Starter Hub and Local Mode ComposerDock without amber banner when api_key_configured is false", async () => {
    vi.spyOn(client, "fetchConfig").mockResolvedValue({
      ...MOCK_CONFIG,
      api_key_configured: false,
    });
    const genSpy = vi.spyOn(client, "generateTrack");
    const refineSpy = vi.spyOn(client, "refineTrack");
    const starterSpy = vi.spyOn(client, "generateStarterGroove").mockResolvedValue({
      genre_id: "lofi_neosoul",
      chords: ["Am9", "Dm9", "G13", "Cmaj9"],
      tracks: [
        { ...GENERATED_TRACK, id: "starter-chords", name: "Lo-Fi Rhodes", is_starter: true },
        { ...SECOND_TRACK, id: "starter-bass", name: "Lo-Fi Bass", is_starter: true },
      ],
      drum_variation: "A",
      starter_label: "Lo-Fi / Neo-Soul",
      usage: DEFAULT_USAGE,
    });

    render(<App />);

    // Wait for Local Mode ComposerDock; no permanent .env / uvicorn banner in viewport
    expect(await screen.findByText("INSTANT COMPOSER — ADD TRACK")).toBeInTheDocument();
    expect(screen.queryByText(/\.env\.example/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/uvicorn/i)).not.toBeInTheDocument();

    // AI Setup disclosure reveals setup instructions on demand
    fireEvent.click(screen.getByRole("button", { name: /Local Mode · AI Setup/i }));
    expect(screen.getByRole("region", { name: "AI setup instructions" })).toHaveTextContent(
      /OPENROUTER_API_KEY/i,
    );

    // AI prompt controls and quick idea chips are disabled and never send requests
    expect(screen.getByRole("button", { name: "Generate Track" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Neo-soul chords" })).toBeDisabled();
    expect(genSpy).not.toHaveBeenCalled();

    // Clicking a Starter Hub genre card loads chords, tracks, and hides the Starter Hub
    const lofiCard = screen.getByRole("button", { name: "Lo-Fi / Neo-Soul · 84 BPM" });
    fireEvent.click(lofiCard);

    expect(await screen.findByText("Lo-Fi Rhodes")).toBeInTheDocument();
    expect(screen.getByText("Lo-Fi Bass")).toBeInTheDocument();
    expect(screen.queryByTestId("starter-hub")).not.toBeInTheDocument();
    expect(starterSpy).toHaveBeenCalledTimes(1);
    expect((screen.getByLabelText("Bar 1") as HTMLInputElement).value).toBe("Am9");

    // Selecting a track in Local Mode keeps Refine disabled so no 503 request can fire
    fireEvent.click(rowFor("Lo-Fi Rhodes"));
    expect(screen.getByRole("button", { name: "Refine" })).toBeDisabled();
    expect(refineSpy).not.toHaveBeenCalled();
  });

  it("avoids Local Mode flash on throttled cold start with API key configured and shows skeletons until config resolves", async () => {
    let resolveConfig!: (value: typeof MOCK_CONFIG) => void;
    vi.spyOn(client, "fetchConfig").mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveConfig = resolve;
        }),
    );

    render(<App />);

    // While /api/config is pending: skeletons + neutral loading shell, zero Local Mode flash
    expect(screen.getAllByTestId("starter-genre-skeleton-card")).toHaveLength(6);
    expect(screen.getByTestId("composer-loading-shell")).toBeInTheDocument();
    expect(screen.getByText("COMPOSER — ADD TRACK")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Local Mode · AI Setup/i })).not.toBeInTheDocument();
    expect(
      screen.queryByText("AI prompt generation requires an OpenRouter API key."),
    ).not.toBeInTheDocument();

    // Resolve config with api_key_configured: true
    await act(async () => {
      resolveConfig({ ...MOCK_CONFIG, api_key_configured: true });
    });

    expect(await screen.findByText("AI — ADD TRACK")).toBeInTheDocument();
    expect(screen.queryByTestId("composer-loading-shell")).not.toBeInTheDocument();
    expect(screen.queryByTestId("starter-genre-skeletons")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Local Mode · AI Setup/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Lo-Fi / Neo-Soul · 84 BPM" })).toBeEnabled();
  });

  it("shows active spinner and highlight on clicked Starter Hub genre card and instant button until request resolves", async () => {
    let resolveStarter!: (value: Awaited<ReturnType<typeof client.generateStarterGroove>>) => void;
    vi.spyOn(client, "generateStarterGroove").mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveStarter = resolve;
        }),
    );

    let resolveInstant!: (value: Awaited<ReturnType<typeof client.composeTrack>>) => void;
    vi.spyOn(client, "composeTrack").mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveInstant = resolve;
        }),
    );

    const { unmount } = render(<App />);

    const lofiCard = await screen.findByRole("button", { name: "Lo-Fi / Neo-Soul · 84 BPM" });
    const jazzCard = screen.getByRole("button", { name: "Jazz / Swing · 130 BPM" });
    fireEvent.click(lofiCard);

    expect(lofiCard).toHaveAttribute("aria-busy", "true");
    expect(lofiCard).toHaveTextContent("Generating…");
    expect(screen.getByTestId("starter-genre-spinner")).toBeInTheDocument();
    expect(jazzCard).toHaveAttribute("aria-disabled", "true");
    expect(jazzCard).not.toHaveAttribute("aria-busy");

    await act(async () => {
      resolveStarter({
        genre_id: "lofi_neosoul",
        chords: ["Am9", "Dm9", "G13", "Cmaj9"],
        tracks: [{ ...GENERATED_TRACK, id: "starter-1", name: "Lo-Fi Rhodes", is_starter: true }],
        drum_variation: "A",
        starter_label: "Lo-Fi / Neo-Soul",
        usage: DEFAULT_USAGE,
      });
    });

    expect(await screen.findByText("Lo-Fi Rhodes")).toBeInTheDocument();
    unmount();
    localStorage.clear();

    // Fresh render to test track-by-track instant button spinner
    render(<App />);
    await screen.findByRole("button", { name: "Lo-Fi / Neo-Soul · 84 BPM" });
    const hub = screen.getByTestId("starter-hub");
    const chordsBtn = Array.from(hub.querySelectorAll("button")).find(
      (btn) => btn.textContent === "Chords",
    )!;
    const padBtn = Array.from(hub.querySelectorAll("button")).find(
      (btn) => btn.textContent === "Pad",
    )!;
    fireEvent.click(chordsBtn);

    expect(chordsBtn).toHaveAttribute("aria-busy", "true");
    expect(chordsBtn).toHaveTextContent("Chords…");
    expect(screen.getByTestId("starter-instant-spinner")).toBeInTheDocument();
    expect(padBtn).toHaveAttribute("aria-disabled", "true");
    expect(padBtn).not.toHaveAttribute("aria-busy");

    await act(async () => {
      resolveInstant({
        track: { ...GENERATED_TRACK, id: "instant-1", name: "Instant Chords" },
        chords_used: ["Am9", "Dm9", "G13", "Cmaj9"],
        chords_auto_generated: true,
        usage: DEFAULT_USAGE,
      });
    });

    expect(await screen.findByText("Instant Chords")).toBeInTheDocument();
  });
});
