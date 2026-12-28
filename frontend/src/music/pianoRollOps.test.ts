import { describe, expect, it } from "vitest";
import { makeNote } from "../test/fixtures";
import {
  DEFAULT_MAX_MIDI,
  DEFAULT_MIN_MIDI,
  DEFAULT_NOTE_VELOCITY,
  addNoteAt,
  applyVelocityRampSegment,
  computePitchRange,
  copySelectedNotes,
  deleteSelectedNotes,
  duplicateSelectedNotes,
  findNotesByMidi,
  findNotesInMarquee,
  humanizeNotes,
  joinSelectedNotes,
  moveSelectedNotes,
  notesEqual,
  nudgeSelectedNotes,
  pasteClipboardNotes,
  resizeSelectedNotes,
  resizeSelectedNotesStart,
  setNoteVelocities,
  setSelectedNotesVelocity,
  splitNotesAtBeat,
  togglePitchRowSelection,
  transposeSelectedNotes,
} from "./pianoRollOps";
import { deduplicateAndSortNotes } from "./quantize";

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

  it("moves selected notes with group clamping preserving relative offsets", () => {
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

  it("resizes single and multi-selected notes from the left edge while keeping release beats fixed", () => {
    const notes = [
      makeNote(60, 0.25, 0.5), // end = 0.75
      makeNote(64, 1.0, 1.0), // end = 2.0 (anchor)
      makeNote(67, 3.0, 0.5), // unselected
    ];

    // No-op when selection is empty or anchor is invalid
    expect(
      resizeSelectedNotesStart(notes, new Set(), 1, 0.5, {
        snap: true,
        stepBeats: 0.25,
        trackBeats: 16,
      }),
    ).toEqual(notes);
    expect(
      resizeSelectedNotesStart(notes, new Set([1]), 99, 0.5, {
        snap: true,
        stepBeats: 0.25,
        trackBeats: 16,
      }),
    ).toEqual(notes);

    // Snapped drag earlier: anchor moves 1.0 -> 0.5 (deltaStart = -0.5); note 0 clamps at beat 0
    const snappedEarlier = resizeSelectedNotesStart(notes, new Set([0, 1]), 1, 0.58, {
      snap: true,
      stepBeats: 0.25,
      trackBeats: 16,
    });
    expect(snappedEarlier[0]).toMatchObject({ start_beat: 0, duration_beats: 0.75 });
    expect(snappedEarlier[1]).toMatchObject({ start_beat: 0.5, duration_beats: 1.5 });
    expect(snappedEarlier[2]).toMatchObject({ start_beat: 3.0, duration_beats: 0.5 });

    // Snapped drag later: anchor moves 1.0 -> 1.75 (clamped to end - stepBeats = 1.75);
    // note 0 clamps to end - MIN_DURATION_BEATS (0.75 - 0.0625 = 0.6875)
    const snappedLater = resizeSelectedNotesStart(notes, new Set([0, 1]), 1, 1.95, {
      snap: true,
      stepBeats: 0.25,
      trackBeats: 16,
    });
    expect(snappedLater[0]).toMatchObject({ start_beat: 0.6875, duration_beats: 0.0625 });
    expect(snappedLater[1]).toMatchObject({ start_beat: 1.75, duration_beats: 0.25 });

    // Free mode drag earlier off-grid keeps release beat fixed
    const freeEarlier = resizeSelectedNotesStart(notes, new Set([1]), 1, 0.63, {
      snap: false,
      stepBeats: 0.25,
      trackBeats: 16,
    });
    expect(freeEarlier[1]).toMatchObject({ start_beat: 0.63, duration_beats: 1.37 });

    // Free mode drag later clamps to MIN_DURATION_BEATS (0.0625)
    const freeShrink = resizeSelectedNotesStart(notes, new Set([1]), 1, 1.99, {
      snap: false,
      stepBeats: 0.25,
      trackBeats: 16,
    });
    expect(freeShrink[1]).toMatchObject({ start_beat: 1.9375, duration_beats: 0.0625 });

    // Dragging anchor past beat 0 clamps start_beat to 0 with fixed end beat
    const clampedZero = resizeSelectedNotesStart(notes, new Set([1]), 1, -1.5, {
      snap: false,
      stepBeats: 0.25,
      trackBeats: 16,
    });
    expect(clampedZero[1]).toMatchObject({ start_beat: 0, duration_beats: 2.0 });
  });

  it("nudges and transposes selected notes cleanly", () => {
    const notes = [
      { midi: 60, pitch: "C4", start_beat: 0.25, duration_beats: 0.5, velocity: 90 },
      { midi: 67, pitch: "G4", start_beat: 1.0, duration_beats: 0.5, velocity: 90 },
    ];
    const nudged = nudgeSelectedNotes(notes, new Set([0]), -0.0625, 16);
    expect(nudged.changed).toBe(true);
    expect(nudged.notes[0]?.start_beat).toBe(0.1875);
    expect(nudged.movedNotes[0]?.start_beat).toBe(0.1875);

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
    expect(transposed.movedNotes.map((n) => n.pitch)).toEqual(["C5", "G5"]);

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
    const finalized = deduplicateAndSortNotes(a);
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

  it("updates individual note velocities and paints linear velocity curves scoped to selection or all notes", () => {
    const notes = [
      makeNote(60, 0, 0.5, 80),
      makeNote(62, 1, 0.5, 80),
      makeNote(64, 2, 0.5, 80),
      makeNote(67, 3, 0.5, 80),
    ];

    const single = setNoteVelocities(notes, new Map([[1, 135], [3, -5]]));
    expect(single.changed).toBe(true);
    expect(single.notes.map((n) => n.velocity)).toEqual([80, 127, 80, 1]);

    // Ramp across all notes when targetIndices is null/empty
    const crescendoAll = applyVelocityRampSegment(notes, null, 0, 40, 3, 100);
    expect(crescendoAll.changed).toBe(true);
    expect(crescendoAll.notes.map((n) => n.velocity)).toEqual([40, 60, 80, 100]);

    // Ramp restricted to selected notes leaves unselected notes untouched
    const crescendoSelected = applyVelocityRampSegment(notes, new Set([0, 2]), 0, 30, 2, 110);
    expect(crescendoSelected.changed).toBe(true);
    expect(crescendoSelected.notes.map((n) => n.velocity)).toEqual([30, 80, 110, 80]);

    // No-op velocity updates short-circuit without allocating a new array
    const noOpEmpty = setNoteVelocities(notes, new Map());
    expect(noOpEmpty.changed).toBe(false);
    expect(noOpEmpty.notes).toBe(notes);

    const noOpSameVel = setNoteVelocities(notes, new Map([[0, 80], [2, 80]]));
    expect(noOpSameVel.changed).toBe(false);
    expect(noOpSameVel.notes).toBe(notes);

    const noOpRamp = applyVelocityRampSegment(notes, null, 0, 80, 3, 80);
    expect(noOpRamp.changed).toBe(false);
    expect(noOpRamp.notes).toBe(notes);
  });

  it("serializes clipboard notes and pastes with snap, track-end duration clipping, and out-of-bounds dropping", () => {
    const source = [
      makeNote(60, 2, 1.0, 88),
      makeNote(64, 3, 1.5, 102),
    ];
    expect(copySelectedNotes(source, new Set())).toBeNull();

    const clip = copySelectedNotes(source, new Set([0, 1]));
    expect(clip).toEqual({
      notes: [
        { midi: 60, pitch: "C4", offset_beats: 0, duration_beats: 1.0, velocity: 88 },
        { midi: 64, pitch: "E4", offset_beats: 1.0, duration_beats: 1.5, velocity: 102 },
      ],
    });

    // Paste into another track at beat 8.12 with snap on (1/4 -> 8.0)
    const target = [makeNote(48, 0, 1, 90)];
    const pasted = pasteClipboardNotes(target, clip, 8.12, {
      snap: true,
      stepBeats: 0.25,
      trackBeats: 16,
    });
    expect(pasted.changed).toBe(true);
    expect(pasted.notes).toHaveLength(3);
    expect(pasted.notes[1]).toMatchObject({ midi: 60, start_beat: 8, duration_beats: 1, velocity: 88 });
    expect(pasted.notes[2]).toMatchObject({ midi: 64, start_beat: 9, duration_beats: 1.5, velocity: 102 });
    expect(Array.from(pasted.pastedIndices)).toEqual([1, 2]);

    // Paste near end of a 4-bar (16-beat) track: first note clips to remaining trackBeats, second drops at >= 16 - 0.0625
    const nearEnd = pasteClipboardNotes([], clip, 15.0, {
      snap: false,
      stepBeats: 0.25,
      trackBeats: 16,
    });
    expect(nearEnd.changed).toBe(true);
    expect(nearEnd.notes).toHaveLength(1);
    expect(nearEnd.notes[0]).toMatchObject({ midi: 60, start_beat: 15, duration_beats: 1 });

    // Dropping notes starting exactly at trackBeats - MIN_DURATION_BEATS (15.9375)
    const atBoundary = pasteClipboardNotes([], clip, 15.9375, {
      snap: false,
      stepBeats: 0.25,
      trackBeats: 16,
    });
    expect(atBoundary.changed).toBe(false);
    expect(atBoundary.notes).toHaveLength(0);
  });

  it("splits selected notes at intersecting playhead or midpoint and skips notes <= 2 * MIN_DURATION_BEATS", () => {
    const notes = [
      makeNote(60, 0, 2.0, 96),
      makeNote(64, 4, 1.0, 84),
      makeNote(67, 6, 0.125, 72), // equal to 2 * MIN_DURATION_BEATS -> not split
    ];

    // Playhead at 0.5 intersects note 0 (splits at 0.5), does not intersect note 1 (splits at midpoint 4.5), ignores note 2
    const split = splitNotesAtBeat(notes, new Set([0, 1, 2]), 0.5);
    expect(split.changed).toBe(true);
    expect(split.notes).toEqual([
      expect.objectContaining({ midi: 60, start_beat: 0, duration_beats: 0.5, velocity: 96 }),
      expect.objectContaining({ midi: 60, start_beat: 0.5, duration_beats: 1.5, velocity: 96 }),
      expect.objectContaining({ midi: 64, start_beat: 4, duration_beats: 0.5, velocity: 84 }),
      expect.objectContaining({ midi: 64, start_beat: 4.5, duration_beats: 0.5, velocity: 84 }),
      expect.objectContaining({ midi: 67, start_beat: 6, duration_beats: 0.125, velocity: 72 }),
    ]);
    expect(split.splitIndices.size).toBe(5);

    // Only short note selected -> no-op
    const noOp = splitNotesAtBeat(notes, new Set([2]), 6.0625);
    expect(noOp.changed).toBe(false);
  });

  it("joins contiguous and overlapping same-pitch selected notes while preserving gaps and distinct pitches", () => {
    const notes = [
      makeNote(60, 0, 0.5, 95),
      makeNote(60, 0.5, 0.75, 80), // contiguous with note 0
      makeNote(60, 1.0, 1.0, 70), // overlapping with note 1 -> ends at 2.0
      makeNote(60, 3.0, 0.5, 85), // separated by a gap -> stays separate
      makeNote(64, 0, 1.0, 90), // different pitch -> stays separate
    ];

    const joined = joinSelectedNotes(notes, new Set([0, 1, 2, 3, 4]));
    expect(joined.changed).toBe(true);
    expect(joined.notes).toEqual([
      expect.objectContaining({ midi: 60, start_beat: 0, duration_beats: 2.0, velocity: 95 }),
      expect.objectContaining({ midi: 64, start_beat: 0, duration_beats: 1.0, velocity: 90 }),
      expect.objectContaining({ midi: 60, start_beat: 3.0, duration_beats: 0.5, velocity: 85 }),
    ]);
    expect(joined.joinedIndices.size).toBe(3);

    // Non-contiguous same-pitch notes -> no-op
    const noOp = joinSelectedNotes([makeNote(60, 0, 0.5), makeNote(60, 2, 0.5)], new Set([0, 1]));
    expect(noOp.changed).toBe(false);
  });

  it("humanizes selected notes or all notes with bounded timing and velocity clamping", () => {
    const notes = [
      makeNote(60, 0, 1.0, 2),
      makeNote(64, 4.0, 1.0, 90),
      makeNote(67, 15.9, 0.5, 126),
    ];
    // Deterministic RNG cycling extremes: 0 -> -1, 1 -> +1
    let step = 0;
    const values = [0, 0, 1, 1, 1, 1];
    const rng = () => values[step++ % values.length]!;

    // Only index 1 selected -> indices 0 and 2 untouched
    const selectedOnly = humanizeNotes(notes, new Set([1]), {
      trackBeats: 16,
      timingRangeBeats: 0.03,
      velocityRange: 8,
      rng: () => 1,
    });
    expect(selectedOnly.changed).toBe(true);
    expect(selectedOnly.notes[0]).toEqual(notes[0]);
    expect(selectedOnly.notes[1]).toEqual(
      expect.objectContaining({ midi: 64, start_beat: 4.03, velocity: 98 }),
    );
    expect(selectedOnly.notes[2]).toEqual(notes[2]);

    // Empty selection -> humanizes all notes and clamps to track bounds and velocity 1..127
    step = 0;
    const allHumanized = humanizeNotes(notes, new Set(), {
      trackBeats: 16,
      timingRangeBeats: 0.03,
      velocityRange: 8,
      rng,
    });
    expect(allHumanized.changed).toBe(true);
    expect(allHumanized.notes[0]?.start_beat).toBe(0);
    expect(allHumanized.notes[0]?.velocity).toBe(1);
    expect(allHumanized.notes[1]?.start_beat).toBe(4.03);
    expect(allHumanized.notes[1]?.velocity).toBe(98);
    expect(allHumanized.notes[2]?.start_beat).toBeLessThanOrEqual(16 - 0.0625);
    expect(allHumanized.notes[2]?.velocity).toBe(127);
  });

  it("snaps added, dragged, and transposed pitches to the active scale when scaleLock is enabled", () => {
    const scaleLock = { keyRoot: "C", keyMode: "major" as const };

    // addNoteAt snaps C#4 (61) -> D4 (62)
    const added = addNoteAt([], 61, 1.0, {
      snap: true,
      stepBeats: 0.25,
      trackBeats: 16,
      scaleLock,
    });
    expect(added.notes[0]?.midi).toBe(62);
    expect(added.notes[0]?.pitch).toBe("D4");

    // moveSelectedNotes snaps vertical drag onto scale tone in drag direction
    const base = [makeNote(60, 0, 0.5), makeNote(64, 1, 0.5)];
    const movedUp = moveSelectedNotes(base, new Set([0]), 0, 0, 1, {
      snap: false,
      stepBeats: 0.25,
      trackBeats: 16,
      scaleLock,
    });
    expect(movedUp[0]?.midi).toBe(62); // C4 + 1 -> C#4 -> snaps up to D4

    const movedDown = moveSelectedNotes(base, new Set([1]), 1, 1, -1, {
      snap: false,
      stepBeats: 0.25,
      trackBeats: 16,
      scaleLock,
    });
    expect(movedDown[1]?.midi).toBe(62); // E4 - 1 -> D#4 -> snaps down to D4

    // transposeSelectedNotes steps diatonically by scale degrees
    const transposedUp = transposeSelectedNotes(base, new Set([0, 1]), 1, { scaleLock });
    expect(transposedUp.notes.map((n) => n.midi)).toEqual([62, 65]); // C4->D4, E4->F4

    const transposedDown = transposeSelectedNotes(base, new Set([0]), -1, { scaleLock });
    expect(transposedDown.notes[0]?.midi).toBe(59); // C4->B3

    // Octave shift keeps octave and snaps to scale
    const octaveUp = transposeSelectedNotes([makeNote(61, 0, 0.5)], new Set([0]), 12, { scaleLock });
    expect(octaveUp.notes[0]?.midi).toBe(74); // C#5 -> snaps up to D5
  });

  it("supports custom durationBeats in addNoteAt clamped by MIN_DURATION_BEATS and trackBeats", () => {
    // Custom duration longer than stepBeats
    const longAdd = addNoteAt([], 60, 2.1, {
      snap: true,
      stepBeats: 0.25,
      trackBeats: 16,
      durationBeats: 1.5,
    });
    expect(longAdd.insertedIndex).toBe(0);
    expect(longAdd.notes[0]).toMatchObject({
      midi: 60,
      start_beat: 2.0,
      duration_beats: 1.5,
    });

    // Too-short custom duration clamps up to MIN_DURATION_BEATS (0.0625)
    const shortAdd = addNoteAt([], 64, 1.0, {
      snap: false,
      stepBeats: 0.25,
      trackBeats: 16,
      durationBeats: 0.01,
    });
    expect(shortAdd.notes[0]?.duration_beats).toBe(0.0625);

    // Negative custom duration also clamps up to MIN_DURATION_BEATS
    const negativeAdd = addNoteAt([], 64, 1.0, {
      snap: false,
      stepBeats: 0.25,
      trackBeats: 16,
      durationBeats: -2,
    });
    expect(negativeAdd.notes[0]?.duration_beats).toBe(0.0625);

    // Duration exceeding remaining track length clamps to trackBeats - startBeat
    const clampedEnd = addNoteAt([], 67, 15.0, {
      snap: true,
      stepBeats: 0.25,
      trackBeats: 16,
      durationBeats: 4.0,
    });
    expect(clampedEnd.notes[0]).toMatchObject({
      start_beat: 15.0,
      duration_beats: 1.0,
    });

    // Non-finite duration falls back to stepBeats
    const nonFinite = addNoteAt([], 60, 4.0, {
      snap: true,
      stepBeats: 0.5,
      trackBeats: 16,
      durationBeats: Number.NaN,
    });
    expect(nonFinite.notes[0]?.duration_beats).toBe(0.5);
  });

  it("finds all note indices on a pitch row with findNotesByMidi", () => {
    const notes = [
      makeNote(60, 0, 0.5),
      makeNote(64, 0.5, 0.5),
      makeNote(60, 1, 0.5),
      makeNote(67, 2, 0.5),
      makeNote(60, 3, 0.5),
    ];

    expect(Array.from(findNotesByMidi(notes, 60))).toEqual([0, 2, 4]);
    expect(Array.from(findNotesByMidi(notes, 64))).toEqual([1]);
    expect(Array.from(findNotesByMidi(notes, 62))).toEqual([]);
    expect(Array.from(findNotesByMidi([], 60))).toEqual([]);
  });

  it("handles plain click, Shift-click add/toggle, partial selection, and empty rows in togglePitchRowSelection", () => {
    const notes = [
      makeNote(60, 0, 0.5), // 0: C4
      makeNote(64, 0.5, 0.5), // 1: E4
      makeNote(60, 1, 0.5), // 2: C4
      makeNote(64, 2, 0.5), // 3: E4
      makeNote(67, 3, 0.5), // 4: G4
    ];

    // Plain click selects all notes on C4 and replaces previous selection
    const plainC4 = togglePitchRowSelection(notes, new Set([4]), 60, false);
    expect(Array.from(plainC4).sort((a, b) => a - b)).toEqual([0, 2]);

    // Plain click on empty pitch row clears selection
    const plainEmpty = togglePitchRowSelection(notes, plainC4, 62, false);
    expect(plainEmpty.size).toBe(0);

    // Shift-click adds another pitch row to existing selection without mutating input
    const beforeShift = new Set([0, 2]);
    const addedE4 = togglePitchRowSelection(notes, beforeShift, 64, true);
    expect(Array.from(beforeShift)).toEqual([0, 2]);
    expect(Array.from(addedE4).sort((a, b) => a - b)).toEqual([0, 1, 2, 3]);

    // Shift-click on empty pitch row leaves existing selection unchanged
    const shiftEmpty = togglePitchRowSelection(notes, addedE4, 62, true);
    expect(Array.from(shiftEmpty).sort((a, b) => a - b)).toEqual([0, 1, 2, 3]);

    // Shift-click on a partially selected row selects all notes on that row first
    const partialC4AndG4 = new Set([0, 4]);
    const fullC4AndG4 = togglePitchRowSelection(notes, partialC4AndG4, 60, true);
    expect(Array.from(fullC4AndG4).sort((a, b) => a - b)).toEqual([0, 2, 4]);

    // Second Shift-click when all notes on C4 are selected toggles C4 off while keeping G4
    const toggledC4Off = togglePitchRowSelection(notes, fullC4AndG4, 60, true);
    expect(Array.from(toggledC4Off)).toEqual([4]);

    // Shift-click on the only selected row clears selection
    const cleared = togglePitchRowSelection(notes, toggledC4Off, 67, true);
    expect(cleared.size).toBe(0);
  });
});
