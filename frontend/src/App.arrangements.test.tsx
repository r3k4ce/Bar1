import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import * as client from "./api/client";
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

describe("App arrangements and dialogs", () => {
  beforeEach(() => {
    setupDefaultAppSpies();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("saves new arrangements, overwrites cleanly, renames, and loads over a dirty playing workspace", async () => {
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
    const recreateInput = await screen.findByRole("textbox", { name: "Arrangement name" });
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

  it("does not intercept Spacebar keydown or keyup on a focused Play/Stop button so native button activation works", async () => {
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

    const stopButton = screen.getByRole("button", { name: /^Stop$/i });
    stopButton.focus();

    const keyDownEvent = new KeyboardEvent("keydown", {
      key: " ",
      code: "Space",
      bubbles: true,
      cancelable: true,
    });
    stopButton.dispatchEvent(keyDownEvent);
    expect(keyDownEvent.defaultPrevented).toBe(false);
    expect(engineMocks.stop).not.toHaveBeenCalled();

    const keyUpEvent = new KeyboardEvent("keyup", {
      key: " ",
      code: "Space",
      bubbles: true,
      cancelable: true,
    });
    stopButton.dispatchEvent(keyUpEvent);
    expect(keyUpEvent.defaultPrevented).toBe(false);
  });

});
