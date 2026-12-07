import type { NoteEvent } from "../types/music";
import { MAX_TRANSPOSE_MIDI, MIN_TRANSPOSE_MIDI, midiToPitch } from "./pitch";
import {
  MIN_DURATION_BEATS,
  deduplicateAndSortNotes,
  floorBeatToGrid,
  roundBeat,
  snapBeatToGrid,
} from "./quantize";

export const DEFAULT_NOTE_VELOCITY = 92;
export const DEFAULT_MIN_MIDI = 24; // C1
export const DEFAULT_MAX_MIDI = 96; // C7
export const TRACK_ACCENT_PALETTE = [
  "#4fc76a",
  "#ff9e2c",
  "#58b7d8",
  "#e06fb4",
  "#ffd166",
  "#9d8cff",
] as const;

export interface PitchRange {
  minMidi: number;
  maxMidi: number;
  initialCenterMidi: number;
}

function clampNoteDuration(startBeat: number, durationBeats: number, trackBeats: number): number {
  const maxDuration = Math.max(MIN_DURATION_BEATS, roundBeat(trackBeats - startBeat));
  return roundBeat(Math.max(MIN_DURATION_BEATS, Math.min(durationBeats, maxDuration)));
}

function computeGroupDeltaBounds(
  notes: readonly NoteEvent[],
  selectedIndices: ReadonlySet<number>,
  trackBeats: number,
): { minDeltaBeat: number; maxDeltaBeat: number; minDeltaMidi: number; maxDeltaMidi: number } {
  let minDeltaBeat = -Infinity;
  let maxDeltaBeat = Infinity;
  let minDeltaMidi = -Infinity;
  let maxDeltaMidi = Infinity;

  const maxStartBeat = Math.max(0, roundBeat(trackBeats - MIN_DURATION_BEATS));
  for (const idx of selectedIndices) {
    const note = notes[idx];
    if (!note) {
      continue;
    }
    minDeltaBeat = Math.max(minDeltaBeat, -note.start_beat);
    maxDeltaBeat = Math.min(maxDeltaBeat, maxStartBeat - note.start_beat);
    minDeltaMidi = Math.max(minDeltaMidi, MIN_TRANSPOSE_MIDI - note.midi);
    maxDeltaMidi = Math.min(maxDeltaMidi, MAX_TRANSPOSE_MIDI - note.midi);
  }

  return { minDeltaBeat, maxDeltaBeat, minDeltaMidi, maxDeltaMidi };
}

/** Compute visible MIDI bounds and initial center pitch for a track's piano roll. */
export function computePitchRange(notes: readonly NoteEvent[]): PitchRange {
  if (notes.length === 0) {
    return {
      minMidi: DEFAULT_MIN_MIDI,
      maxMidi: DEFAULT_MAX_MIDI,
      initialCenterMidi: 60,
    };
  }
  const sortedMidis = notes.map((note) => note.midi).sort((a, b) => a - b);
  const lowest = sortedMidis[0]!;
  const highest = sortedMidis[sortedMidis.length - 1]!;
  const midIdx = Math.floor(sortedMidis.length / 2);
  const median =
    sortedMidis.length % 2 === 1
      ? sortedMidis[midIdx]!
      : Math.round((sortedMidis[midIdx - 1]! + sortedMidis[midIdx]!) / 2);

  const minMidi = Math.max(
    MIN_TRANSPOSE_MIDI,
    Math.min(DEFAULT_MIN_MIDI, lowest - 3),
  );
  const maxMidi = Math.min(
    MAX_TRANSPOSE_MIDI,
    Math.max(DEFAULT_MAX_MIDI, highest + 3),
  );

  return {
    minMidi,
    maxMidi,
    initialCenterMidi: Math.max(minMidi, Math.min(maxMidi, median)),
  };
}

/** Return true if two note arrays contain identical notes in order. */
export function notesEqual(a: readonly NoteEvent[], b: readonly NoteEvent[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]!;
    const right = b[i]!;
    if (
      left.midi !== right.midi ||
      Math.abs(left.start_beat - right.start_beat) > 1e-6 ||
      Math.abs(left.duration_beats - right.duration_beats) > 1e-6 ||
      left.velocity !== right.velocity
    ) {
      return false;
    }
  }
  return true;
}

