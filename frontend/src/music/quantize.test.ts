import { describe, expect, it } from "vitest";
import type { NoteEvent } from "../types/music";
import {
  QUANTIZE_GRIDS,
  deduplicateAndSortNotes,
  floorBeatToGrid,
  getGridStepBeats,
  quantizeNotes,
  roundBeat,
  snapBeatToGrid,
} from "./quantize";

function makeNote(
  midi: number,
  start_beat: number,
  duration_beats = 0.5,
  velocity = 90,
): NoteEvent {
  return { midi, pitch: "C4", start_beat, duration_beats, velocity };
}

describe("quantize", () => {
  it("exposes standard and triplet grid steps", () => {
    expect(QUANTIZE_GRIDS.map((g) => g.id)).toEqual(["1/4", "1/8", "1/16", "1/8T", "1/16T"]);
    expect(getGridStepBeats("1/4")).toBe(1);
    expect(getGridStepBeats("1/8")).toBe(0.5);
    expect(getGridStepBeats("1/16")).toBe(0.25);
    expect(getGridStepBeats("1/8T")).toBeCloseTo(1 / 3, 6);
    expect(getGridStepBeats("1/16T")).toBeCloseTo(1 / 6, 6);
  });

  it("quantizes straight 1/4, 1/8, and 1/16 beats", () => {
    const notes = [makeNote(60, 0.11, 0.5), makeNote(64, 0.63, 0.5), makeNote(67, 1.38, 0.5)];
    const q16 = quantizeNotes(notes, "1/16", 16);
    expect(q16.changed).toBe(true);
    expect(q16.notes.map((n) => n.start_beat)).toEqual([0, 0.75, 1.5]);

    const q8 = quantizeNotes(notes, "1/8", 16);
    expect(q8.notes.map((n) => n.start_beat)).toEqual([0, 0.5, 1.5]);

    const q4 = quantizeNotes(notes, "1/4", 16);
    expect(q4.notes.map((n) => n.start_beat)).toEqual([0, 1, 1]);
  });

  it("snaps loop-end beats to the last valid grid line strictly below trackBeats", () => {
    // Review Focus #1: beat 15.95 in a 16-beat loop on 1/16 must snap to 15.75, never 16.0
    const notes = [makeNote(60, 15.95, 0.5)];
    const result = quantizeNotes(notes, "1/16", 16);
    expect(result.changed).toBe(true);
    expect(result.notes[0]?.start_beat).toBe(15.75);
    expect(result.notes[0]?.duration_beats).toBe(0.25);
    expect(snapBeatToGrid(15.99, 0.25, 16)).toBe(15.75);
    expect(snapBeatToGrid(-0.2, 0.25, 16)).toBe(0);
  });

  it("quantizes triplet grids and deduplicates colliding notes keeping longer then louder", () => {
    // Review Focus #2: 0.31 and 0.35 on 1/8T (1/3) both land on 0.3333 and deduplicate
    const notes = [
      makeNote(60, 0.31, 0.25, 80),
      makeNote(60, 0.35, 0.5, 70),
      makeNote(64, 0.31, 0.25, 75),
      makeNote(64, 0.34, 0.25, 105),
    ];
    const result = quantizeNotes(notes, "1/8T", 16);
    expect(result.changed).toBe(true);
    expect(result.notes).toHaveLength(2);
    expect(result.notes[0]).toMatchObject({
      midi: 60,
      start_beat: roundBeat(1 / 3),
      duration_beats: 0.5,
      velocity: 70,
    });
    expect(result.notes[1]).toMatchObject({
      midi: 64,
      start_beat: roundBeat(1 / 3),
      duration_beats: 0.25,
      velocity: 105,
    });
  });

  it("quantizes only selectedIndices when selection is non-empty", () => {
    const notes = [makeNote(60, 0.11, 0.5), makeNote(64, 0.63, 0.5)];
    const result = quantizeNotes(notes, "1/16", 16, new Set([0]));
    expect(result.changed).toBe(true);
    expect(result.notes[0]?.start_beat).toBe(0);
    expect(result.notes[1]?.start_beat).toBe(0.63);
  });

  it("returns changed=false when notes are already quantized and non-overlapping", () => {
    const notes = [makeNote(60, 0, 0.5), makeNote(64, 0.5, 0.5)];
    const result = quantizeNotes(notes, "1/16", 16);
    expect(result.changed).toBe(false);
    expect(result.notes).toEqual(notes);
  });

  it("floors beats to grid cells and clamps bounds", () => {
    expect(floorBeatToGrid(-0.1, 0.25, 16)).toBe(0);
    expect(floorBeatToGrid(0.24, 0.25, 16)).toBe(0);
    expect(floorBeatToGrid(0.26, 0.25, 16)).toBe(0.25);
    expect(floorBeatToGrid(15.99, 0.25, 16)).toBe(15.75);
  });

  it("sorts and deduplicates notes deterministically", () => {
    const deduped = deduplicateAndSortNotes([
      makeNote(67, 1, 0.5, 80),
      makeNote(60, 0, 0.25, 70),
      makeNote(60, 0.00001, 0.5, 65),
    ]);
    expect(deduped).toHaveLength(2);
    expect(deduped[0]?.duration_beats).toBe(0.5);
    expect(deduped[1]?.midi).toBe(67);
  });
});
