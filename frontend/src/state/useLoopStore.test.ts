import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import type { TrackData } from "../types/music";
import { STORAGE_KEY, useLoopStore } from "./useLoopStore";

function makeTrack(id = "t1", name = "Rhodes"): TrackData {
  return {
    id,
    name,
    instrument_id: "electric_piano_1",
    prompt: "chords",
    musical_summary: "Am9",
    notes: [{ midi: 57, pitch: "A3", start_beat: 0, duration_beats: 2, velocity: 80 }],
    muted: false,
    solo: false,
    volume: 0.8,
  };
}

describe("useLoopStore", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("handles corrupt localStorage gracefully and persists updates", () => {
    window.localStorage.setItem(STORAGE_KEY, "{not-valid-json");
    const { result } = renderHook(() => useLoopStore());
    expect(result.current.settings.key_root).toBe("A");
    expect(result.current.tracks).toEqual([]);

    act(() => {
      result.current.updateSettings({ bpm: 128, key_root: "D", key_mode: "major" });
      result.current.setMetronomeEnabled(true);
      result.current.setSelectedModel("qwen/qwen3.8-flash");
      result.current.setCustomModel("custom/model");
      result.current.addTrack(makeTrack("t1", "Rhodes"));
    });

    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") as {
      settings: { bpm: number };
      tracks: TrackData[];
    };
    expect(saved.settings.bpm).toBe(128);
    expect(saved.tracks).toHaveLength(1);
  });

  it("supports refine with undo, mixer controls, delete, and reset", () => {
    const { result } = renderHook(() => useLoopStore());
    const initial = makeTrack("t1", "Rhodes");
    const refined = { ...initial, name: "Rhodes Octave Up" };

    act(() => {
      result.current.addTrack(initial);
      result.current.toggleMute("t1");
      result.current.toggleSolo("t1");
      result.current.setVolume("t1", 1.5);
    });
    expect(result.current.tracks[0]?.muted).toBe(true);
    expect(result.current.tracks[0]?.solo).toBe(true);
    expect(result.current.tracks[0]?.volume).toBe(1);

    act(() => {
      result.current.updateTrackWithUndo(refined);
    });
    expect(result.current.tracks[0]?.name).toBe("Rhodes Octave Up");
    expect(result.current.undoByTrackId.t1?.name).toBe("Rhodes");

    act(() => {
      result.current.undoTrack("t1");
      result.current.undoTrack("nonexistent");
    });
    expect(result.current.tracks[0]?.name).toBe("Rhodes");
    expect(result.current.undoByTrackId.t1).toBeUndefined();

    act(() => {
      result.current.updateTrackWithUndo(makeTrack("missing", "Ghost"));
      result.current.deleteTrack("t1");
    });
    expect(result.current.tracks).toEqual([]);

    act(() => {
      result.current.addTrack(initial);
      result.current.resetLoop();
    });
    expect(result.current.tracks).toEqual([]);

    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        settings: { key_root: "D", key_mode: "minor", bpm: 120 },
        selectedModel: "qwen/qwen3.8-flash",
        metronomeEnabled: true,
      }),
    );
    const { result: hydrated } = renderHook(() => useLoopStore());
    expect(hydrated.current.selectedModel).toBe("qwen/qwen3.8-flash");
    expect(hydrated.current.metronomeEnabled).toBe(true);
    expect(hydrated.current.settings.bars).toBe(4);
    expect(hydrated.current.settings.genre).toBe("auto");
    expect(hydrated.current.settings.chords).toEqual([]);

    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ settings: { key_root: "E", bars: 8 } }),
    );
    const { result: eightBarHydrated } = renderHook(() => useLoopStore());
    expect(eightBarHydrated.current.settings.bars).toBe(8);

    act(() => {
      hydrated.current.setChords(["Dm9", "G13"]);
      hydrated.current.updateChordBar(2, "Cmaj9");
      hydrated.current.setSelectedReferenceId("builtin-jazz");
    });
    expect(hydrated.current.settings.chords[0]).toBe("Dm9");
    expect(hydrated.current.settings.chords[2]).toBe("Cmaj9");
    expect(hydrated.current.selectedReferenceId).toBe("builtin-jazz");
  });

  it("shifts track octaves within bounds without clobbering undo snapshots", () => {
    const { result } = renderHook(() => useLoopStore());
    const track1 = makeTrack("t1", "Rhodes");
    const track2 = {
      ...makeTrack("t2", "Sub Bass"),
      notes: [{ midi: 20, pitch: "G#0", start_beat: 0, duration_beats: 1, velocity: 90 }],
    };

    act(() => {
      result.current.addTrack(track1);
      result.current.addTrack(track2);
      result.current.updateTrackWithUndo({ ...track1, name: "Rhodes v2" });
    });
    expect(result.current.undoByTrackId.t1?.name).toBe("Rhodes");

    act(() => {
      result.current.shiftTrackOctave("t1", 1);
    });
    expect(result.current.tracks[0]?.notes[0]?.midi).toBe(69);
    expect(result.current.tracks[0]?.notes[0]?.pitch).toBe("A4");
    expect(result.current.tracks[1]?.notes[0]?.midi).toBe(20);
    // Single-slot undo remains reserved for the prior AI edit.
    expect(result.current.undoByTrackId.t1?.name).toBe("Rhodes");
    expect(result.current.undoByTrackId.t2).toBeUndefined();

    // Out-of-bounds shift and missing track id are clean no-ops.
    act(() => {
      result.current.shiftTrackOctave("t2", -1);
      result.current.shiftTrackOctave("missing", 1);
    });
    expect(result.current.tracks[1]?.notes[0]?.midi).toBe(20);
    expect(result.current.tracks[1]?.notes[0]?.pitch).toBe("G#0");

    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") as {
      tracks: TrackData[];
    };
    expect(saved.tracks[0]?.notes[0]?.midi).toBe(69);
  });

  it("replaces track content in place while preserving id and latest mixer state, ignoring deleted tracks", () => {
    const { result } = renderHook(() => useLoopStore());
    const t1 = makeTrack("t1", "Rhodes");
    const t2 = makeTrack("t2", "Bass");

    act(() => {
      result.current.addTrack(t1);
      result.current.addTrack(t2);
      // Simulate user changing mixer controls while regeneration is in flight.
      result.current.toggleMute("t1");
      result.current.toggleSolo("t1");
      result.current.setVolume("t1", 0.42);
    });

    const regenerated: TrackData = {
      id: "fresh-backend-id",
      name: "Fresh Rhodes",
      instrument_id: "electric_piano_1",
      prompt: "chords",
      musical_summary: "Fmaj9 -> Em7",
      notes: [{ midi: 65, pitch: "F4", start_beat: 0, duration_beats: 2, velocity: 88 }],
      muted: false,
      solo: false,
      volume: 0.8,
    };

    act(() => {
      result.current.replaceTrackContentWithUndo("t1", regenerated);
    });

    expect(result.current.tracks).toHaveLength(2);
    expect(result.current.tracks[0]).toEqual({
      ...regenerated,
      id: "t1",
      muted: true,
      solo: true,
      volume: 0.42,
    });
    expect(result.current.tracks[1]?.id).toBe("t2");
    expect(result.current.undoByTrackId.t1?.name).toBe("Rhodes");

    act(() => {
      result.current.undoTrack("t1");
    });
    expect(result.current.tracks[0]?.name).toBe("Rhodes");

    // If track was deleted before async response resolves, do not resurrect or write undo.
    act(() => {
      result.current.deleteTrack("t1");
      result.current.replaceTrackContentWithUndo("t1", regenerated);
    });
    expect(result.current.tracks.map((item) => item.id)).toEqual(["t2"]);
    expect(result.current.undoByTrackId.t1).toBeUndefined();
  });
});