/** Move selected notes together in time & pitch while preserving array order during drag preview. */
export function moveSelectedNotes(
  notes: readonly NoteEvent[],
  selectedIndices: ReadonlySet<number>,
  anchorIndex: number,
  rawTargetBeat: number,
  rawDeltaMidi: number,
  options: { snap: boolean; stepBeats: number; trackBeats: number },
): NoteEvent[] {
  const anchor = notes[anchorIndex];
  if (!anchor || selectedIndices.size === 0) {
    return notes.map((note) => ({ ...note }));
  }

  const targetBeat = options.snap
    ? snapBeatToGrid(rawTargetBeat, options.stepBeats, options.trackBeats)
    : rawTargetBeat;
  const rawDeltaBeat = targetBeat - anchor.start_beat;

  const { minDeltaBeat, maxDeltaBeat, minDeltaMidi, maxDeltaMidi } = computeGroupDeltaBounds(
    notes,
    selectedIndices,
    options.trackBeats,
  );
  const deltaBeat = Math.max(minDeltaBeat, Math.min(maxDeltaBeat, rawDeltaBeat));
  const deltaMidi = Math.max(minDeltaMidi, Math.min(maxDeltaMidi, Math.round(rawDeltaMidi)));

  return notes.map((note, idx) => {
    if (!selectedIndices.has(idx)) {
      return { ...note };
    }
    const nextStart = Math.max(
      0,
      Math.min(
        roundBeat(options.trackBeats - MIN_DURATION_BEATS),
        roundBeat(note.start_beat + deltaBeat),
      ),
    );
    const nextMidi = Math.max(
      MIN_TRANSPOSE_MIDI,
      Math.min(MAX_TRANSPOSE_MIDI, note.midi + deltaMidi),
    );
    return {
      ...note,
      midi: nextMidi,
      pitch: midiToPitch(nextMidi),
      start_beat: nextStart,
      duration_beats: clampNoteDuration(nextStart, note.duration_beats, options.trackBeats),
    };
  });
}

/** Resize selected notes together from an anchor's target end beat while preserving array order. */
export function resizeSelectedNotes(
  notes: readonly NoteEvent[],
  selectedIndices: ReadonlySet<number>,
  anchorIndex: number,
  rawTargetEndBeat: number,
  options: { snap: boolean; stepBeats: number; trackBeats: number },
): NoteEvent[] {
  const anchor = notes[anchorIndex];
  if (!anchor || selectedIndices.size === 0) {
    return notes.map((note) => ({ ...note }));
  }

  let targetEndBeat: number;
  if (options.snap) {
    const snappedEnd = roundBeat(
      Math.round(rawTargetEndBeat / options.stepBeats) * options.stepBeats,
    );
    const minEnd = roundBeat(
      anchor.start_beat + Math.min(options.stepBeats, options.trackBeats - anchor.start_beat),
    );
    targetEndBeat = Math.max(minEnd, Math.min(options.trackBeats, snappedEnd));
  } else {
    targetEndBeat = Math.max(
      roundBeat(anchor.start_beat + MIN_DURATION_BEATS),
      Math.min(options.trackBeats, roundBeat(rawTargetEndBeat)),
    );
  }

  const nextAnchorDur = Math.max(MIN_DURATION_BEATS, roundBeat(targetEndBeat - anchor.start_beat));
  const deltaDur = nextAnchorDur - anchor.duration_beats;

  return notes.map((note, idx) => {
    if (!selectedIndices.has(idx)) {
      return { ...note };
    }
    const targetDur = roundBeat(note.duration_beats + deltaDur);
    return {
      ...note,
      duration_beats: clampNoteDuration(note.start_beat, targetDur, options.trackBeats),
    };
  });
}

