import { describe, expect, it } from "vitest";
import type { NoteEvent } from "../types/music";
import {
  DEFAULT_MAX_MIDI,
  DEFAULT_MIN_MIDI,
  DEFAULT_NOTE_VELOCITY,
  addNoteAt,
  computePitchRange,
  deleteSelectedNotes,
  duplicateSelectedNotes,
  finalizeEditedNotes,
  findNotesInMarquee,
  moveSelectedNotes,
  notesEqual,
  nudgeSelectedNotes,
  resizeSelectedNotes,
  setSelectedNotesVelocity,
  transposeSelectedNotes,
} from "./pianoRollOps";

function makeNote(
  midi: number,
  start_beat: number,
  duration_beats = 0.5,
  velocity = 90,
): NoteEvent {
  return { midi, pitch: `M${midi}`, start_beat, duration_beats, velocity };
}

describe("pianoRollOps", () => {
  it("computes pitch range with C1-C7 default and expands for extreme notes", () => {
    expect(computePitchRange([])).toEqual({
      minMidi: DEFAULT_MIN_MIDI,
      maxMidi: DEFAULT_MAX_MIDI,
      initialCenterMidi: 60,
    });

    const normal = [makeNote(48, 0), makeNote(60, 1), makeNote(72, 2)];
    expect(computePitchRange(normal)).toEqual({
      minMidi: DEFAULT_MIN_MIDI,
      maxMidi: DEFAULT_MAX_MIDI,
      initialCenterMidi: 60,
    });

    const extreme = [makeNote(15, 0), makeNote(105, 1)];
    expect(computePitchRange(extreme)).toEqual({
      minMidi: 12,
      maxMidi: 108,
      initialCenterMidi: 60,
    });
  });

  it("moves selected notes with group clamping preserving relative offsets (Review Focus #3)", () => {
    // [C4@0.0, G4@1.0] dragged left by -0.5 beats clamps deltaBeat to 0 so relative 1.0 beat offset stays intact
    const chord = [makeNote(60, 0.0, 0.5), makeNote(67, 1.0, 0.5)];
    const movedLeft = moveSelectedNotes(chord, new Set([0, 1]), 1, 0.5, 0, {
      snap: true,
      stepBeats: 0.25,
      trackBeats: 16,
    });
    expect(movedLeft[0]?.start_beat).toBe(0);
    expect(movedLeft[1]?.start_beat).toBe(1);

    // Dragging right past loop end clamps group so latest note stays <= 16 - 0.0625
    const movedRight = moveSelectedNotes(chord, new Set([0, 1]), 0, 15.5, 0, {
      snap: false,
      stepBeats: 0.25,
      trackBeats: 16,
    });
    expect(movedRight[1]?.start_beat).toBe(15.9375);
    expect(movedRight[0]?.start_beat).toBe(14.9375);
    expect(movedRight[1]?.duration_beats).toBe(0.0625);

    // Dragging pitch past MIDI 12 or 127 clamps group so chord interval of 7 semitones stays intact
    const movedLow = moveSelectedNotes(chord, new Set([0, 1]), 0, 0, -60, {
      snap: true,
      stepBeats: 0.25,
      trackBeats: 16,
    });
    expect(movedLow[0]?.midi).toBe(12);
    expect(movedLow[1]?.midi).toBe(19);
    expect(movedLow[0]?.pitch).toBe("C0");

    const movedHigh = moveSelectedNotes(chord, new Set([0, 1]), 1, 1, 80, {
      snap: true,
      stepBeats: 0.25,
      trackBeats: 16,
    });
    expect(movedHigh[0]?.midi).toBe(120);
    expect(movedHigh[1]?.midi).toBe(127);
  });

  it("moves snapped vs free off-grid notes", () => {
    const notes = [makeNote(60, 0.5, 0.5)];
    const snapped = moveSelectedNotes(notes, new Set([0]), 0, 1.14, 2, {
      snap: true,
      stepBeats: 0.25,
      trackBeats: 16,
    });
    expect(snapped[0]?.start_beat).toBe(1.25);
    expect(snapped[0]?.midi).toBe(62);
    expect(snapped[0]?.pitch).toBe("D4");

    const free = moveSelectedNotes(notes, new Set([0]), 0, 1.14, 0, {
      snap: false,
      stepBeats: 0.25,
      trackBeats: 16,
    });
    expect(free[0]?.start_beat).toBe(1.14);
  });

  it("resizes single and multi-selected notes with snap, free mode, and clamps", () => {
    const notes = [makeNote(60, 1.0, 0.5), makeNote(64, 15.0, 0.5)];
    const snapped = resizeSelectedNotes(notes, new Set([0, 1]), 0, 1.82, {
      snap: true,
      stepBeats: 0.25,
      trackBeats: 16,
    });
    expect(snapped[0]?.duration_beats).toBe(0.75);
    expect(snapped[1]?.duration_beats).toBe(0.75);

    const clampedEnd = resizeSelectedNotes(notes, new Set([0, 1]), 0, 3.0, {
      snap: true,
      stepBeats: 0.25,
      trackBeats: 16,
    });
    expect(clampedEnd[0]?.duration_beats).toBe(2.0);
    expect(clampedEnd[1]?.duration_beats).toBe(1.0);

    const freeShrink = resizeSelectedNotes(notes, new Set([0]), 0, 1.01, {
      snap: false,
      stepBeats: 0.25,
      trackBeats: 16,
    });
    expect(freeShrink[0]?.duration_beats).toBe(0.0625);
  });

  it("nudges and transposes selected notes cleanly", () => {
    const notes = [
      { midi: 60, pitch: "C4", start_beat: 0.25, duration_beats: 0.5, velocity: 90 },
      { midi: 67, pitch: "G4", start_beat: 1.0, duration_beats: 0.5, velocity: 90 },
    ];
    const nudged = nudgeSelectedNotes(notes, new Set([0]), -0.0625, 16);
    expect(nudged.changed).toBe(true);
    expect(nudged.notes[0]?.start_beat).toBe(0.1875);

    const noOpNudge = nudgeSelectedNotes(
      [{ midi: 60, pitch: "C4", start_beat: 0, duration_beats: 0.5, velocity: 90 }],
      new Set([0]),
      -0.25,
      16,
    );
    expect(noOpNudge.changed).toBe(false);

    const transposed = transposeSelectedNotes(notes, new Set([0, 1]), 12);
    expect(transposed.changed).toBe(true);
    expect(transposed.notes.map((n) => n.pitch)).toEqual(["C5", "G5"]);

    const clampedTranspose = transposeSelectedNotes(
      [{ midi: 127, pitch: "G9", start_beat: 0, duration_beats: 0.5, velocity: 90 }],
      new Set([0]),
      1,
    );
    expect(clampedTranspose.changed).toBe(false);
  });

  it("adds notes snapped or off-grid and returns the sorted insertedIndex", () => {
    const initial = [{ midi: 64, pitch: "E4", start_beat: 1.0, duration_beats: 0.5, velocity: 90 }];
    const snappedAdd = addNoteAt(initial, 60, 0.37, {
      snap: true,
      stepBeats: 0.25,
      trackBeats: 16,
    });
    expect(snappedAdd.insertedIndex).toBe(0);
    expect(snappedAdd.notes[0]).toEqual({
      midi: 60,
      pitch: "C4",
      start_beat: 0.25,
      duration_beats: 0.25,
      velocity: DEFAULT_NOTE_VELOCITY,
    });

    const freeAdd = addNoteAt(initial, 67, 2.13, {
      snap: false,
      stepBeats: 0.25,
      trackBeats: 16,
    });
    expect(freeAdd.insertedIndex).toBe(1);
    expect(freeAdd.notes[1]?.start_beat).toBe(2.13);
  });

  it("deletes selected notes and finds notes intersecting a marquee rectangle", () => {
    const notes = [makeNote(60, 0, 0.5), makeNote(64, 1, 0.5), makeNote(67, 2, 0.5)];
    const hit = findNotesInMarquee(notes, { minBeat: 0.4, maxBeat: 1.2, minMidi: 59, maxMidi: 65 });
    expect(Array.from(hit)).toEqual([0, 1]);

    const del = deleteSelectedNotes(notes, new Set([0, 2]));
    expect(del.changed).toBe(true);
    expect(del.notes).toHaveLength(1);
    expect(del.notes[0]?.midi).toBe(64);

    const noOpDel = deleteSelectedNotes(notes, new Set());
    expect(noOpDel.changed).toBe(false);
  });

  it("compares note lists and finalizes sorted deduplicated notes", () => {
    const a = [makeNote(64, 1, 0.5), makeNote(60, 0, 0.5)];
    const finalized = finalizeEditedNotes(a);
    expect(finalized.map((n) => n.midi)).toEqual([60, 64]);
    expect(notesEqual(a, a)).toBe(true);
    expect(notesEqual(a, finalized)).toBe(false);
  });

  it("updates velocity for selected notes with 1..127 clamping", () => {
    const notes = [makeNote(60, 0, 0.5, 90), makeNote(64, 1, 0.5, 80)];

    expect(setSelectedNotesVelocity(notes, new Set(), 110).changed).toBe(false);
    expect(setSelectedNotesVelocity(notes, new Set([0]), 90).changed).toBe(false);

    const boosted = setSelectedNotesVelocity(notes, new Set([0]), 200);
    expect(boosted.changed).toBe(true);
    expect(boosted.notes[0]?.velocity).toBe(127);
    expect(boosted.notes[1]?.velocity).toBe(80);

    const floored = setSelectedNotesVelocity(notes, new Set([1]), 0);
    expect(floored.changed).toBe(true);
    expect(floored.notes[1]?.velocity).toBe(1);
  });

  it("duplicates selected notes after selection span, falls back to step offset, and stops at loop end", () => {
    const notes = [
      { midi: 60, pitch: "C4", start_beat: 0, duration_beats: 0.5, velocity: 90 },
      { midi: 64, pitch: "E4", start_beat: 0.5, duration_beats: 0.5, velocity: 95 },
    ];

    expect(duplicateSelectedNotes(notes, new Set(), 16, 0.25).changed).toBe(false);

    const dup = duplicateSelectedNotes(notes, new Set([0, 1]), 16, 0.25);
    expect(dup.changed).toBe(true);
    expect(dup.notes).toHaveLength(4);
    expect(dup.notes[2]).toMatchObject({ midi: 60, start_beat: 1.0 });
    expect(dup.notes[3]).toMatchObject({ midi: 64, start_beat: 1.5 });
    expect(Array.from(dup.duplicatedIndices)).toEqual([2, 3]);

    // Near loop end: primaryOffset (2.0) goes past 16, falls back to stepBeats (0.25)
    const nearEnd = [
      { midi: 60, pitch: "C4", start_beat: 14.0, duration_beats: 2.0, velocity: 90 },
    ];
    const dupFallback = duplicateSelectedNotes(nearEnd, new Set([0]), 16, 0.25);
    expect(dupFallback.changed).toBe(true);
    expect(dupFallback.notes[1]?.start_beat).toBe(14.25);
    expect(dupFallback.notes[1]?.duration_beats).toBe(1.75);

    // At the very end: neither primaryOffset nor stepBeats fits
    const atEnd = [
      { midi: 60, pitch: "C4", start_beat: 15.875, duration_beats: 0.125, velocity: 90 },
    ];
    expect(duplicateSelectedNotes(atEnd, new Set([0]), 16, 0.25).changed).toBe(false);
  });
});
