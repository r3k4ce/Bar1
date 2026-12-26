import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTrack as makeBaseTrack } from "../test/fixtures";
import type { TrackData } from "../types/music";
import {
  areArrangementsEqual,
  computeArrangementSignature,
  MAX_UNDO_HISTORY,
  PERSIST_DEBOUNCE_MS,
  STORAGE_KEY,
  useLoopStore,
  type ArrangementSnapshot,
} from "./useLoopStore";

function makeTrack(id = "t1", name = "Rhodes"): TrackData {
  return makeBaseTrack({
    id,
    name,
    prompt: "chords",
    musical_summary: "Am9",
    notes: [{ midi: 57, pitch: "A3", start_beat: 0, duration_beats: 2, velocity: 80 }],
  });
}

describe("useLoopStore", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("handles corrupt localStorage gracefully and persists updates", () => {
    window.localStorage.setItem(STORAGE_KEY, "{not-valid-json");
    const { result } = renderHook(() => useLoopStore({ persistDebounceMs: 0 }));
    expect(result.current.settings.key_root).toBe("A");
    expect(result.current.tracks).toEqual([]);

    act(() => {
      result.current.updateSettings({ bpm: 128, key_root: "D", key_mode: "major" });
      result.current.setDrumsEnabled(true);
      result.current.setDrumVariation("B");
      result.current.setDrumVolume(0.6);
      result.current.addTrack(makeTrack("t1", "Rhodes"));
    });

    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") as {
      settings: { bpm: number };
      tracks: TrackData[];
      drumsEnabled: boolean;
      drumVariation: string;
      drumVolume: number;
    };
    expect(saved.settings.bpm).toBe(128);
    expect(saved.tracks).toHaveLength(1);
    expect(saved.drumsEnabled).toBe(true);
    expect(saved.drumVariation).toBe("B");
    expect(saved.drumVolume).toBe(0.6);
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
        customModel: "foo/bar",
        metronomeEnabled: true,
      }),
    );
    const { result: hydrated } = renderHook(() => useLoopStore({ persistDebounceMs: 0 }));
    expect(hydrated.current).not.toHaveProperty("selectedModel");
    expect(hydrated.current).not.toHaveProperty("customModel");
    expect(hydrated.current).not.toHaveProperty("setSelectedModel");
    expect(hydrated.current).not.toHaveProperty("setCustomModel");
    expect(hydrated.current).not.toHaveProperty("lastUsage");
    expect(hydrated.current).not.toHaveProperty("setLastUsage");
    expect(hydrated.current.drumsEnabled).toBe(false);
    expect(hydrated.current.drumVariation).toBe("A");
    expect(hydrated.current.drumVolume).toBe(0.75);
    expect(hydrated.current.settings.bars).toBe(4);
    expect(hydrated.current.settings.genre).toBe("auto");
    expect(hydrated.current.settings.chords).toEqual([]);

    act(() => {
      hydrated.current.setDrumsEnabled(true);
      hydrated.current.setDrumVariation("B");
      hydrated.current.setDrumVolume(1.5);
    });
    expect(hydrated.current.drumsEnabled).toBe(true);
    expect(hydrated.current.drumVariation).toBe("B");
    expect(hydrated.current.drumVolume).toBe(1);

    const { result: rehydratedDrums } = renderHook(() => useLoopStore());
    expect(rehydratedDrums.current.drumsEnabled).toBe(true);
    expect(rehydratedDrums.current.drumVariation).toBe("B");
    expect(rehydratedDrums.current.drumVolume).toBe(1);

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
    const { result } = renderHook(() => useLoopStore({ persistDebounceMs: 0 }));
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
      bars: 4,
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

  it("migrates legacy persisted tracks without bars and allows editing chords beyond 4 bars", () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        settings: { key_root: "A", key_mode: "minor", bpm: 110, bars: 4, chords: ["Am9"] },
        tracks: [
          {
            id: "legacy-4",
            name: "Bass",
            instrument_id: "electric_bass_finger",
            prompt: "bass",
            musical_summary: "",
            notes: [{ midi: 45, pitch: "A2", start_beat: 0, duration_beats: 1, velocity: 85 }],
            muted: false,
            solo: false,
            volume: 0.8,
          },
          {
            id: "legacy-8",
            name: "Lead",
            instrument_id: "lead_2_sawtooth",
            prompt: "lead",
            musical_summary: "",
            notes: [{ midi: 69, pitch: "A4", start_beat: 20, duration_beats: 1, velocity: 90 }],
            muted: false,
            solo: false,
            volume: 0.8,
          },
        ],
        undoByTrackId: {
          "legacy-8": {
            id: "legacy-8",
            name: "Lead v0",
            instrument_id: "lead_2_sawtooth",
            prompt: "lead",
            musical_summary: "",
            notes: [{ midi: 69, pitch: "A4", start_beat: 4, duration_beats: 1, velocity: 80 }],
            muted: false,
            solo: false,
            volume: 0.8,
          },
        },
      }),
    );

    const { result } = renderHook(() => useLoopStore());
    expect(result.current.tracks[0]?.bars).toBe(4);
    expect(result.current.tracks[1]?.bars).toBe(8);
    expect(result.current.undoByTrackId).toEqual({});

    act(() => {
      result.current.updateChordBar(5, "G13");
    });
    expect(result.current.settings.chords[0]).toBe("Am9");
    expect(result.current.settings.chords[5]).toBe("G13");
  });

  it("tracks active arrangement identity, dirty state, load, rename sync, and detach across persistence", () => {
    const { result } = renderHook(() => useLoopStore({ persistDebounceMs: 0 }));
    expect(result.current.activeArrangementId).toBeNull();
    expect(result.current.activeArrangementName).toBeNull();
    expect(result.current.isDirty).toBe(false);

    act(() => {
      result.current.addTrack(makeTrack("t1", "Rhodes"));
    });
    expect(result.current.isDirty).toBe(true);

    act(() => {
      result.current.markArrangementSaved("arr-1", "Late Night");
    });
    expect(result.current.activeArrangementId).toBe("arr-1");
    expect(result.current.activeArrangementName).toBe("Late Night");
    expect(result.current.isDirty).toBe(false);

    // Any musical edit flips isDirty back to true.
    act(() => {
      result.current.updateSettings({ bpm: 124 });
    });
    expect(result.current.isDirty).toBe(true);

    // Persisted active arrangement metadata hydrates cleanly.
    const { result: rehydrated } = renderHook(() => useLoopStore());
    expect(rehydrated.current.activeArrangementId).toBe("arr-1");
    expect(rehydrated.current.activeArrangementName).toBe("Late Night");
    expect(rehydrated.current.isDirty).toBe(true);

    // Loading a saved arrangement replaces workspace, clears undo, and starts clean.
    act(() => {
      result.current.updateTrackWithUndo({ ...makeTrack("t1", "Rhodes"), name: "Edited" });
      result.current.loadArrangement({
        id: "arr-2",
        name: "Funk Jam",
        created_at: "2026-12-02T20:00:00Z",
        updated_at: "2026-12-02T20:00:00Z",
        settings: {
          key_root: "D",
          key_mode: "dorian",
          bpm: 104,
          bars: 4,
          genre: "funk",
          swing: 0.25,
          swing_grid: "16th",
          humanize: 0.01,
          chords: ["Dm9"],
        },
        tracks: [makeTrack("t9", "Funk Bass")],
        metronome_enabled: true,
        drums_enabled: false,
        drum_variation: "A",
        drum_volume: 0.75,
      });
    });
    expect(result.current.activeArrangementId).toBe("arr-2");
    expect(result.current.activeArrangementName).toBe("Funk Jam");
    expect(result.current.tracks.map((t) => t.id)).toEqual(["t9"]);
    expect(result.current.settings.bpm).toBe(104);
    expect(result.current.drumsEnabled).toBe(false);
    expect(result.current.drumVariation).toBe("A");
    expect(result.current.drumVolume).toBe(0.75);
    expect(result.current.undoByTrackId).toEqual({});
    expect(result.current.isDirty).toBe(false);

    act(() => {
      result.current.setDrumsEnabled(true);
    });
    expect(result.current.isDirty).toBe(true);
    act(() => {
      result.current.setDrumsEnabled(false);
    });
    expect(result.current.isDirty).toBe(false);

    // Sync rename updates active name only when ID matches.
    act(() => {
      result.current.syncActiveArrangementName("other", "Nope");
      result.current.syncActiveArrangementName("arr-2", "Funk Jam v2");
    });
    expect(result.current.activeArrangementName).toBe("Funk Jam v2");

    // Detaching active arrangement preserves tracks in editor as unsaved work.
    act(() => {
      result.current.detachArrangementIfActive("other");
    });
    expect(result.current.activeArrangementId).toBe("arr-2");
    act(() => {
      result.current.detachArrangementIfActive("arr-2");
    });
    expect(result.current.activeArrangementId).toBeNull();
    expect(result.current.activeArrangementName).toBeNull();
    expect(result.current.tracks).toHaveLength(1);
    expect(result.current.isDirty).toBe(true);
  });

  it("uses bar1:loop:v1 and migrates barone:loop:v1 or legacy midi-comp:loop:v1 state when primary key is missing", () => {
    expect(STORAGE_KEY).toBe("bar1:loop:v1");

    window.localStorage.setItem(
      "midi-comp:loop:v1",
      JSON.stringify({
        settings: { key_root: "F", key_mode: "dorian", bpm: 98, bars: 4, chords: ["Fm9"] },
        tracks: [makeTrack("legacy-1", "Legacy Keys")],
      }),
    );

    const { result, unmount } = renderHook(() => useLoopStore());
    expect(result.current.settings.key_root).toBe("F");
    expect(result.current.settings.bpm).toBe(98);
    expect(result.current.tracks[0]?.name).toBe("Legacy Keys");
    expect(window.localStorage.getItem("bar1:loop:v1")).not.toBeNull();
    unmount();

    window.localStorage.clear();
    window.localStorage.setItem(
      "midi-comp:loop:v1",
      JSON.stringify({ settings: { key_root: "C", bpm: 90 }, tracks: [] }),
    );
    window.localStorage.setItem(
      "barone:loop:v1",
      JSON.stringify({
        settings: { key_root: "D", key_mode: "minor", bpm: 124, bars: 4, chords: ["Dm7"] },
        tracks: [makeTrack("barone-1", "BarOne Keys")],
      }),
    );

    const { result: baroneResult } = renderHook(() => useLoopStore());
    expect(baroneResult.current.settings.key_root).toBe("D");
    expect(baroneResult.current.settings.bpm).toBe(124);
    expect(baroneResult.current.tracks[0]?.name).toBe("BarOne Keys");
    expect(window.localStorage.getItem("bar1:loop:v1")).not.toBeNull();
  });

  it("prefers bar1:loop:v1 over legacy storage and handles corrupt legacy JSON safely", () => {
    window.localStorage.setItem("barone:loop:v1", "{corrupt-legacy-json");
    const { result: fallbackResult, unmount } = renderHook(() => useLoopStore());
    expect(fallbackResult.current.settings.key_root).toBe("A");
    expect(fallbackResult.current.tracks).toEqual([]);
    unmount();

    window.localStorage.clear();
    window.localStorage.setItem(
      "midi-comp:loop:v1",
      JSON.stringify({ settings: { key_root: "C", bpm: 90 }, tracks: [] }),
    );
    window.localStorage.setItem(
      "barone:loop:v1",
      JSON.stringify({ settings: { key_root: "E", bpm: 112 }, tracks: [] }),
    );
    window.localStorage.setItem(
      "bar1:loop:v1",
      JSON.stringify({ settings: { key_root: "G", bpm: 132 }, tracks: [makeTrack("b1", "Bar1 Lead")] }),
    );

    const { result: primaryResult } = renderHook(() => useLoopStore());
    expect(primaryResult.current.settings.key_root).toBe("G");
    expect(primaryResult.current.settings.bpm).toBe(132);
    expect(primaryResult.current.tracks[0]?.name).toBe("Bar1 Lead");
  });

  it("supports updateTrackNotesWithUndo, 20-step per-track undo, no-op guard, and preserves localStorage schema", () => {
    const { result } = renderHook(() => useLoopStore({ persistDebounceMs: 0 }));
    const initial = makeTrack("t1", "Rhodes");

    act(() => {
      result.current.addTrack(initial);
    });

    // No-op note commit does not push undo snapshot
    act(() => {
      result.current.updateTrackNotesWithUndo("t1", [...initial.notes]);
    });
    expect(result.current.undoByTrackId.t1).toBeUndefined();

    // 3 sequential edits undo cleanly step-by-step
    act(() => {
      result.current.updateTrackNotesWithUndo("t1", [
        { midi: 64, pitch: "E4", start_beat: 2, duration_beats: 1, velocity: 90 },
        { midi: 60, pitch: "C4", start_beat: 0, duration_beats: 1, velocity: 90 },
      ]);
      result.current.updateTrackNotesWithUndo("t1", [
        { midi: 62, pitch: "D4", start_beat: 0.5, duration_beats: 1, velocity: 90 },
      ]);
      result.current.updateTrackNotesWithUndo("t1", [
        { midi: 67, pitch: "G4", start_beat: 1.5, duration_beats: 1, velocity: 90 },
      ]);
    });

    // Notes were sorted on commit
    expect(result.current.tracks[0]?.notes[0]?.midi).toBe(67);
    expect(result.current.undoByTrackId.t1?.notes[0]?.midi).toBe(62);

    // LocalStorage keeps only active arrangement fields without leaking undo history
    const savedRaw = window.localStorage.getItem(STORAGE_KEY) ?? "{}";
    const saved = JSON.parse(savedRaw) as Record<string, unknown>;
    expect(saved.undoStacks).toBeUndefined();
    expect(saved.undoByTrackId).toBeUndefined();
    expect(saved.undoHistory).toBeUndefined();
    expect(saved.redoHistory).toBeUndefined();

    act(() => {
      result.current.undoTrack("t1");
    });
    expect(result.current.tracks[0]?.notes[0]?.midi).toBe(62);
    expect(result.current.undoByTrackId.t1?.notes[0]?.midi).toBe(60);

    act(() => {
      result.current.undoTrack("t1");
    });
    expect(result.current.tracks[0]?.notes.map((n) => n.midi)).toEqual([60, 64]);

    act(() => {
      result.current.undoTrack("t1");
    });
    expect(result.current.tracks[0]?.notes[0]?.midi).toBe(57);
    expect(result.current.undoByTrackId.t1).toBeUndefined();

    // Stack caps at 20 entries
    act(() => {
      for (let step = 1; step <= 25; step += 1) {
        result.current.updateTrackNotesWithUndo("t1", [
          { midi: 60, pitch: "C4", start_beat: step * 0.25, duration_beats: 0.25, velocity: 80 },
        ]);
      }
    });

    let undoCount = 0;
    while (result.current.undoByTrackId.t1) {
      act(() => {
        result.current.undoTrack("t1");
      });
      undoCount += 1;
    }
    expect(undoCount).toBe(20);
    expect(result.current.tracks[0]?.notes[0]?.start_beat).toBe(5 * 0.25);

    // Reset clears stacks
    act(() => {
      result.current.updateTrackNotesWithUndo("t1", [
        { midi: 72, pitch: "C5", start_beat: 0, duration_beats: 1, velocity: 90 },
      ]);
      result.current.resetLoop();
    });
    expect(result.current.undoByTrackId).toEqual({});
  });

  it("batch-replaces tracks with replaceTracksWithUndo, preserving mixer state and independent undo", () => {
    const { result } = renderHook(() => useLoopStore());
    const trackA: TrackData = {
      ...makeTrack("a", "Rhodes"),
      muted: true,
      solo: false,
      volume: 0.35,
    };
    const trackB: TrackData = {
      ...makeTrack("b", "Bass"),
      instrument_id: "electric_bass_finger",
      notes: [{ midi: 45, pitch: "A2", start_beat: 0, duration_beats: 1, velocity: 90 }],
      muted: false,
      solo: true,
      volume: 0.65,
    };
    const trackC = makeTrack("c", "Untouched");

    act(() => {
      result.current.addTrack(trackA);
      result.current.addTrack(trackB);
      result.current.addTrack(trackC);
    });

    const updatedA: TrackData = {
      ...trackA,
      musical_summary: "Dm9",
      notes: [{ midi: 62, pitch: "D4", start_beat: 0, duration_beats: 2, velocity: 84 }],
      muted: false,
      solo: true,
      volume: 0.8,
    };
    const updatedB: TrackData = {
      ...trackB,
      musical_summary: "Dm bass",
      notes: [{ midi: 38, pitch: "D2", start_beat: 0, duration_beats: 1, velocity: 95 }],
      muted: true,
      solo: false,
      volume: 0.8,
    };
    const ghostTrack = makeTrack("ghost", "Deleted");

    act(() => {
      result.current.replaceTracksWithUndo([updatedA, updatedB, ghostTrack]);
    });

    expect(result.current.tracks).toHaveLength(3);
    expect(result.current.tracks[0]).toEqual({
      ...updatedA,
      muted: true,
      solo: false,
      volume: 0.35,
    });
    expect(result.current.tracks[1]).toEqual({
      ...updatedB,
      muted: false,
      solo: true,
      volume: 0.65,
    });
    expect(result.current.tracks[2]).toEqual(trackC);
    expect(result.current.undoByTrackId.a?.notes[0]?.midi).toBe(57);
    expect(result.current.undoByTrackId.b?.notes[0]?.midi).toBe(45);
    expect(result.current.undoByTrackId.c).toBeUndefined();
    expect(result.current.undoByTrackId.ghost).toBeUndefined();

    // Independent per-track undo restores only the targeted track
    act(() => {
      result.current.undoTrack("a");
    });
    expect(result.current.tracks[0]).toEqual(trackA);
    expect(result.current.tracks[1]?.notes[0]?.midi).toBe(38);
    expect(result.current.undoByTrackId.a).toBeUndefined();
    expect(result.current.undoByTrackId.b).toBeDefined();

    act(() => {
      result.current.undoTrack("b");
    });
    expect(result.current.tracks[1]).toEqual(trackB);
    expect(result.current.undoByTrackId.b).toBeUndefined();
  });

  it("supports setTrackInstrument, renameTrack, duplicateTrack, and restoreTrack", () => {
    const { result } = renderHook(() => useLoopStore());
    const source: TrackData = {
      ...makeTrack("t1", "Warm Rhodes"),
      solo: true,
    };
    const second = makeTrack("t2", "Finger Bass");

    act(() => {
      result.current.addTrack(source);
      result.current.addTrack(second);
    });

    act(() => {
      result.current.setTrackInstrument("t1", "acoustic_grand_piano");
      result.current.renameTrack("t1", "  Grand Piano  ");
      result.current.renameTrack("t1", "   ");
    });
    expect(result.current.tracks[0]?.instrument_id).toBe("acoustic_grand_piano");
    expect(result.current.tracks[0]?.name).toBe("Grand Piano");

    let copy1: TrackData | null = null;
    let copy2: TrackData | null = null;
    act(() => {
      copy1 = result.current.duplicateTrack("t1");
    });
    expect(copy1).not.toBeNull();
    expect(copy1!.name).toBe("Grand Piano (Copy)");
    expect(copy1!.id).not.toBe("t1");
    expect(copy1!.solo).toBe(false);
    expect(result.current.tracks.map((t) => t.name)).toEqual([
      "Grand Piano",
      "Grand Piano (Copy)",
      "Finger Bass",
    ]);

    act(() => {
      copy2 = result.current.duplicateTrack("t1");
    });
    expect(copy2!.name).toBe("Grand Piano (Copy 2)");
    expect(result.current.duplicateTrack("missing")).toBeNull();

    // Delete and restore at original index; duplicate restore is ignored
    const snapshot = result.current.tracks[0]!;
    act(() => {
      result.current.deleteTrack("t1");
    });
    expect(result.current.tracks.some((t) => t.id === "t1")).toBe(false);

    act(() => {
      result.current.restoreTrack(snapshot, 0);
      result.current.restoreTrack(snapshot, 0);
    });
    expect(result.current.tracks[0]?.id).toBe("t1");
    expect(result.current.tracks.filter((t) => t.id === "t1")).toHaveLength(1);
  });

  it("toggles, normalizes, preserves, duplicates, and clears per-track and all-track bar locks", () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        settings: { key_root: "A", key_mode: "minor", bpm: 110, bars: 8 },
        tracks: [
          { ...makeTrack("t4", "Four Bar"), bars: 4, locked_bars: [3, 1, 3, -1, 5] },
          { ...makeTrack("t8", "Eight Bar"), bars: 8, locked_bars: [6, 1, 9] },
        ],
      }),
    );

    const { result } = renderHook(() => useLoopStore());
    expect(result.current.tracks[0]?.locked_bars).toEqual([1, 3]);
    expect(result.current.tracks[1]?.locked_bars).toEqual([1, 6]);

    // Toggle individual bar locks & ignore out-of-bounds index on 4-bar track
    act(() => {
      result.current.toggleTrackBarLock("t4", 0);
      result.current.toggleTrackBarLock("t4", 5);
    });
    expect(result.current.tracks[0]?.locked_bars).toEqual([0, 1, 3]);

    // Toggle all layers on Bar 1 (both already locked -> unlocks both)
    act(() => {
      result.current.toggleAllTracksBarLock(1);
    });
    expect(result.current.tracks[0]?.locked_bars).toEqual([0, 3]);
    expect(result.current.tracks[1]?.locked_bars).toEqual([6]);

    // Toggle all layers on Bar 0 (t4 locked, t8 unlocked -> locks all eligible)
    act(() => {
      result.current.toggleAllTracksBarLock(0);
    });
    expect(result.current.tracks[0]?.locked_bars).toEqual([0, 3]);
    expect(result.current.tracks[1]?.locked_bars).toEqual([0, 6]);

    // Toggle all layers on Bar 5 (>= 4 -> only affects 8-bar track)
    act(() => {
      result.current.toggleAllTracksBarLock(5);
    });
    expect(result.current.tracks[0]?.locked_bars).toEqual([0, 3]);
    expect(result.current.tracks[1]?.locked_bars).toEqual([0, 5, 6]);

    // Preserved across replaceTrackContentWithUndo and replaceTracksWithUndo, cloned on duplicate
    act(() => {
      result.current.replaceTrackContentWithUndo("t4", {
        ...makeTrack("fresh", "Four Bar Regenerated"),
        locked_bars: [],
      });
    });
    expect(result.current.tracks[0]?.locked_bars).toEqual([0, 3]);

    let duplicated: TrackData | null = null;
    act(() => {
      duplicated = result.current.duplicateTrack("t4");
    });
    expect(duplicated).not.toBeNull();
    expect(duplicated!.locked_bars).toEqual([0, 3]);

    // Clear all locks across tracks
    act(() => {
      result.current.clearAllTrackBarLocks();
    });
    expect(result.current.tracks.every((t) => (t.locked_bars ?? []).length === 0)).toBe(true);
  });

  it("persists autoGrooveEnabled (default true), tracks ownership on creative edits, and applies starter grooves atomically", () => {
    const { result } = renderHook(() => useLoopStore({ persistDebounceMs: 0 }));
    expect(result.current.autoGrooveEnabled).toBe(true);

    act(() => {
      result.current.setAutoGrooveEnabled(false);
    });
    expect(result.current.autoGrooveEnabled).toBe(false);

    // Survives resetLoop and rehydration
    act(() => {
      result.current.resetLoop();
    });
    expect(result.current.autoGrooveEnabled).toBe(false);

    const { result: rehydrated } = renderHook(() => useLoopStore());
    expect(rehydrated.current.autoGrooveEnabled).toBe(false);

    const starterA: TrackData = { ...makeTrack("s1", "Starter Keys"), is_starter: true };
    const starterB: TrackData = { ...makeTrack("s2", "Starter Bass"), is_starter: true };

    act(() => {
      result.current.applyStarterGroove({
        tracks: [starterA, starterB],
        chords: ["Am9", "Fmaj9", "Dm9", "E7alt"],
        drumVariation: "B",
        enableDrums: true,
      });
    });
    expect(result.current.tracks.map((t) => t.id)).toEqual(["s1", "s2"]);
    expect(result.current.tracks.every((t) => t.is_starter === true)).toBe(true);
    expect(result.current.settings.chords).toEqual(["Am9", "Fmaj9", "Dm9", "E7alt"]);
    expect(result.current.drumVariation).toBe("B");
    expect(result.current.drumsEnabled).toBe(true);

    // Mute/solo/volume do NOT strip is_starter
    act(() => {
      result.current.toggleMute("s1");
      result.current.toggleSolo("s1");
      result.current.setVolume("s1", 0.5);
    });
    expect(result.current.tracks[0]?.is_starter).toBe(true);

    // Creative edits (notes, rename, instrument, bar lock, duplicate) DO promote to user-owned
    act(() => {
      result.current.renameTrack("s1", "My Custom Keys");
    });
    expect(result.current.tracks[0]?.is_starter).toBeFalsy();

    // Also test note edit promotion on s2, then revert or test applyStarterGroove preserves s1
    const userTrack = makeTrack("u1", "User Lead");
    act(() => {
      result.current.addTrack(userTrack);
      result.current.applyStarterGroove({
        tracks: [{ ...makeTrack("s3", "New Starter Pad"), is_starter: true }],
        drumVariation: "A",
        enableDrums: true,
      });
    });
    // s2 (still is_starter) was replaced; s1 (promoted) and u1 (user) were preserved; chords preserved when omitted
    expect(result.current.tracks.map((t) => t.id)).toEqual(["s3", "s1", "u1"]);
    expect(result.current.settings.chords).toEqual(["Am9", "Fmaj9", "Dm9", "E7alt"]);
    expect(result.current.drumVariation).toBe("A");
  });

  it("persists keyLocked (default false) and resets it back to false on resetLoop", () => {
    const { result } = renderHook(() => useLoopStore({ persistDebounceMs: 0 }));
    expect(result.current.keyLocked).toBe(false);

    act(() => {
      result.current.setKeyLocked(true);
    });
    expect(result.current.keyLocked).toBe(true);

    const { result: rehydrated } = renderHook(() => useLoopStore());
    expect(rehydrated.current.keyLocked).toBe(true);

    act(() => {
      result.current.resetLoop();
    });
    expect(result.current.keyLocked).toBe(false);
  });

  it("debounces rapid localStorage writes, flushes on pagehide/beforeunload/unmount, and skips unused arrangement signatures", () => {
    vi.useFakeTimers();
    const setItemSpy = vi.spyOn(Storage.prototype, "setItem");
    const stringifySpy = vi.spyOn(JSON, "stringify");

    const { result, unmount } = renderHook(() => useLoopStore());
    // Initial mount without legacy migration does not serialize or write redundantly
    expect(setItemSpy).not.toHaveBeenCalled();
    expect(stringifySpy).not.toHaveBeenCalled();

    // Multiple rapid edits coalesce into one localStorage write after PERSIST_DEBOUNCE_MS,
    // and activeArrangementId === null skips signature JSON.stringify completely before timer fires.
    act(() => {
      result.current.updateSettings({ bpm: 120 });
      result.current.updateSettings({ bpm: 124 });
      result.current.setDrumVolume(0.5);
      result.current.addTrack(makeTrack("t-fast", "Fast Keys"));
    });
    expect(result.current.isDirty).toBe(true);
    expect(setItemSpy).not.toHaveBeenCalled();
    expect(stringifySpy).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(PERSIST_DEBOUNCE_MS - 1);
    });
    expect(setItemSpy).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(setItemSpy).toHaveBeenCalledTimes(1);
    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") as {
      settings: { bpm: number };
      drumVolume: number;
      tracks: TrackData[];
    };
    expect(saved.settings.bpm).toBe(124);
    expect(saved.drumVolume).toBe(0.5);
    expect(saved.tracks).toHaveLength(1);

    // pagehide flushes immediately and cancels any duplicate delayed write
    setItemSpy.mockClear();
    act(() => {
      result.current.updateSettings({ bpm: 136 });
    });
    expect(setItemSpy).not.toHaveBeenCalled();
    window.dispatchEvent(new Event("pagehide"));
    expect(setItemSpy).toHaveBeenCalledTimes(1);
    expect(
      (JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") as { settings: { bpm: number } })
        .settings.bpm,
    ).toBe(136);
    act(() => {
      vi.advanceTimersByTime(PERSIST_DEBOUNCE_MS);
    });
    expect(setItemSpy).toHaveBeenCalledTimes(1);

    // beforeunload also flushes pending state immediately
    setItemSpy.mockClear();
    act(() => {
      result.current.updateSettings({ bpm: 142 });
    });
    window.dispatchEvent(new Event("beforeunload"));
    expect(setItemSpy).toHaveBeenCalledTimes(1);
    expect(
      (JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") as { settings: { bpm: number } })
        .settings.bpm,
    ).toBe(142);

    // Unmount flushes pending state and cleans up timer
    setItemSpy.mockClear();
    act(() => {
      result.current.updateSettings({ bpm: 150 });
    });
    unmount();
    expect(setItemSpy).toHaveBeenCalledTimes(1);
    expect(
      (JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") as { settings: { bpm: number } })
        .settings.bpm,
    ).toBe(150);
  });

  it("keeps stable === references for all store action callbacks across updates", () => {
    const { result } = renderHook(() => useLoopStore({ persistDebounceMs: 0 }));
    const initialActions = {
      addTrack: result.current.addTrack,
      updateTrackWithUndo: result.current.updateTrackWithUndo,
      updateTrackNotesWithUndo: result.current.updateTrackNotesWithUndo,
      shiftTrackOctave: result.current.shiftTrackOctave,
      replaceTrackContentWithUndo: result.current.replaceTrackContentWithUndo,
      replaceTracksWithUndo: result.current.replaceTracksWithUndo,
      undoTrack: result.current.undoTrack,
      deleteTrack: result.current.deleteTrack,
      toggleMute: result.current.toggleMute,
      toggleSolo: result.current.toggleSolo,
      setVolume: result.current.setVolume,
      setTrackInstrument: result.current.setTrackInstrument,
      renameTrack: result.current.renameTrack,
      toggleTrackBarLock: result.current.toggleTrackBarLock,
      toggleAllTracksBarLock: result.current.toggleAllTracksBarLock,
      clearAllTrackBarLocks: result.current.clearAllTrackBarLocks,
      duplicateTrack: result.current.duplicateTrack,
      restoreTrack: result.current.restoreTrack,
      resetLoop: result.current.resetLoop,
      markArrangementSaved: result.current.markArrangementSaved,
      loadArrangement: result.current.loadArrangement,
    };

    act(() => {
      result.current.addTrack(makeTrack("t1", "Rhodes"));
      result.current.updateSettings({ bpm: 132 });
    });

    for (const [name, fn] of Object.entries(initialActions)) {
      expect(result.current[name as keyof typeof initialActions]).toBe(fn);
    }

    let duplicated: TrackData | null = null;
    act(() => {
      duplicated = result.current.duplicateTrack("t1");
    });
    expect(duplicated).not.toBeNull();
    expect(result.current.tracks).toHaveLength(2);
    expect(result.current.duplicateTrack).toBe(initialActions.duplicateTrack);
  });

  it("supports global undo and redo across chords, settings, drums, octave shifts, renames, instrument swaps, bar locks, and deletes", () => {
    const { result } = renderHook(() => useLoopStore({ persistDebounceMs: 0 }));
    const rhodes = makeTrack("t1", "Rhodes");

    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(false);

    // 1. Add track
    act(() => {
      result.current.addTrack(rhodes);
    });
    // 2. Settings BPM + key
    act(() => {
      result.current.updateSettings({ bpm: 128, key_root: "D" });
    });
    // 3. Chord bar edit
    act(() => {
      result.current.updateChordBar(0, "Dm9");
    });
    // 4. Drum settings
    act(() => {
      result.current.setDrumsEnabled(true);
    });
    act(() => {
      result.current.setDrumVariation("B");
    });
    // 5. Track octave shift
    act(() => {
      result.current.shiftTrackOctave("t1", 1);
    });
    // 6. Instrument swap
    act(() => {
      result.current.setTrackInstrument("t1", "electric_bass_finger");
    });
    // 7. Rename track
    act(() => {
      result.current.renameTrack("t1", "Deep Keys");
    });
    // 8. Bar lock
    act(() => {
      result.current.toggleTrackBarLock("t1", 1);
    });
    // 9. Delete track
    act(() => {
      result.current.deleteTrack("t1");
    });

    expect(result.current.tracks).toHaveLength(0);
    expect(result.current.canUndo).toBe(true);
    expect(result.current.canRedo).toBe(false);

    // Undo delete -> restores track with all prior edits intact
    act(() => result.current.undo());
    expect(result.current.tracks).toHaveLength(1);
    expect(result.current.tracks[0]?.name).toBe("Deep Keys");
    expect(result.current.tracks[0]?.locked_bars).toEqual([1]);
    expect(result.current.canRedo).toBe(true);

    // Undo bar lock
    act(() => result.current.undo());
    expect(result.current.tracks[0]?.locked_bars).toBeUndefined();

    // Undo rename
    act(() => result.current.undo());
    expect(result.current.tracks[0]?.name).toBe("Rhodes");

    // Undo instrument swap
    act(() => result.current.undo());
    expect(result.current.tracks[0]?.instrument_id).toBe("electric_piano_1");

    // Undo octave shift
    act(() => result.current.undo());
    expect(result.current.tracks[0]?.notes[0]?.midi).toBe(57);

    // Undo drum variation & drums enabled
    act(() => result.current.undo());
    expect(result.current.drumVariation).toBe("A");
    act(() => result.current.undo());
    expect(result.current.drumsEnabled).toBe(false);

    // Undo chord bar
    act(() => result.current.undo());
    expect(result.current.settings.chords).toEqual([]);

    // Undo BPM/key settings
    act(() => result.current.undo());
    expect(result.current.settings.bpm).toBe(110);
    expect(result.current.settings.key_root).toBe("A");

    // Undo addTrack
    act(() => result.current.undo());
    expect(result.current.tracks).toHaveLength(0);
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(true);

    // Redo replays all 10 steps forward cleanly
    for (let i = 0; i < 10; i += 1) {
      act(() => result.current.redo());
    }
    expect(result.current.tracks).toHaveLength(0);
    expect(result.current.settings.bpm).toBe(128);
    expect(result.current.settings.chords[0]).toBe("Dm9");
    expect(result.current.drumVariation).toBe("B");
    expect(result.current.canRedo).toBe(false);

    // Undo once to restore track, then commit a new edit -> clears redo stack
    act(() => result.current.undo());
    expect(result.current.canRedo).toBe(true);
    act(() => result.current.renameTrack("t1", "Fresh Branch"));
    expect(result.current.canRedo).toBe(false);
    expect(result.current.tracks[0]?.name).toBe("Fresh Branch");
  });

  it("reverts and replays multi-track replaceTracksWithUndo and batch bar locks in one atomic step", () => {
    const { result } = renderHook(() => useLoopStore({ persistDebounceMs: 0 }));
    const trackA = makeTrack("a", "Rhodes");
    const trackB = makeTrack("b", "Bass");

    act(() => {
      result.current.addTrack(trackA);
      result.current.addTrack(trackB);
    });

    const resyncedA: TrackData = {
      ...trackA,
      notes: [{ midi: 62, pitch: "D4", start_beat: 0, duration_beats: 2, velocity: 80 }],
    };
    const resyncedB: TrackData = {
      ...trackB,
      notes: [{ midi: 38, pitch: "D2", start_beat: 0, duration_beats: 2, velocity: 90 }],
    };

    act(() => {
      result.current.replaceTracksWithUndo([resyncedA, resyncedB]);
    });
    expect(result.current.tracks[0]?.notes[0]?.midi).toBe(62);
    expect(result.current.tracks[1]?.notes[0]?.midi).toBe(38);

    // Single global undo reverts BOTH tracks together
    act(() => result.current.undo());
    expect(result.current.tracks[0]?.notes[0]?.midi).toBe(57);
    expect(result.current.tracks[1]?.notes[0]?.midi).toBe(57);

    // Single global redo reapplies BOTH tracks together
    act(() => result.current.redo());
    expect(result.current.tracks[0]?.notes[0]?.midi).toBe(62);
    expect(result.current.tracks[1]?.notes[0]?.midi).toBe(38);

    // Batch bar lock toggles all tracks in one atomic step
    act(() => result.current.toggleAllTracksBarLock(0));
    expect(result.current.tracks[0]?.locked_bars).toEqual([0]);
    expect(result.current.tracks[1]?.locked_bars).toEqual([0]);

    act(() => result.current.undo());
    expect(result.current.tracks[0]?.locked_bars).toBeUndefined();
    expect(result.current.tracks[1]?.locked_bars).toBeUndefined();
  });

  it("caps global undo history at 50 steps, skips no-ops, and coalesces rapid continuous drags", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useLoopStore({ persistDebounceMs: 0 }));
    act(() => {
      result.current.addTrack(makeTrack("t1", "Rhodes"));
    });

    // No-op edits do not push history
    act(() => {
      result.current.resetLoop();
    });
    expect(result.current.canUndo).toBe(false);
    act(() => {
      result.current.updateSettings({ bpm: 110 }); // already 110
      result.current.setDrumsEnabled(false); // already false
    });
    expect(result.current.canUndo).toBe(false);

    // Rapid BPM drag coalesces into a single history entry
    act(() => {
      result.current.updateSettings({ bpm: 112 });
      vi.advanceTimersByTime(50);
      result.current.updateSettings({ bpm: 115 });
      vi.advanceTimersByTime(50);
      result.current.updateSettings({ bpm: 120 });
    });
    expect(result.current.settings.bpm).toBe(120);
    act(() => result.current.undo());
    expect(result.current.settings.bpm).toBe(110);
    expect(result.current.canUndo).toBe(false);

    // Separate BPM drags past coalesce window create distinct entries
    act(() => {
      result.current.updateSettings({ bpm: 115 });
      vi.advanceTimersByTime(600);
      result.current.updateSettings({ bpm: 125 });
    });
    act(() => result.current.undo());
    expect(result.current.settings.bpm).toBe(115);
    act(() => result.current.undo());
    expect(result.current.settings.bpm).toBe(110);

    // Rapid drum volume drag returning to start value pops the redundant snapshot
    act(() => {
      result.current.setDrumVolume(0.5);
      vi.advanceTimersByTime(50);
      result.current.setDrumVolume(0.75);
    });
    expect(result.current.canUndo).toBe(false);

    // Cap at 50 entries
    for (let step = 1; step <= 60; step += 1) {
      act(() => {
        result.current.updateChordBar(0, `C${step}`);
      });
    }
    let stepsUndone = 0;
    while (result.current.canUndo) {
      act(() => result.current.undo());
      stepsUndone += 1;
    }
    expect(stepsUndone).toBe(50);
    expect(result.current.settings.chords[0]).toBe("C10");
  });

  it("keeps global undo/redo in memory only, resets stacks on reload, and handles quota errors safely", () => {
    const { result, unmount } = renderHook(() => useLoopStore({ persistDebounceMs: 0 }));

    for (let step = 1; step <= 15; step += 1) {
      act(() => {
        result.current.updateChordBar(0, `Am${step}`);
      });
    }
    act(() => result.current.undo());
    expect(result.current.settings.chords[0]).toBe("Am14");
    expect(result.current.canUndo).toBe(true);
    expect(result.current.canRedo).toBe(true);

    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") as Record<
      string,
      unknown
    >;
    expect(saved.undoHistory).toBeUndefined();
    expect(saved.redoHistory).toBeUndefined();
    expect(saved.undoByTrackId).toBeUndefined();
    expect(saved.undoStacks).toBeUndefined();
    unmount();

    // Reload preserves active arrangement while starting with empty in-memory undo/redo stacks
    const reloaded = renderHook(() => useLoopStore({ persistDebounceMs: 0 }));
    expect(reloaded.result.current.settings.chords[0]).toBe("Am14");
    expect(reloaded.result.current.canUndo).toBe(false);
    expect(reloaded.result.current.canRedo).toBe(false);
    expect(reloaded.result.current.undoByTrackId).toEqual({});

    // Quota error on localStorage.setItem is caught safely without throwing
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });

    expect(() => {
      act(() => {
        reloaded.result.current.updateSettings({ bpm: 135 });
      });
    }).not.toThrow();
    expect(reloaded.result.current.settings.bpm).toBe(135);
  });

  it("computes exact isDirty structurally without JSON.stringify on mixer edits, revert-to-saved, and reload", () => {
    vi.useFakeTimers();
    const stringifySpy = vi.spyOn(JSON, "stringify");

    const { result, unmount } = renderHook(() => useLoopStore());
    const t1 = makeTrack("t1", "Rhodes");
    const t2 = makeTrack("t2", "Bass");

    act(() => {
      result.current.addTrack(t1);
      result.current.addTrack(t2);
      result.current.markArrangementSaved("arr-struct", "Structural Test");
    });
    expect(result.current.isDirty).toBe(false);

    // Clear spy after save so we verify subsequent mixer edits do not call JSON.stringify before debounce
    stringifySpy.mockClear();

    // Volume drag -> dirty, zero JSON.stringify calls
    act(() => {
      result.current.setVolume("t1", 0.5);
      result.current.setVolume("t1", 0.45);
      result.current.setVolume("t1", 0.4);
    });
    expect(result.current.isDirty).toBe(true);
    expect(stringifySpy).not.toHaveBeenCalled();

    // Revert volume back to saved value (0.8) -> clean, still zero JSON.stringify calls
    act(() => {
      result.current.setVolume("t1", t1.volume);
    });
    expect(result.current.isDirty).toBe(false);
    expect(stringifySpy).not.toHaveBeenCalled();

    // Toggle mute and solo, then revert -> exact dirty tracking without JSON.stringify
    act(() => {
      result.current.toggleMute("t1");
    });
    expect(result.current.isDirty).toBe(true);
    act(() => {
      result.current.toggleSolo("t2");
    });
    expect(result.current.isDirty).toBe(true);
    act(() => {
      result.current.toggleMute("t1");
      result.current.toggleSolo("t2");
    });
    expect(result.current.isDirty).toBe(false);
    expect(stringifySpy).not.toHaveBeenCalled();

    // Note edit and revert via undo -> exact dirty tracking
    act(() => {
      result.current.updateTrackNotesWithUndo("t1", [
        { midi: 60, pitch: "C4", start_beat: 0, duration_beats: 1, velocity: 90 },
      ]);
    });
    expect(result.current.isDirty).toBe(true);
    act(() => {
      result.current.undoTrack("t1");
    });
    expect(result.current.isDirty).toBe(false);
    expect(stringifySpy).not.toHaveBeenCalled();

    // Rename and bar-lock edit, then revert -> exact dirty tracking
    act(() => {
      result.current.renameTrack("t1", "Electric Rhodes");
    });
    expect(result.current.isDirty).toBe(true);
    act(() => {
      result.current.renameTrack("t1", "Rhodes");
    });
    expect(result.current.isDirty).toBe(false);

    act(() => {
      result.current.toggleTrackBarLock("t1", 0);
    });
    expect(result.current.isDirty).toBe(true);
    act(() => {
      result.current.toggleTrackBarLock("t1", 0);
    });
    expect(result.current.isDirty).toBe(false);
    expect(stringifySpy).not.toHaveBeenCalled();

    // Flush to localStorage, unmount, and reload: hydrated snapshot avoids JSON.stringify on mixer edits
    act(() => {
      result.current.setVolume("t1", 0.6);
    });
    unmount();

    stringifySpy.mockClear();
    const { result: reloaded, unmount: unmountReloaded } = renderHook(() => useLoopStore());
    expect(reloaded.current.isDirty).toBe(true);
    expect(stringifySpy).not.toHaveBeenCalled();

    act(() => {
      reloaded.current.setVolume("t1", t1.volume);
    });
    expect(reloaded.current.isDirty).toBe(false);
    expect(stringifySpy).not.toHaveBeenCalled();
    unmountReloaded();

    // Legacy localStorage with opaque/non-JSON savedSignature falls back cleanly
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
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
        tracks: [t1],
        drumsEnabled: false,
        drumVariation: "A",
        drumVolume: 0.75,
        activeArrangementId: "legacy-arr",
        activeArrangementName: "Legacy",
        savedSignature: "opaque-legacy-signature",
      }),
    );

    const { result: legacy } = renderHook(() => useLoopStore());
    expect(legacy.current.activeArrangementId).toBe("legacy-arr");
    expect(legacy.current.isDirty).toBe(true);
  });

  it("loads legacy payloads with undo history and JSON-stringified savedSignature cleanly and upgrades on save", () => {
    const t1 = makeTrack("t1", "Rhodes");
    const legacySettings = {
      key_root: "A",
      key_mode: "minor" as const,
      bpm: 110,
      bars: 4 as const,
      genre: "auto",
      swing: 0,
      swing_grid: "16th" as const,
      humanize: 0,
      chords: ["Am9"],
    };
    const legacySavedSignature = JSON.stringify({
      settings: legacySettings,
      tracks: [t1],
      drumsEnabled: false,
      drumVariation: "A",
      drumVolume: 0.75,
    });

    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        settings: legacySettings,
        tracks: [t1],
        drumsEnabled: false,
        drumVariation: "A",
        drumVolume: 0.75,
        activeArrangementId: "legacy-json-arr",
        activeArrangementName: "Legacy JSON",
        savedSignature: legacySavedSignature,
        undoByTrackId: { t1 },
        undoHistory: [
          {
            settings: { ...legacySettings, bpm: 100 },
            tracks: [t1],
            drumsEnabled: false,
            drumVariation: "A",
            drumVolume: 0.75,
          },
        ],
        redoHistory: [
          {
            settings: { ...legacySettings, bpm: 120 },
            tracks: [t1],
            drumsEnabled: false,
            drumVariation: "A",
            drumVolume: 0.75,
          },
        ],
      }),
    );

    const { result, unmount } = renderHook(() => useLoopStore({ persistDebounceMs: 0 }));
    expect(result.current.activeArrangementId).toBe("legacy-json-arr");
    expect(result.current.isDirty).toBe(false);
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(false);
    expect(result.current.undoByTrackId).toEqual({});
    expect(result.current.savedSignature).toMatch(/^v1:[0-9a-f]{16}$/);

    // Edit flips dirty -> true and writes compact format without legacy undo keys
    act(() => {
      result.current.updateSettings({ bpm: 122 });
    });
    expect(result.current.isDirty).toBe(true);

    const persisted = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") as Record<
      string,
      unknown
    >;
    expect(persisted.undoHistory).toBeUndefined();
    expect(persisted.redoHistory).toBeUndefined();
    expect(persisted.undoByTrackId).toBeUndefined();
    expect(typeof persisted.savedSignature).toBe("string");
    expect((persisted.savedSignature as string).length).toBeLessThan(64);
    expect(persisted.savedSignature).toMatch(/^v1:[0-9a-f]{16}$/);

    // Revert restores clean state
    act(() => {
      result.current.updateSettings({ bpm: 110 });
    });
    expect(result.current.isDirty).toBe(false);
    unmount();

    // Reloading the upgraded compact payload preserves clean state
    const { result: reloaded } = renderHook(() => useLoopStore());
    expect(reloaded.current.isDirty).toBe(false);
    expect(reloaded.current.savedSignature).toMatch(/^v1:[0-9a-f]{16}$/);
  });

  it("keeps persisted localStorage payload bounded to one active arrangement with a compact hashed savedSignature", () => {
    const { result } = renderHook(() => useLoopStore({ persistDebounceMs: 0 }));
    const tracks: TrackData[] = Array.from({ length: 8 }, (_, trackIdx) => ({
      ...makeTrack(`track-${trackIdx}`, `Track ${trackIdx + 1}`),
      bars: 8,
      notes: Array.from({ length: 200 }, (_, noteIdx) => ({
        midi: 48 + ((trackIdx * 3 + noteIdx) % 36),
        pitch: "C4",
        start_beat: (noteIdx * 0.16) % 32,
        duration_beats: 0.25,
        velocity: 70 + (noteIdx % 40),
      })),
    }));

    act(() => {
      result.current.updateSettings({ bars: 8, chords: ["Am9", "Fmaj9", "Dm9", "E7alt", "Am9", "G13", "Fmaj9", "E7"] });
      for (const track of tracks) {
        result.current.addTrack(track);
      }
      result.current.markArrangementSaved("dense-arr", "Dense 8-Track Loop");
    });

    // Populate global undo/redo and per-track undo stacks heavily
    for (let step = 0; step < 15; step += 1) {
      act(() => {
        result.current.updateTrackNotesWithUndo(
          `track-${step % 8}`,
          tracks[step % 8]!.notes.map((n, idx) =>
            idx === 0 ? { ...n, velocity: 60 + step } : n,
          ),
        );
      });
    }
    act(() => {
      result.current.undo();
      result.current.undo();
    });
    expect(result.current.canUndo).toBe(true);
    expect(result.current.canRedo).toBe(true);
    expect(Object.keys(result.current.undoByTrackId).length).toBeGreaterThan(0);

    const rawPersisted = window.localStorage.getItem(STORAGE_KEY) ?? "";
    const parsed = JSON.parse(rawPersisted) as Record<string, unknown>;

    expect(parsed.undoHistory).toBeUndefined();
    expect(parsed.redoHistory).toBeUndefined();
    expect(parsed.undoByTrackId).toBeUndefined();
    expect(parsed.undoStacks).toBeUndefined();
    expect(typeof parsed.savedSignature).toBe("string");
    expect((parsed.savedSignature as string).length).toBeLessThan(64);
    expect(parsed.savedSignature).toBe(
      computeArrangementSignature({
        settings: result.current.settings,
        tracks,
        drumsEnabled: result.current.drumsEnabled,
        drumVariation: result.current.drumVariation,
        drumVolume: result.current.drumVolume,
      }),
    );

    const singleSnapshotRaw = JSON.stringify({
      settings: result.current.settings,
      tracks: result.current.tracks,
      drumsEnabled: result.current.drumsEnabled,
      drumVariation: result.current.drumVariation,
      drumVolume: result.current.drumVolume,
    });
    const payloadRatio = rawPersisted.length / singleSnapshotRaw.length;
    expect(payloadRatio).toBeLessThanOrEqual(1.1);
  });

  it("reorders tracks with bounds guards, global undo/redo, and dirty-state tracking", () => {
    const { result } = renderHook(() => useLoopStore({ persistDebounceMs: 0 }));
    const t1 = makeTrack("t1", "Rhodes");
    const t2 = makeTrack("t2", "Bass");
    const t3 = makeTrack("t3", "Lead");

    act(() => {
      result.current.addTrack(t1);
      result.current.addTrack(t2);
      result.current.addTrack(t3);
      result.current.markArrangementSaved("arr-order", "Order Test");
    });

    expect(result.current.isDirty).toBe(false);
    const initialSignature = computeArrangementSignature({
      settings: result.current.settings,
      tracks: result.current.tracks,
      drumsEnabled: result.current.drumsEnabled,
      drumVariation: result.current.drumVariation,
      drumVolume: result.current.drumVolume,
    });

    // Out-of-range, non-integer, and same-index calls are no-ops
    act(() => {
      result.current.reorderTracks(1, 1);
      result.current.reorderTracks(-1, 2);
      result.current.reorderTracks(0, 3);
      result.current.reorderTracks(0.5, 2);
      result.current.reorderTracks(0, Number.NaN);
    });
    expect(result.current.tracks.map((t) => t.id)).toEqual(["t1", "t2", "t3"]);
    expect(result.current.isDirty).toBe(false);

    // Move first track to the end
    act(() => {
      result.current.reorderTracks(0, 2);
    });
    expect(result.current.tracks.map((t) => t.id)).toEqual(["t2", "t3", "t1"]);
    expect(result.current.isDirty).toBe(true);
    const reorderedSignature = computeArrangementSignature({
      settings: result.current.settings,
      tracks: result.current.tracks,
      drumsEnabled: result.current.drumsEnabled,
      drumVariation: result.current.drumVariation,
      drumVolume: result.current.drumVolume,
    });
    expect(reorderedSignature).not.toBe(initialSignature);

    // Move last track back up to index 1
    act(() => {
      result.current.reorderTracks(2, 1);
    });
    expect(result.current.tracks.map((t) => t.id)).toEqual(["t2", "t1", "t3"]);

    // Global undo steps back through both reorders
    act(() => {
      result.current.undo();
    });
    expect(result.current.tracks.map((t) => t.id)).toEqual(["t2", "t3", "t1"]);

    act(() => {
      result.current.undo();
    });
    expect(result.current.tracks.map((t) => t.id)).toEqual(["t1", "t2", "t3"]);
    expect(result.current.isDirty).toBe(false);

    // Global redo reapplies the reorder
    act(() => {
      result.current.redo();
    });
    expect(result.current.tracks.map((t) => t.id)).toEqual(["t2", "t3", "t1"]);
    expect(result.current.isDirty).toBe(true);
  });

  it("updates per-track pan/reverb/EQ and masterVolume with clamping, undo coalescing, and legacy defaults", () => {
    const { result } = renderHook(() => useLoopStore());
    const track = makeTrack("mix-1", "Synth");

    act(() => {
      result.current.addTrack(track);
    });

    // Defaults
    expect(result.current.masterVolume).toBe(1.0);
    expect(result.current.tracks[0]?.pan ?? 0).toBe(0);
    expect(result.current.tracks[0]?.reverb_send ?? 0).toBe(0);
    expect(result.current.tracks[0]?.eq_low_db ?? 0).toBe(0);
    expect(result.current.tracks[0]?.eq_high_db ?? 0).toBe(0);

    // Clamping on pan, reverb_send, eq_low_db, eq_high_db, masterVolume
    act(() => {
      result.current.setPan("mix-1", 1.8);
      result.current.setReverbSend("mix-1", -0.5);
      result.current.setEqLowDb("mix-1", -20);
      result.current.setEqHighDb("mix-1", 18);
      result.current.setMasterVolume(1.5);
    });
    expect(result.current.tracks[0]?.pan).toBe(1);
    expect(result.current.tracks[0]?.reverb_send).toBe(0);
    expect(result.current.tracks[0]?.eq_low_db).toBe(-12);
    expect(result.current.tracks[0]?.eq_high_db).toBe(12);
    expect(result.current.masterVolume).toBe(1);

    // Valid values & undo/redo
    act(() => {
      result.current.setPan("mix-1", -0.45);
      result.current.setReverbSend("mix-1", 0.35);
      result.current.setEqLowDb("mix-1", 3.5);
      result.current.setEqHighDb("mix-1", -4.5);
      result.current.setMasterVolume(0.75);
    });
    expect(result.current.tracks[0]?.pan).toBeCloseTo(-0.45, 5);
    expect(result.current.tracks[0]?.reverb_send).toBeCloseTo(0.35, 5);
    expect(result.current.tracks[0]?.eq_low_db).toBeCloseTo(3.5, 5);
    expect(result.current.tracks[0]?.eq_high_db).toBeCloseTo(-4.5, 5);
    expect(result.current.masterVolume).toBeCloseTo(0.75, 5);

    act(() => {
      result.current.undo();
    });
    expect(result.current.masterVolume).toBe(1);

    // Loading a legacy saved arrangement without mixing fields falls back to neutral defaults
    act(() => {
      result.current.loadArrangement({
        id: "legacy-1",
        name: "Legacy Loop",
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
        settings: {
          bpm: 120,
          key_root: "C",
          key_mode: "major",
          bars: 4,
          chords: ["C", "G", "Am", "F"],
          genre: "auto",
          swing: 0,
          swing_grid: "16th",
          humanize: 0,
        },
        drums_enabled: false,
        drum_variation: "A",
        drum_volume: 0.75,
        tracks: [
          {
            id: "legacy-t1",
            name: "Legacy Piano",
            instrument_id: "acoustic_grand_piano",
            prompt: "chords",
            musical_summary: "C major",
            bars: 4,
            notes: [],
            volume: 0.8,
            muted: false,
            solo: false,
          },
        ],
      });
    });

    expect(result.current.masterVolume).toBe(1.0);
    expect(result.current.tracks[0]?.pan).toBe(0);
    expect(result.current.tracks[0]?.reverb_send).toBe(0);
    expect(result.current.tracks[0]?.eq_low_db).toBe(0);
    expect(result.current.tracks[0]?.eq_high_db).toBe(0);
  });

  it("makes replace MIDI import undoable/redoable while preserving prior undoHistory and pruning orphaned track undo", () => {
    const { result } = renderHook(() => useLoopStore({ persistDebounceMs: 0 }));
    const existing = makeTrack("orig-1", "Original Rhodes");
    const refined = { ...existing, name: "Refined Rhodes" };

    act(() => {
      result.current.updateSettings({
        bpm: 112,
        key_root: "C",
        key_mode: "major",
        chords: ["Cmaj7", "Am7", "Dm7", "G7"],
      });
      result.current.setDrumsEnabled(true);
      result.current.setDrumVariation("B");
      result.current.setDrumVolume(0.65);
      result.current.addTrack(existing);
    });
    act(() => {
      result.current.updateTrackWithUndo(refined);
    });

    expect(result.current.undoByTrackId["orig-1"]?.name).toBe("Original Rhodes");
    expect(result.current.canUndo).toBe(true);

    const imported = [
      makeTrack("imp-1", "Imported Bass"),
      makeTrack("imp-2", "Imported Keys"),
    ];

    act(() => {
      result.current.importMidiTracks({
        tracks: imported,
        mode: "replace",
        applyBpm: true,
        bpm: 128,
        applyKey: true,
        keyRoot: "F",
        keyMode: "minor",
        applyChords: true,
        chords: ["Fm7", "Bbm7", "Eb7", "Abmaj7"],
        bars: 8,
      });
    });

    expect(result.current.tracks.map((t) => t.name)).toEqual(["Imported Bass", "Imported Keys"]);
    expect(result.current.settings.bpm).toBe(128);
    expect(result.current.settings.key_root).toBe("F");
    expect(result.current.settings.key_mode).toBe("minor");
    expect(result.current.settings.bars).toBe(8);
    expect(result.current.settings.chords).toEqual(["Fm7", "Bbm7", "Eb7", "Abmaj7"]);
    // Orphaned per-track undo pruned, but studio undo history preserved
    expect(result.current.undoByTrackId["orig-1"]).toBeUndefined();
    expect(result.current.canUndo).toBe(true);
    expect(result.current.canRedo).toBe(false);

    // Undo restores exact pre-import arrangement
    act(() => {
      result.current.undo();
    });

    expect(result.current.tracks.map((t) => t.name)).toEqual(["Refined Rhodes"]);
    expect(result.current.settings.bpm).toBe(112);
    expect(result.current.settings.key_root).toBe("C");
    expect(result.current.settings.key_mode).toBe("major");
    expect(result.current.settings.bars).toBe(4);
    expect(result.current.settings.chords).toEqual(["Cmaj7", "Am7", "Dm7", "G7"]);
    expect(result.current.drumsEnabled).toBe(true);
    expect(result.current.drumVariation).toBe("B");
    expect(result.current.drumVolume).toBe(0.65);
    expect(result.current.canRedo).toBe(true);

    // Prior undoHistory before the import is still intact
    expect(result.current.canUndo).toBe(true);
    act(() => {
      result.current.undo();
    });
    expect(result.current.tracks.map((t) => t.name)).toEqual(["Original Rhodes"]);

    // Redo back to refined, then redo reapplies the replace MIDI import
    act(() => {
      result.current.redo();
      result.current.redo();
    });
    expect(result.current.tracks.map((t) => t.name)).toEqual(["Imported Bass", "Imported Keys"]);
    expect(result.current.settings.bpm).toBe(128);
    expect(result.current.settings.key_root).toBe("F");
  });

  it("makes append MIDI import undoable/redoable and retains existing per-track undo entries", () => {
    const { result } = renderHook(() => useLoopStore({ persistDebounceMs: 0 }));
    const existing = makeTrack("orig-1", "Original Rhodes");
    const refined = { ...existing, name: "Refined Rhodes" };

    act(() => {
      result.current.updateSettings({
        bpm: 100,
        key_root: "A",
        key_mode: "minor",
        chords: ["Am7", "Dm7", "G7", "Cmaj7"],
      });
      result.current.addTrack(existing);
    });
    act(() => {
      result.current.updateTrackWithUndo(refined);
    });

    act(() => {
      result.current.importMidiTracks({
        tracks: [makeTrack("imp-1", "Appended Synth")],
        mode: "append",
        applyBpm: true,
        bpm: 124,
        applyKey: false,
        keyRoot: "D",
        keyMode: "dorian",
        applyChords: false,
        chords: [],
        bars: 4,
      });
    });

    expect(result.current.tracks.map((t) => t.name)).toEqual(["Refined Rhodes", "Appended Synth"]);
    expect(result.current.settings.bpm).toBe(124);
    expect(result.current.settings.key_root).toBe("A");
    expect(result.current.undoByTrackId["orig-1"]?.name).toBe("Original Rhodes");
    expect(result.current.canUndo).toBe(true);

    act(() => {
      result.current.undo();
    });

    expect(result.current.tracks.map((t) => t.name)).toEqual(["Refined Rhodes"]);
    expect(result.current.settings.bpm).toBe(100);
    expect(result.current.canRedo).toBe(true);

    act(() => {
      result.current.redo();
    });

    expect(result.current.tracks.map((t) => t.name)).toEqual(["Refined Rhodes", "Appended Synth"]);
    expect(result.current.settings.bpm).toBe(124);
  });

  it("preserves strict equality semantics in areArrangementsEqual vs history-mode comparison", () => {
    const baseTrack: TrackData = {
      ...makeTrack("strict-1", "Rhodes"),
      role: "chords",
      is_starter: false,
      notes: [{ midi: 57, pitch: "A3", start_beat: 0, duration_beats: 2, velocity: 80 }],
    };
    const makeSnapshot = (trackPatch: Partial<TrackData> = {}): ArrangementSnapshot => ({
      settings: {
        key_root: "A",
        key_mode: "minor",
        bpm: 110,
        bars: 4,
        genre: "auto",
        swing: 0,
        swing_grid: "16th",
        humanize: 0,
        chords: ["Am9", "Dm9"],
      },
      tracks: [{ ...baseTrack, ...trackPatch }],
      drumsEnabled: false,
      drumVariation: "A",
      drumVolume: 0.75,
      masterVolume: 1.0,
    });

    const baseline = makeSnapshot();
    expect(areArrangementsEqual(baseline, makeSnapshot())).toBe(true);

    // Strict `role` comparison
    expect(areArrangementsEqual(baseline, makeSnapshot({ role: "melody" }))).toBe(false);
    expect(areArrangementsEqual(baseline, makeSnapshot({ role: undefined }))).toBe(false);

    // Strict `is_starter` comparison (undefined !== false)
    expect(areArrangementsEqual(baseline, makeSnapshot({ is_starter: undefined }))).toBe(false);
    expect(areArrangementsEqual(baseline, makeSnapshot({ is_starter: true }))).toBe(false);

    // Strict `locked_bars` comparison (undefined !== [])
    expect(areArrangementsEqual(baseline, makeSnapshot({ locked_bars: [] }))).toBe(false);
    expect(
      areArrangementsEqual(
        makeSnapshot({ locked_bars: [0, 2] }),
        makeSnapshot({ locked_bars: [0, 2] }),
      ),
    ).toBe(true);
    expect(
      areArrangementsEqual(
        makeSnapshot({ locked_bars: [0, 2] }),
        makeSnapshot({ locked_bars: [0, 3] }),
      ),
    ).toBe(false);

    // Exact note equality: pitch string difference and sub-1e-6 beat deltas are NOT equal
    expect(
      areArrangementsEqual(
        baseline,
        makeSnapshot({
          notes: [{ midi: 57, pitch: "G##3", start_beat: 0, duration_beats: 2, velocity: 80 }],
        }),
      ),
    ).toBe(false);
    expect(
      areArrangementsEqual(
        baseline,
        makeSnapshot({
          notes: [{ midi: 57, pitch: "A3", start_beat: 1e-7, duration_beats: 2, velocity: 80 }],
        }),
      ),
    ).toBe(false);
    expect(
      areArrangementsEqual(
        baseline,
        makeSnapshot({
          notes: [
            { midi: 57, pitch: "A3", start_beat: 0, duration_beats: 2 + 1e-7, velocity: 80 },
          ],
        }),
      ),
    ).toBe(false);

    // History-mode comparison still uses notesEqual (1e-6 tolerance, ignores pitch) and treats
    // locked_bars undefined vs [] as equivalent without pushing spurious undo entries.
    const { result } = renderHook(() => useLoopStore());
    act(() => {
      result.current.addTrack({ ...baseTrack, locked_bars: undefined });
    });
    const undoSnapBefore = result.current.nextUndoSnapshot;
    act(() => {
      result.current.updateTrackNotesWithUndo("strict-1", [
        { midi: 57, pitch: "G##3", start_beat: 1e-7, duration_beats: 2 + 1e-7, velocity: 80 },
      ]);
      result.current.clearAllTrackBarLocks();
    });
    expect(result.current.nextUndoSnapshot).toBe(undoSnapBefore);
  });

  it("maintains full undo and redo parity for snapshot restoration, track-undo pruning, coalescing, and history caps", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));

    const { result } = renderHook(() => useLoopStore());
    const t1 = makeTrack("t1", "Rhodes");
    const t2 = makeTrack("t2", "Bass");

    // Empty-stack undo and redo are safe no-ops
    act(() => {
      result.current.undo();
      result.current.redo();
    });
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(false);

    // Build state with track undo on t1, then add t2 with track undo, then change drums + masterVolume
    act(() => {
      result.current.addTrack(t1);
      result.current.updateTrackWithUndo({ ...t1, name: "Rhodes v2" });
      result.current.addTrack(t2);
      result.current.updateTrackWithUndo({ ...t2, name: "Bass v2" });
      result.current.setDrumsEnabled(true);
      result.current.setDrumVariation("B");
      result.current.setDrumVolume(0.5);
      result.current.setMasterVolume(0.8);
      result.current.updateSettings({ bpm: 124 });
    });

    expect(result.current.undoByTrackId.t1?.name).toBe("Rhodes");
    expect(result.current.undoByTrackId.t2?.name).toBe("Bass");
    expect(result.current.drumsEnabled).toBe(true);
    expect(result.current.drumVariation).toBe("B");
    expect(result.current.drumVolume).toBe(0.5);
    expect(result.current.masterVolume).toBe(0.8);
    expect(result.current.settings.bpm).toBe(124);

    // Undo resets lastCoalesce so a subsequent coalescable edit within the window creates a new entry
    act(() => {
      result.current.undo(); // reverts bpm 124 -> 110, resets lastCoalesce
    });
    expect(result.current.settings.bpm).toBe(110);
    expect(result.current.canRedo).toBe(true);

    act(() => {
      result.current.redo(); // reapplies bpm 110 -> 124, resets lastCoalesce
      vi.advanceTimersByTime(100);
      result.current.updateSettings({ bpm: 130 }); // within coalesce window, must NOT coalesce with pre-redo edit
    });
    expect(result.current.settings.bpm).toBe(130);

    act(() => {
      result.current.undo(); // reverts 130 -> 124 (proves redo reset lastCoalesce)
    });
    expect(result.current.settings.bpm).toBe(124);

    // Step back across settings, masterVolume, drumVolume, drumVariation, drumsEnabled, t2 edit, t2 add
    act(() => {
      result.current.undo(); // bpm -> 110
      result.current.undo(); // masterVolume -> 1.0
      result.current.undo(); // drumVolume -> 0.75
      result.current.undo(); // drumVariation -> A
      result.current.undo(); // drumsEnabled -> false
      result.current.undo(); // t2 v2 -> Bass
      result.current.undo(); // removes t2 -> prunes t2 track undo, keeps t1 track undo
    });
    expect(result.current.tracks.map((t) => t.id)).toEqual(["t1"]);
    expect(result.current.undoByTrackId.t1?.name).toBe("Rhodes");
    expect(result.current.undoByTrackId.t2).toBeUndefined();
    expect(result.current.drumsEnabled).toBe(false);
    expect(result.current.drumVariation).toBe("A");
    expect(result.current.drumVolume).toBe(0.75);
    expect(result.current.masterVolume).toBe(1);
    expect(result.current.settings.bpm).toBe(110);

    // Redo restores all snapshot fields symmetrically
    act(() => {
      for (let i = 0; i < 7; i += 1) {
        result.current.redo();
      }
    });
    expect(result.current.tracks.map((t) => t.id)).toEqual(["t1", "t2"]);
    expect(result.current.tracks[1]?.name).toBe("Bass v2");
    expect(result.current.drumsEnabled).toBe(true);
    expect(result.current.drumVariation).toBe("B");
    expect(result.current.drumVolume).toBe(0.5);
    expect(result.current.masterVolume).toBe(0.8);
    expect(result.current.settings.bpm).toBe(124);

    // Redo one more step brings back 130, exhausting redo stack
    act(() => {
      result.current.redo();
    });
    expect(result.current.settings.bpm).toBe(130);
    expect(result.current.canRedo).toBe(false);

    // Verify MAX_UNDO_HISTORY cap across both undo and redo stacks
    const { result: capResult } = renderHook(() => useLoopStore());
    act(() => {
      for (let i = 1; i <= MAX_UNDO_HISTORY + 10; i += 1) {
        vi.advanceTimersByTime(1000);
        capResult.current.updateSettings({ bpm: 60 + i });
      }
    });
    let undoCount = 0;
    while (capResult.current.canUndo) {
      act(() => {
        capResult.current.undo();
      });
      undoCount += 1;
    }
    expect(undoCount).toBe(MAX_UNDO_HISTORY);

    let redoCount = 0;
    while (capResult.current.canRedo) {
      act(() => {
        capResult.current.redo();
      });
      redoCount += 1;
    }
    expect(redoCount).toBe(MAX_UNDO_HISTORY);
    expect(capResult.current.settings.bpm).toBe(60 + MAX_UNDO_HISTORY + 10);
  });
});