/** Nudge selected notes horizontally with group clamping and return sorted notes. */
export function nudgeSelectedNotes(
  notes: readonly NoteEvent[],
  selectedIndices: ReadonlySet<number>,
  deltaBeat: number,
  trackBeats: number,
): { notes: NoteEvent[]; changed: boolean } {
  if (selectedIndices.size === 0 || deltaBeat === 0) {
    return { notes: notes.map((n) => ({ ...n })), changed: false };
  }
  const anchorIdx = selectedIndices.values().next().value;
  if (anchorIdx === undefined || !notes[anchorIdx]) {
    return { notes: notes.map((n) => ({ ...n })), changed: false };
  }
  const moved = moveSelectedNotes(
    notes,
    selectedIndices,
    anchorIdx,
    notes[anchorIdx]!.start_beat + deltaBeat,
    0,
    { snap: false, stepBeats: MIN_DURATION_BEATS, trackBeats },
  );
  const finalized = deduplicateAndSortNotes(moved);
  return { notes: finalized, changed: !notesEqual(notes, finalized) };
}

/** Transpose selected notes vertically by semitones with group clamping and return sorted notes. */
export function transposeSelectedNotes(
  notes: readonly NoteEvent[],
  selectedIndices: ReadonlySet<number>,
  deltaSemitones: number,
): { notes: NoteEvent[]; changed: boolean } {
  if (selectedIndices.size === 0 || deltaSemitones === 0) {
    return { notes: notes.map((n) => ({ ...n })), changed: false };
  }
  const anchorIdx = selectedIndices.values().next().value;
  if (anchorIdx === undefined || !notes[anchorIdx]) {
    return { notes: notes.map((n) => ({ ...n })), changed: false };
  }
  const moved = moveSelectedNotes(
    notes,
    selectedIndices,
    anchorIdx,
    notes[anchorIdx]!.start_beat,
    deltaSemitones,
    { snap: false, stepBeats: MIN_DURATION_BEATS, trackBeats: 32 },
  );
  const finalized = deduplicateAndSortNotes(moved);
  return { notes: finalized, changed: !notesEqual(notes, finalized) };
}

/** Insert a note at (midi, rawBeat), respecting snap and bounds, and return its sorted index. */
export function addNoteAt(
  notes: readonly NoteEvent[],
  midi: number,
  rawBeat: number,
  options: { snap: boolean; stepBeats: number; trackBeats: number; velocity?: number },
): { notes: NoteEvent[]; insertedIndex: number } {
  const clampedMidi = Math.max(
    MIN_TRANSPOSE_MIDI,
    Math.min(MAX_TRANSPOSE_MIDI, Math.round(midi)),
  );
  const maxStart = Math.max(0, roundBeat(options.trackBeats - MIN_DURATION_BEATS));
  const startBeat = options.snap
    ? floorBeatToGrid(rawBeat, options.stepBeats, options.trackBeats)
    : Math.max(0, Math.min(maxStart, roundBeat(rawBeat)));
  const durationBeats = clampNoteDuration(startBeat, options.stepBeats, options.trackBeats);
  const velocity = Math.max(1, Math.min(127, Math.round(options.velocity ?? DEFAULT_NOTE_VELOCITY)));

  const created: NoteEvent = {
    midi: clampedMidi,
    pitch: midiToPitch(clampedMidi),
    start_beat: startBeat,
    duration_beats: durationBeats,
    velocity,
  };

  const finalized = deduplicateAndSortNotes([...notes, created]);
  const insertedIndex = finalized.findIndex(
    (note) =>
      note.midi === created.midi && Math.abs(note.start_beat - created.start_beat) < 1e-4,
  );
  return { notes: finalized, insertedIndex };
}

/** Delete all selected notes from a track. */
export function deleteSelectedNotes(
  notes: readonly NoteEvent[],
  selectedIndices: ReadonlySet<number>,
): { notes: NoteEvent[]; changed: boolean } {
  if (selectedIndices.size === 0) {
    return { notes: notes.map((n) => ({ ...n })), changed: false };
  }
  const remaining = notes.filter((_, idx) => !selectedIndices.has(idx)).map((n) => ({ ...n }));
  return { notes: remaining, changed: remaining.length !== notes.length };
}

