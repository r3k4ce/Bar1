import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  makeResponse,
  rowFor,
  setupDefaultAppSpies,
} from "./test/appTestHarness";
import type {
  ChordLibraryResponse,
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
  retryFailedAudio: vi.fn().mockResolvedValue(true),
  lastOptions: null as {
    onLoadError?: (error: { kind: "instrument" | "drum_kit"; id: string; message: string }) => void;
    onLoadSuccess?: (asset: { kind: "instrument" | "drum_kit"; id: string }) => void;
  } | null,
}));

vi.mock("./audio/engine", () => ({
  LoopAudioEngine: vi.fn(function (options?: {
    onLoadError?: (error: { kind: "instrument" | "drum_kit"; id: string; message: string }) => void;
    onLoadSuccess?: (asset: { kind: "instrument" | "drum_kit"; id: string }) => void;
  }) {
    engineMocks.lastOptions = options ?? null;
    return engineMocks;
  }),
}));

describe("App studio UI", () => {
  beforeEach(() => {
    setupDefaultAppSpies();
  });

  afterEach(() => {
    vi.restoreAllMocks();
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
    await screen.findByText("AI — ADD TRACK");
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
    await screen.findByText("AI — ADD TRACK");

    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "bass" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Finger Bass")).toBeInTheDocument();

    // Opening PianoRoll enters Expanded mode by default and selects the track in ComposerDock
    fireEvent.click(screen.getByRole("button", { name: "Edit notes for Warm Rhodes" }));
    expect(
      await screen.findByRole("region", { name: "Piano Roll for Warm Rhodes" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/TRACK RACK/)).not.toBeInTheDocument();
    expect(screen.getByText(/AI — REFINE: Warm Rhodes/)).toBeInTheDocument();

    // Auditioning a piano key calls engine.previewNote and selects that pitch row
    fireEvent.click(screen.getByRole("button", { name: "Audition C4" }));
    await waitFor(() =>
      expect(engineMocks.previewNote).toHaveBeenCalledWith("electric_piano_1", 60, undefined),
    );
    expect(screen.getByRole("button", { name: "Quantize (1)" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });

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
    fireEvent.click(screen.getByRole("button", { name: "Split view with Track Rack" }));
    expect(screen.getByText(/TRACK RACK/)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Piano Roll for Warm Rhodes" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Expand piano roll" }));
    expect(screen.queryByText(/TRACK RACK/)).not.toBeInTheDocument();

    // Close button returns to ChannelRack and deselects the track back to ADD TRACK
    fireEvent.click(screen.getByRole("button", { name: "Close piano roll" }));
    expect(screen.getByText(/TRACK RACK/)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Piano Roll for Warm Rhodes" })).not.toBeInTheDocument();
    expect(screen.getByText("AI — ADD TRACK")).toBeInTheDocument();

    // Deleting the edited track in Split mode closes PianoRoll cleanly
    fireEvent.click(screen.getByRole("button", { name: "Edit notes for Warm Rhodes" }));
    fireEvent.click(screen.getByRole("button", { name: "Split view with Track Rack" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete Warm Rhodes" }));
    expect(screen.queryByRole("region", { name: "Piano Roll for Warm Rhodes" })).not.toBeInTheDocument();
    expect(screen.getByText(/TRACK RACK/)).toBeInTheDocument();

    // Resetting loop while PianoRoll is open closes it cleanly
    fireEvent.click(screen.getByRole("button", { name: "Edit notes for Finger Bass" }));
    expect(screen.getByRole("region", { name: "Piano Roll for Finger Bass" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /New Loop/i }));
    const clearBtn = screen.queryByRole("button", { name: /Clear Loop/i });
    if (clearBtn) {
      fireEvent.click(clearBtn);
    }
    expect(screen.queryByRole("region", { name: "Piano Roll for Finger Bass" })).not.toBeInTheDocument();
    expect(await screen.findByTestId("starter-hub")).toBeInTheDocument();
  });

  it("preserves Add Layer prompt on error, supports undoable delete toast, inline edit/duplicate, and D/M/S/Esc shortcuts", async () => {
    vi.spyOn(client, "generateTrack")
      .mockRejectedValueOnce(new Error("Temporary generation error"))
      .mockResolvedValueOnce(makeResponse(GENERATED_TRACK));

    render(<App />);
    await screen.findByRole("button", { name: /Generate Track/i });
    expect(document.title).toBe("Bar1 — MIDI Idea Studio");

    // 1. Failed generate preserves Track Prompt
    const partPrompt = screen.getByLabelText(/Track Prompt/i);
    fireEvent.change(partPrompt, { target: { value: "keep this on fail" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Temporary generation error")).toBeInTheDocument();
    expect(partPrompt).toHaveValue("keep this on fail");

    // Succeeding clears Track Prompt and updates document.title
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();
    expect(partPrompt).toHaveValue("");
    await waitFor(() => expect(document.title).toBe("A Minor · 110 BPM — Bar1"));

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

    // 4. Global shortcuts: D toggles drums, M/S mute & solo selected track, Esc clears selection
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
    expect(screen.getByText("AI — ADD TRACK")).toBeInTheDocument();
  });

  it("supports Ctrl+S save and title updates, shortcuts dialog, chord drawer preview, PianoRoll seek, and quick deselect", async () => {
    vi.spyOn(client, "generateTrack").mockResolvedValueOnce(makeResponse(GENERATED_TRACK));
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
    await screen.findByRole("button", { name: /Generate Track/i });
    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    // Ctrl+S opens Save dialog for unsaved arrangement, then saves and updates title; second Ctrl+S updates in place
    fireEvent.keyDown(document, { key: "s", ctrlKey: true });
    const saveInput = await screen.findByRole("textbox", { name: "Arrangement name" });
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
    expect(await screen.findByRole("heading", { name: "Keyboard Shortcuts" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close shortcuts" }));

    // 5. Chord Drawer preview Play/Stop toggle + Esc closes Chord Drawer
    const skipLink = screen.getByRole("link", { name: "Skip to main content" });
    expect(skipLink).toHaveAttribute("href", "#main-content");
    expect(screen.getByRole("main")).toHaveAttribute("id", "main-content");
    expect(screen.getByRole("main")).toHaveAttribute("tabindex", "-1");

    fireEvent.click(screen.getByRole("button", { name: "Chords drawer" }));
    const previewCardBtn = await screen.findByRole(
      "button",
      { name: "Preview Midnight Sway" },
      { timeout: 5000 },
    );
    fireEvent.click(previewCardBtn);
    const stopCardBtn = await screen.findByRole("button", {
      name: "Stop previewing Midnight Sway",
    });
    expect(stopCardBtn).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(stopCardBtn);
    expect(engineMocks.stopPreview).toHaveBeenCalled();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("region", { name: "Chord progression drawer" })).not.toBeInTheDocument();

    // 6. PianoRoll bar ruler click parks edit cursor when stopped, Play starts from it, and click while playing live-seeks
    fireEvent.click(screen.getByRole("button", { name: "Edit notes for Warm Rhodes" }));
    fireEvent.click(screen.getByRole("button", { name: "Bar 2, play from this bar" }));
    expect(engineMocks.start).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /^Play/i }));
    await waitFor(() => expect(engineMocks.start).toHaveBeenCalledWith(4));
    await waitFor(() => expect(document.title).toMatch(/^▶ /));

    fireEvent.click(screen.getByRole("button", { name: "Bar 3, play from this bar" }));
    expect(engineMocks.seekToBeat).toHaveBeenCalledWith(8);

    // Stop returns playhead to parked Bar 2; Return to start button resets to Bar 1; Home shortcut also resets to Bar 1
    fireEvent.click(screen.getByRole("button", { name: /^Stop/i }));
    const positionLcd = screen.getByRole("status", { name: "Loop playback position" });
    expect(positionLcd).toHaveTextContent("Bar 2 · Beat 1");

    fireEvent.click(screen.getByRole("button", { name: "Return to start" }));
    expect(positionLcd).toHaveTextContent("Bar 1 · Beat 1");

    fireEvent.click(screen.getByRole("button", { name: "Bar 3, play from this bar" }));
    expect(positionLcd).toHaveTextContent("Bar 3 · Beat 1");
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.keyDown(document, { key: "Home" });
    expect(positionLcd).toHaveTextContent("Bar 1 · Beat 1");

    // 7. Quick deselect: Esc in PianoRoll closes + deselects; clicking main background and Esc in Refine input deselect
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("region", { name: "Piano Roll for Warm Rhodes" })).not.toBeInTheDocument();
    expect(screen.getByText("AI — ADD TRACK")).toBeInTheDocument();

    fireEvent.click(rowFor("Warm Rhodes"));
    expect(screen.getByText("AI — REFINE: Warm Rhodes")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("main"));
    expect(screen.getByText("AI — ADD TRACK")).toBeInTheDocument();

    fireEvent.click(rowFor("Warm Rhodes"));
    const refineInput = screen.getByLabelText("Refine Warm Rhodes");
    fireEvent.keyDown(refineInput, { key: "Escape" });
    expect(screen.getByText("AI — ADD TRACK")).toBeInTheDocument();
  });

  it("allows Spacebar on focused buttons and ARIA buttons without toggling playback while preserving Spacebar on non-interactive regions", async () => {
    generate(GENERATED_TRACK);
    render(<App />);
    await screen.findByRole("button", { name: /Generate Track/i });

    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    // Spacebar on a native <button> is not intercepted by global playback
    const drumsBtn = screen.getByRole("button", { name: /Drums/i });
    drumsBtn.focus();
    const buttonSpaceDown = new KeyboardEvent("keydown", {
      key: " ",
      code: "Space",
      bubbles: true,
      cancelable: true,
    });
    drumsBtn.dispatchEvent(buttonSpaceDown);
    expect(buttonSpaceDown.defaultPrevented).toBe(false);
    expect(engineMocks.start).not.toHaveBeenCalled();

    // Spacebar on an ARIA button is not intercepted by global playback
    const ariaBtn = document.createElement("div");
    ariaBtn.setAttribute("role", "button");
    ariaBtn.tabIndex = 0;
    document.body.appendChild(ariaBtn);
    ariaBtn.focus();
    const ariaSpaceDown = new KeyboardEvent("keydown", {
      key: " ",
      code: "Space",
      bubbles: true,
      cancelable: true,
    });
    ariaBtn.dispatchEvent(ariaSpaceDown);
    expect(ariaSpaceDown.defaultPrevented).toBe(false);
    expect(engineMocks.start).not.toHaveBeenCalled();
    ariaBtn.remove();

    // Spacebar on document.body still toggles playback
    const bodySpaceDown = new KeyboardEvent("keydown", {
      key: " ",
      code: "Space",
      bubbles: true,
      cancelable: true,
    });
    document.body.dispatchEvent(bodySpaceDown);
    expect(bodySpaceDown.defaultPrevented).toBe(true);
    await waitFor(() => expect(engineMocks.start).toHaveBeenCalledTimes(1));
  });

  it("disables single-character shortcuts across studio and Piano Roll and persists remapped bindings across reload", async () => {
    const offGridTrack: TrackData = {
      ...GENERATED_TRACK,
      notes: [
        { midi: 57, pitch: "A3", start_beat: 0.12, duration_beats: 1.5, velocity: 82 },
        { midi: 60, pitch: "C4", start_beat: 2.11, duration_beats: 1.5, velocity: 78 },
      ],
    };
    generate(offGridTrack);
    const { unmount } = render(<App />);
    await screen.findByRole("button", { name: /Generate Track/i });

    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    // Open ShortcutsDialog via keyboard-reachable header button and turn off single-character shortcuts
    fireEvent.click(screen.getByRole("button", { name: "Keyboard shortcuts" }));
    expect(screen.getByRole("heading", { name: "Keyboard Shortcuts" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("switch", { name: "Single-character shortcuts" }));
    fireEvent.click(screen.getByRole("button", { name: "Close shortcuts" }));

    // ?, d, m, s, Shift+K are all disabled immediately
    fireEvent.keyDown(document, { key: "?" });
    expect(screen.queryByRole("heading", { name: "Keyboard Shortcuts" })).not.toBeInTheDocument();

    fireEvent.keyDown(document, { key: "K", code: "KeyK", shiftKey: true });
    expect(screen.getByRole("button", { name: "Keys, musical typing" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByRole("button", { name: "Keys, musical typing" })).toHaveAttribute(
      "title",
      "Toggle QWERTY musical typing — Z/X shifts octave",
    );

    fireEvent.keyDown(document, { key: "d" });
    expect(screen.getByRole("button", { name: /Drums/i })).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(rowFor("Warm Rhodes"));
    fireEvent.keyDown(document, { key: "m" });
    expect(screen.getByLabelText("Mute Warm Rhodes")).toHaveAttribute("aria-pressed", "false");
    fireEvent.keyDown(document, { key: "s" });
    expect(screen.getByRole("button", { name: "Solo Warm Rhodes" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    // q in PianoRoll is also disabled
    fireEvent.click(screen.getByRole("button", { name: "Edit notes for Warm Rhodes" }));
    engineMocks.updateState.mockClear();
    fireEvent.keyDown(window, { key: "q" });
    expect(engineMocks.updateState).not.toHaveBeenCalled();

    // Remap Toggle drums to Alt + D and Toggle musical typing to Alt + K while single-character shortcuts remain off
    fireEvent.click(screen.getByRole("button", { name: "Keyboard shortcuts" }));
    fireEvent.click(screen.getByRole("button", { name: "Remap Toggle drums" }));
    fireEvent.keyDown(window, { key: "d", altKey: true });
    fireEvent.click(screen.getByRole("button", { name: "Remap Toggle musical typing" }));
    fireEvent.keyDown(window, { key: "k", code: "KeyK", altKey: true });
    fireEvent.click(screen.getByRole("button", { name: "Close shortcuts" }));

    // Simulate reload by unmounting and remounting App
    unmount();
    render(<App />);
    await screen.findByRole("button", { name: /Generate Track/i });

    // Bare d and Shift+K are still disabled after reload, while Alt + D and Alt + K activate them
    fireEvent.keyDown(document, { key: "d" });
    expect(screen.getByRole("button", { name: /Drums/i })).toHaveAttribute("aria-pressed", "false");
    fireEvent.keyDown(document, { key: "K", code: "KeyK", shiftKey: true });
    expect(screen.getByRole("button", { name: "Keys, musical typing" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    fireEvent.keyDown(document, { key: "d", altKey: true });
    expect(screen.getByRole("button", { name: /Drums/i })).toHaveAttribute("aria-pressed", "true");

    const typingButton = screen.getByRole("button", { name: "Keys, musical typing" });
    expect(typingButton).toHaveAttribute(
      "title",
      "Toggle QWERTY musical typing (Alt + K) — Z/X shifts octave",
    );
    fireEvent.keyDown(document, { key: "k", code: "KeyK", altKey: true });
    expect(typingButton).toHaveAttribute("aria-pressed", "true");
    fireEvent.keyDown(document, { key: "k", code: "KeyK", altKey: true });
    expect(typingButton).toHaveAttribute("aria-pressed", "false");

    // Reset defaults and verify interactive focus blocks unremapped Shift+K
    fireEvent.click(screen.getByRole("button", { name: "Keyboard shortcuts" }));
    fireEvent.click(screen.getByRole("button", { name: "Reset defaults" }));
    fireEvent.click(screen.getByRole("button", { name: "Close shortcuts" }));

    typingButton.focus();
    fireEvent.keyDown(typingButton, { key: "K", code: "KeyK", shiftKey: true });
    expect(typingButton).toHaveAttribute("aria-pressed", "false");
    typingButton.blur();
    fireEvent.keyDown(document, { key: "K", code: "KeyK", shiftKey: true });
    expect(typingButton).toHaveAttribute("aria-pressed", "true");
    fireEvent.keyDown(document, { key: "K", code: "KeyK", shiftKey: true });
    expect(typingButton).toHaveAttribute("aria-pressed", "false");
  });

  it("displays failed audio assets in the alert banner with a Retry button and clears on recovery", async () => {
    engineMocks.retryFailedAudio.mockClear();
    engineMocks.retryFailedAudio.mockResolvedValueOnce(true);

    render(<App />);
    await screen.findByLabelText("Reference .mid");

    // Trigger lazy audio engine instantiation before simulating load errors.
    fireEvent.click(screen.getByRole("button", { name: /Drums/i }));
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    await waitFor(() => expect(engineMocks.lastOptions?.onLoadError).toBeTypeOf("function"));

    const onLoadError = engineMocks.lastOptions?.onLoadError;
    expect(onLoadError).toBeTypeOf("function");

    onLoadError?.({
      kind: "instrument",
      id: "electric_piano_1",
      message: "CDN 503",
    });
    onLoadError?.({
      kind: "drum_kit",
      id: "tr909",
      message: "404 Not Found",
    });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Failed to load audio: Electric Piano (Rhodes), TR-909 Club Kit.");

    const retryBtn = screen.getByRole("button", { name: "Retry" });
    fireEvent.click(retryBtn);

    await waitFor(() => {
      expect(engineMocks.retryFailedAudio).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

});
