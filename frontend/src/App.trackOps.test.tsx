import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import * as client from "./api/client";
import {
  GENERATED_TRACK,
  SECOND_TRACK,
  makeResponse,
  rowFor,
  setupDefaultAppSpies,
} from "./test/appTestHarness";
import { DEFAULT_USAGE } from "./test/fixtures";
import type { TrackData, TrackGenerationResponse } from "./types/music";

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

describe("App track regenerate and extend", () => {
  beforeEach(() => {
    setupDefaultAppSpies();
  });

  afterEach(() => {
    vi.restoreAllMocks();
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
    await screen.findByRole("button", { name: /Generate Track/i });

    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "lush chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "bass" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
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
    await screen.findByRole("button", { name: /Generate Track/i });

    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "seed 1" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Legacy Rhodes")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "seed 2" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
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
    expect(await screen.findByTestId("starter-hub")).toBeInTheDocument();

    await act(async () => {
      resolveLate(makeResponse({ ...legacyTrack, name: "Ghost Revival" }));
      await latePromise;
    });
    expect(screen.queryByText("Ghost Revival")).not.toBeInTheDocument();
    expect(screen.getByTestId("starter-hub")).toBeInTheDocument();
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
    await screen.findByRole("button", { name: /Generate Track/i });

    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "lush chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "bass" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Finger Bass")).toBeInTheDocument();
    expect(screen.getByText("TRACK RACK — 4 BARS")).toBeInTheDocument();

    // Select Warm Rhodes and click +4 extend.
    fireEvent.click(rowFor("Warm Rhodes"));
    fireEvent.click(
      screen.getByRole("button", { name: "+4 bars, extend Warm Rhodes to 8 bars" }),
    );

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
    expect(await screen.findByText("TRACK RACK — 8 BARS")).toBeInTheDocument();
    expect(screen.getByText("8-bar track")).toHaveClass("sr-only");
    expect(screen.getByTitle("8-bar track")).toHaveTextContent("8B");
    expect(screen.getByLabelText("Mute Warm Rhodes")).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("button", { name: "+4 bars, extend Finger Bass to 8 bars" }),
    ).toBeEnabled();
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
    await screen.findByRole("button", { name: /Generate Track/i });
    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    // Error keeps track at 4 bars and shows alert.
    fireEvent.click(
      screen.getByRole("button", { name: "+4 bars, extend Warm Rhodes to 8 bars" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Extend failed");
    expect(screen.getByText("TRACK RACK — 4 BARS")).toBeInTheDocument();

    // Successful extend expands to 8 bars, then Undo collapses back to 4 bars.
    fireEvent.click(
      screen.getByRole("button", { name: "+4 bars, extend Warm Rhodes to 8 bars" }),
    );
    expect(await screen.findByText("TRACK RACK — 8 BARS")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Undo Warm Rhodes" }));
    expect(screen.getByText("TRACK RACK — 4 BARS")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "+4 bars, extend Warm Rhodes to 8 bars" }),
    ).toBeEnabled();

    // Reset loop while extend is in flight -> late resolve is discarded cleanly.
    fireEvent.click(
      screen.getByRole("button", { name: "+4 bars, extend Warm Rhodes to 8 bars" }),
    );
    expect(
      await screen.findByRole("status", { name: "Extending Warm Rhodes" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /New Loop/i }));
    fireEvent.click(screen.getByRole("button", { name: /Clear Loop/i }));
    expect(await screen.findByTestId("starter-hub")).toBeInTheDocument();

    await act(async () => {
      resolveLate(makeResponse({ ...GENERATED_TRACK, bars: 8, name: "Ghost Extended" }));
      await latePromise;
    });
    expect(screen.queryByText("Ghost Extended")).not.toBeInTheDocument();
    expect(screen.getByTestId("starter-hub")).toBeInTheDocument();
  });

  it("uploads and deletes a reference clip, resets active selection to auto, and surfaces delete errors", async () => {
    const uploadedClip = {
      id: "up-groove-1",
      name: "My Groove.mid",
      genre_id: "lofi_neosoul",
      key_root: "C",
      note_count: 16,
      source: "upload" as const,
    };
    const uploadSpy = vi.spyOn(client, "uploadReferenceMidi").mockResolvedValueOnce(uploadedClip);
    const deleteSpy = vi
      .spyOn(client, "deleteReferenceMidi")
      .mockRejectedValueOnce(new Error("Delete failed"))
      .mockResolvedValueOnce(undefined);

    render(<App />);
    await screen.findByText("AI — ADD TRACK");

    const fileInput = screen.getByLabelText("Upload reference MIDI file");
    const file = new File([new Uint8Array([77, 84, 104, 100])], "my-groove.mid", {
      type: "audio/midi",
    });
    fireEvent.change(fileInput, { target: { files: [file] } });

    await waitFor(() => expect(uploadSpy).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("region", { name: "Uploaded references" })).toBeInTheDocument();
    expect(screen.getByLabelText("Reference .mid")).toHaveValue("up-groove-1");

    // Failed delete keeps clip and shows error alert
    fireEvent.click(screen.getByRole("button", { name: "Delete uploaded reference My Groove.mid" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Delete failed");
    expect(deleteSpy).toHaveBeenCalledWith("up-groove-1");
    expect(screen.getByLabelText("Reference .mid")).toHaveValue("up-groove-1");

    // Successful delete removes clip, resets active selection to auto, and shows toast
    fireEvent.click(screen.getByRole("button", { name: "Delete uploaded reference My Groove.mid" }));
    expect(await screen.findByText('Deleted reference "My Groove.mid"')).toBeInTheDocument();
    expect(screen.getByLabelText("Reference .mid")).toHaveValue("auto");
    expect(screen.queryByRole("region", { name: "Uploaded references" })).not.toBeInTheDocument();
  });

  it("reorders tracks with undo/redo, syncs Piano Roll switcher order, avoids extra suggestIdeas calls, and never opens MIDI overlay", async () => {
    const suggestSpy = vi.spyOn(client, "suggestIdeas").mockResolvedValue({
      ideas: [],
      model_used: "mock",
      fallback_used: false,
    });
    vi.spyOn(client, "generateTrack")
      .mockResolvedValueOnce(makeResponse(GENERATED_TRACK))
      .mockResolvedValueOnce(makeResponse(SECOND_TRACK));

    const { container } = render(<App />);
    await screen.findByRole("button", { name: /Generate Track/i });

    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "lush chords" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Warm Rhodes")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Track Prompt/i), { target: { value: "bass" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate Track/i }));
    expect(await screen.findByText("Finger Bass")).toBeInTheDocument();

    await waitFor(() => expect(suggestSpy).toHaveBeenCalledTimes(2));

    const getRowIds = () =>
      Array.from(container.querySelectorAll<HTMLElement>("[data-track-id]")).map((el) =>
        el.getAttribute("data-track-id"),
      );

    expect(getRowIds()).toEqual([GENERATED_TRACK.id, SECOND_TRACK.id]);

    // Move Finger Bass up via button
    fireEvent.click(screen.getByRole("button", { name: "Move Finger Bass up" }));
    expect(getRowIds()).toEqual([SECOND_TRACK.id, GENERATED_TRACK.id]);
    // Track signature is order-insensitive, so suggestIdeas must not fire again
    expect(suggestSpy).toHaveBeenCalledTimes(2);

    // Dragging a track row never opens the MIDI drop overlay
    const bassHandle = screen.getByRole("button", { name: "Reorder Finger Bass, position 1 of 2" });
    const rhodesRow = container.querySelector<HTMLElement>(`[data-track-id="${GENERATED_TRACK.id}"]`)!;
    const dragData: Record<string, string> = {};
    const dt = {
      effectAllowed: "none",
      dropEffect: "none",
      types: ["application/x-bar1-track-id"],
      files: [],
      setData: (k: string, v: string) => {
        dragData[k] = v;
      },
      getData: (k: string) => dragData[k] ?? "",
    };
    fireEvent.dragStart(bassHandle, { dataTransfer: dt });
    fireEvent.dragEnter(rhodesRow, { dataTransfer: dt });
    fireEvent.dragOver(rhodesRow, { dataTransfer: dt });
    expect(screen.queryByTestId("midi-drop-overlay")).not.toBeInTheDocument();
    fireEvent.drop(rhodesRow, { dataTransfer: dt });
    expect(getRowIds()).toEqual([GENERATED_TRACK.id, SECOND_TRACK.id]);
    expect(suggestSpy).toHaveBeenCalledTimes(2);

    // Move Finger Bass up once more, then open Piano Roll to verify switcher order stays synced
    fireEvent.click(screen.getByRole("button", { name: "Move Finger Bass up" }));
    expect(getRowIds()).toEqual([SECOND_TRACK.id, GENERATED_TRACK.id]);

    fireEvent.click(screen.getByRole("button", { name: "Edit notes for Warm Rhodes" }));
    const trackSelect = (await screen.findByLabelText("Edit track")) as HTMLSelectElement;
    const getSwitcherIds = () => Array.from(trackSelect.options).map((opt) => opt.value);
    expect(getSwitcherIds()).toEqual([SECOND_TRACK.id, GENERATED_TRACK.id]);

    // Global undo/redo reverses and reapplies track reorder in Piano Roll switcher
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(getSwitcherIds()).toEqual([GENERATED_TRACK.id, SECOND_TRACK.id]);

    fireEvent.keyDown(window, { key: "z", ctrlKey: true, shiftKey: true });
    expect(getSwitcherIds()).toEqual([SECOND_TRACK.id, GENERATED_TRACK.id]);
  });
});