/** Return indices of all notes whose beat/MIDI bounds intersect the marquee rectangle. */
export function findNotesInMarquee(
  notes: readonly NoteEvent[],
  rect: { minBeat: number; maxBeat: number; minMidi: number; maxMidi: number },
): Set<number> {
  const result = new Set<number>();
  for (let i = 0; i < notes.length; i += 1) {
    const note = notes[i]!;
    const noteEnd = note.start_beat + note.duration_beats;
    if (
      noteEnd >= rect.minBeat &&
      note.start_beat <= rect.maxBeat &&
      note.midi >= rect.minMidi &&
      note.midi <= rect.maxMidi
    ) {
      result.add(i);
    }
  }
  return result;
}

/** Sort and deduplicate notes before committing to the store. */
export function finalizeEditedNotes(notes: readonly NoteEvent[]): NoteEvent[] {
  return deduplicateAndSortNotes(notes);
}

/** Update velocity (1..127) for all selected notes while preserving array order. */
export function setSelectedNotesVelocity(
  notes: readonly NoteEvent[],
  selectedIndices: ReadonlySet<number>,
  velocity: number,
): { notes: NoteEvent[]; changed: boolean } {
  if (selectedIndices.size === 0) {
    return { notes: notes.map((n) => ({ ...n })), changed: false };
  }
  const clamped = Math.max(1, Math.min(127, Math.round(velocity)));
  const updated = notes.map((note, idx) =>
    selectedIndices.has(idx) ? { ...note, velocity: clamped } : { ...note },
  );
  return { notes: updated, changed: !notesEqual(notes, updated) };
}

/** Duplicate selected notes immediately after their selection span (or by one grid step near loop end). */
export function duplicateSelectedNotes(
  notes: readonly NoteEvent[],
  selectedIndices: ReadonlySet<number>,
  trackBeats: number,
  stepBeats: number,
): { notes: NoteEvent[]; duplicatedIndices: Set<number>; changed: boolean } {
  const selected = notes.filter((_, idx) => selectedIndices.has(idx));
  if (selected.length === 0) {
    return {
      notes: notes.map((n) => ({ ...n })),
      duplicatedIndices: new Set(),
      changed: false,
    };
  }

  let minStart = Infinity;
  let maxEnd = -Infinity;
  for (const note of selected) {
    minStart = Math.min(minStart, note.start_beat);
    maxEnd = Math.max(maxEnd, note.start_beat + note.duration_beats);
  }
  const primaryOffset = Math.max(stepBeats, roundBeat(maxEnd - minStart));
  const maxStartBeat = roundBeat(trackBeats - MIN_DURATION_BEATS);

  const buildClones = (offset: number): NoteEvent[] => {
    const clones: NoteEvent[] = [];
    for (const note of selected) {
      const startBeat = roundBeat(note.start_beat + offset);
      if (startBeat >= maxStartBeat) {
        continue;
      }
      clones.push({
        ...note,
        start_beat: startBeat,
        duration_beats: clampNoteDuration(startBeat, note.duration_beats, trackBeats),
      });
    }
    return clones;
  };

  let clones = buildClones(primaryOffset);
  if (clones.length === 0 && stepBeats < primaryOffset) {
    clones = buildClones(stepBeats);
  }
  if (clones.length === 0) {
    return {
      notes: notes.map((n) => ({ ...n })),
      duplicatedIndices: new Set(),
      changed: false,
    };
  }

  const finalized = deduplicateAndSortNotes([...notes, ...clones]);
  const duplicatedIndices = new Set<number>();
  for (const clone of clones) {
    const matchIdx = finalized.findIndex(
      (candidate, idx) =>
        !duplicatedIndices.has(idx) &&
        candidate.midi === clone.midi &&
        Math.abs(candidate.start_beat - clone.start_beat) < 1e-4,
    );
    if (matchIdx >= 0) {
      duplicatedIndices.add(matchIdx);
    }
  }
  return {
    notes: finalized,
    duplicatedIndices,
    changed: !notesEqual(notes, finalized),
  };
}
