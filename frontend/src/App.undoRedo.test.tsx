import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import * as client from "./api/client";
import { DEFAULT_USAGE } from "./test/fixtures";
import {
  GENERATED_TRACK,
  SECOND_TRACK,
  generate,
  setupDefaultAppSpies,
} from "./test/appTestHarness";
import type { ResyncTracksResponse } from "./types/music";

const engineMocks = vi.hoisted(() => ({
  start: vi.fn().mockResolvedValue(undefined),
  stop: vi.fn(),
  dispose: vi.fn(),
  updateState: vi.fn(),
  getCurrentBeat: vi.fn().mockReturnValue(0),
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

describe("App global undo and redo", () => {
  beforeEach(() => {
    setupDefaultAppSpies();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("undoes and redoes BPM, chord, rename, and track delete via Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, and Ctrl+Y without track selection", async () => {
    generate(GENERATED_TRACK);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Track/i });

    const toolbarUndo = screen.getByRole("button", { name: "Undo last edit" });
    const toolbarRedo = screen.getByRole("button", { name: "Redo last edit" });
    expect(toolbarUndo).toBeDisabled();
    expect(toolbarRedo).toBeDisabled();

    // 1. Add track
    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "rhodes" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();
    expect(toolbarUndo).toBeEnabled();
    expect(toolbarRedo).toBeDisabled();

    // 2. Increase BPM (no track selected)
    fireEvent.click(screen.getByRole("button", { name: "Increase BPM" }));
    expect(screen.getByRole("slider", { name: "BPM" })).toHaveAttribute("aria-valuenow", "111");

    // 3. Edit chord in bar 1
    const chordBar1 = screen.getByLabelText("Bar 1");
    fireEvent.change(chordBar1, { target: { value: "Am9" } });
    expect(chordBar1).toHaveValue("Am9");

    // 4. Rename track
    fireEvent.doubleClick(screen.getByText("Warm Rhodes"));
    const renameInput = screen.getByLabelText("Rename Warm Rhodes");
    fireEvent.change(renameInput, { target: { value: "Lush Keys" } });
    fireEvent.keyDown(renameInput, { key: "Enter" });
    expect(screen.getByText("Lush Keys")).toBeInTheDocument();

    // 5. Delete track
    fireEvent.click(screen.getByRole("button", { name: "Delete Lush Keys" }));
    expect(screen.queryByText("Lush Keys")).not.toBeInTheDocument();

    // Shortcuts ignored while typing in an input
    const promptInput = screen.getByLabelText(/Track Prompt/i);
    fireEvent.keyDown(promptInput, { key: "z", ctrlKey: true });
    expect(screen.queryByText("Lush Keys")).not.toBeInTheDocument();

    // Step backward via Ctrl+Z without any track selected
    fireEvent.keyDown(document, { key: "z", ctrlKey: true });
    expect(screen.getByText("Lush Keys")).toBeInTheDocument();
    expect(toolbarRedo).toBeEnabled();

    fireEvent.keyDown(document, { key: "z", metaKey: true });
    expect(screen.getByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "z", ctrlKey: true });
    expect(screen.getByLabelText("Bar 1")).toHaveValue("");

    fireEvent.keyDown(document, { key: "z", ctrlKey: true });
    expect(screen.getByRole("slider", { name: "BPM" })).toHaveAttribute("aria-valuenow", "110");

    // Step forward via Ctrl+Shift+Z and Ctrl+Y
    fireEvent.keyDown(document, { key: "z", ctrlKey: true, shiftKey: true });
    expect(screen.getByRole("slider", { name: "BPM" })).toHaveAttribute("aria-valuenow", "111");

    fireEvent.keyDown(document, { key: "y", ctrlKey: true });
    expect(screen.getByLabelText("Bar 1")).toHaveValue("Am9");

    // Committing a new edit clears redo stack and disables Redo
    fireEvent.click(screen.getByRole("button", { name: /Drums/i }));
    expect(toolbarRedo).toBeDisabled();
  });

  it("supports global undo and redo in PianoRoll and closes PianoRoll cleanly when undo removes the open track", async () => {
    generate({
      ...GENERATED_TRACK,
      notes: [
        { midi: 57, pitch: "A3", start_beat: 0.12, duration_beats: 1.5, velocity: 82 },
        { midi: 60, pitch: "C4", start_beat: 2.11, duration_beats: 1.5, velocity: 84 },
      ],
    });

    render(<App />);
    await screen.findByRole("button", { name: /Generate Track/i });

    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "rhodes" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    // Open PianoRoll
    fireEvent.click(screen.getByRole("button", { name: "Edit notes for Warm Rhodes" }));
    expect(
      await screen.findByRole("region", { name: "Piano Roll for Warm Rhodes" }),
    ).toBeInTheDocument();

    const prRedo = screen.getByRole("button", { name: "Redo Warm Rhodes" });
    expect(prRedo).toBeDisabled();

    // Quantize notes -> Undo with Ctrl+Z -> Redo with Ctrl+Y
    fireEvent.click(screen.getByRole("button", { name: "Quantize" }));
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(prRedo).toBeEnabled();

    fireEvent.keyDown(window, { key: "y", ctrlKey: true });
    expect(prRedo).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /^Play$/i }));
    await waitFor(() => expect(engineMocks.start).toHaveBeenCalledTimes(1));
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

    // Undo quantize, then undo track creation -> PianoRoll closes cleanly
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(
      screen.queryByRole("region", { name: "Piano Roll for Warm Rhodes" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Warm Rhodes")).not.toBeInTheDocument();

    // Redo restores the track
    fireEvent.click(screen.getByRole("button", { name: "Redo last edit" }));
    expect(screen.getByText("Warm Rhodes")).toBeInTheDocument();
  });

  it("reverts and replays multi-track chord resync in a single atomic global undo/redo step", async () => {
    generate(GENERATED_TRACK);
    generate(SECOND_TRACK);

    const resyncedRhodes = {
      ...GENERATED_TRACK,
      musical_summary: "Resynced Rhodes",
      notes: [{ midi: 62, pitch: "D4", start_beat: 0, duration_beats: 2, velocity: 85 }],
    };
    const resyncedBass = {
      ...SECOND_TRACK,
      musical_summary: "Resynced Bass",
      notes: [{ midi: 38, pitch: "D2", start_beat: 0, duration_beats: 2, velocity: 90 }],
    };

    const resyncResponse: ResyncTracksResponse = {
      tracks: [resyncedRhodes, resyncedBass],
      synced_track_ids: [GENERATED_TRACK.id, SECOND_TRACK.id],
      skipped_track_ids: [],
      failed_track_ids: [],
      warnings: [],
      usage: DEFAULT_USAGE,
    };
    vi.spyOn(client, "resyncTracks").mockResolvedValueOnce(resyncResponse);

    render(<App />);
    await screen.findByRole("button", { name: /Generate Track/i });

    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "rhodes" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "bass" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Finger Bass")).toBeInTheDocument();

    // Start playback once so the lazy audio engine is loaded and receives state updates
    fireEvent.click(screen.getByRole("button", { name: /^Play$/i }));
    await waitFor(() => expect(engineMocks.start).toHaveBeenCalledTimes(1));

    // Edit chord bar 1 to trigger resync banner, then resync all tracks
    fireEvent.change(screen.getByLabelText("Bar 1"), { target: { value: "Dm9" } });
    fireEvent.click(await screen.findByRole("button", { name: /Sync Melodies \(AI\)|Re-sync Tracks/i }));

    await waitFor(() => {
      const last = engineMocks.updateState.mock.calls.at(-1)?.[0] as {
        tracks: Array<{ id: string; notes: Array<{ midi: number }> }>;
      };
      expect(last.tracks.map((t) => t.notes[0]?.midi)).toEqual([62, 38]);
    });

    // Single global undo reverts BOTH resynced tracks at once
    fireEvent.keyDown(document, { key: "z", ctrlKey: true });
    const afterUndo = engineMocks.updateState.mock.calls.at(-1)?.[0] as {
      tracks: Array<{ id: string; notes: Array<{ midi: number }> }>;
    };
    expect(afterUndo.tracks.map((t) => t.notes[0]?.midi)).toEqual([57, 36]);

    // Single global redo reapplies BOTH resynced tracks at once
    fireEvent.keyDown(document, { key: "z", ctrlKey: true, shiftKey: true });
    const afterRedo = engineMocks.updateState.mock.calls.at(-1)?.[0] as {
      tracks: Array<{ id: string; notes: Array<{ midi: number }> }>;
    };
    expect(afterRedo.tracks.map((t) => t.notes[0]?.midi)).toEqual([62, 38]);
  });
});
