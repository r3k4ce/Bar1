import type { KeyMode, NoteEvent } from "../types/music";
import { MAX_TRANSPOSE_MIDI, MIN_TRANSPOSE_MIDI, clamp, midiToPitch } from "./pitch";
import {
  COLLISION_EPSILON,
  MIN_DURATION_BEATS,
  clampNoteDuration,
  deduplicateAndSortNotes,
  floorBeatToGrid,
  notesEqual,
  notesMatchPosition,
  roundBeat,
  snapBeatToGrid,
} from "./quantize";
import { snapMidiToScale, stepMidiInScale } from "./scales";

export interface ScaleLockConfig {
  keyRoot: string;
  keyMode: KeyMode;
}

export interface HumanizeNotesOptions {
  trackBeats: number;
  timingRangeBeats?: number;
  velocityRange?: number;
  rng?: () => number;
}

export const DEFAULT_HUMANIZE_TIMING_BEATS = 0.03;
export const DEFAULT_HUMANIZE_VELOCITY_RANGE = 8;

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

export function getTrackAccentColor(index: number): string {
  return TRACK_ACCENT_PALETTE[index % TRACK_ACCENT_PALETTE.length] ?? "#4fc76a";
}

export { notesEqual };

interface PitchRange {
  minMidi: number;
  maxMidi: number;
  initialCenterMidi: number;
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

/** Move selected notes together in time & pitch while preserving array order during drag preview. */
export function moveSelectedNotes(
  notes: readonly NoteEvent[],
  selectedIndices: ReadonlySet<number>,
  anchorIndex: number,
  rawTargetBeat: number,
  rawDeltaMidi: number,
  options: { snap: boolean; stepBeats: number; trackBeats: number; scaleLock?: ScaleLockConfig },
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
  const deltaBeat = clamp(rawDeltaBeat, minDeltaBeat, maxDeltaBeat);
  const deltaMidi = clamp(Math.round(rawDeltaMidi), minDeltaMidi, maxDeltaMidi);
  const preferDirection: -1 | 1 | undefined =
    rawDeltaMidi < 0 ? -1 : rawDeltaMidi > 0 ? 1 : undefined;

  return notes.map((note, idx) => {
    if (!selectedIndices.has(idx)) {
      return { ...note };
    }
    const nextStart = clamp(
      roundBeat(note.start_beat + deltaBeat),
      0,
      roundBeat(options.trackBeats - MIN_DURATION_BEATS),
    );
    const rawNextMidi = clamp(note.midi + deltaMidi, MIN_TRANSPOSE_MIDI, MAX_TRANSPOSE_MIDI);
    const nextMidi =
      options.scaleLock && deltaMidi !== 0
        ? snapMidiToScale(rawNextMidi, options.scaleLock.keyRoot, options.scaleLock.keyMode, {
            minMidi: MIN_TRANSPOSE_MIDI,
            maxMidi: MAX_TRANSPOSE_MIDI,
            preferDirection,
          })
        : rawNextMidi;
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

/** Resolve an anchor note's target start beat for a left-edge resize, clamped to [0, end - minDuration]. */
export function resolveResizeStartBeat(
  anchor: NoteEvent,
  rawTargetStartBeat: number,
  options: { snap: boolean; stepBeats: number },
): number {
  const anchorEnd = roundBeat(anchor.start_beat + anchor.duration_beats);
  const minDuration = options.snap
    ? Math.max(MIN_DURATION_BEATS, Math.min(options.stepBeats, anchorEnd))
    : MIN_DURATION_BEATS;
  const maxStart = Math.max(0, roundBeat(anchorEnd - minDuration));
  const candidate = options.snap
    ? roundBeat(Math.round(rawTargetStartBeat / options.stepBeats) * options.stepBeats)
    : roundBeat(rawTargetStartBeat);
  return clamp(candidate, 0, maxStart);
}

/** Resize selected notes together from an anchor's target start beat while keeping release beats fixed. */
export function resizeSelectedNotesStart(
  notes: readonly NoteEvent[],
  selectedIndices: ReadonlySet<number>,
  anchorIndex: number,
  rawTargetStartBeat: number,
  options: { snap: boolean; stepBeats: number; trackBeats: number },
): NoteEvent[] {
  const anchor = notes[anchorIndex];
  if (!anchor || selectedIndices.size === 0) {
    return notes.map((note) => ({ ...note }));
  }

  const targetStartBeat = resolveResizeStartBeat(anchor, rawTargetStartBeat, options);
  const deltaStart = roundBeat(targetStartBeat - anchor.start_beat);

  return notes.map((note, idx) => {
    if (!selectedIndices.has(idx)) {
      return { ...note };
    }
    const noteEnd = roundBeat(note.start_beat + note.duration_beats);
    const maxNoteStart = Math.max(0, roundBeat(noteEnd - MIN_DURATION_BEATS));
    const nextStart = clamp(roundBeat(note.start_beat + deltaStart), 0, maxNoteStart);
    const nextDuration = clampNoteDuration(
      nextStart,
      roundBeat(noteEnd - nextStart),
      options.trackBeats,
    );
    return {
      ...note,
      start_beat: nextStart,
      duration_beats: nextDuration,
    };
  });
}

/** Nudge selected notes horizontally with group clamping and return sorted notes. */
export function nudgeSelectedNotes(
  notes: readonly NoteEvent[],
  selectedIndices: ReadonlySet<number>,
  deltaBeat: number,
  trackBeats: number,
): { notes: NoteEvent[]; movedNotes: NoteEvent[]; changed: boolean } {
  if (selectedIndices.size === 0 || deltaBeat === 0) {
    const copy = notes.map((n) => ({ ...n }));
    return { notes: copy, movedNotes: copy, changed: false };
  }
  const anchorIdx = selectedIndices.values().next().value;
  if (anchorIdx === undefined || !notes[anchorIdx]) {
    const copy = notes.map((n) => ({ ...n }));
    return { notes: copy, movedNotes: copy, changed: false };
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
  return { notes: finalized, movedNotes: moved, changed: !notesEqual(notes, finalized) };
}

/** Transpose selected notes vertically by semitones (or scale steps when scaleLock is enabled). */
export function transposeSelectedNotes(
  notes: readonly NoteEvent[],
  selectedIndices: ReadonlySet<number>,
  deltaSemitones: number,
  options?: { scaleLock?: ScaleLockConfig },
): { notes: NoteEvent[]; movedNotes: NoteEvent[]; changed: boolean } {
  if (selectedIndices.size === 0 || deltaSemitones === 0) {
    const copy = notes.map((n) => ({ ...n }));
    return { notes: copy, movedNotes: copy, changed: false };
  }
  const anchorIdx = selectedIndices.values().next().value;
  if (anchorIdx === undefined || !notes[anchorIdx]) {
    const copy = notes.map((n) => ({ ...n }));
    return { notes: copy, movedNotes: copy, changed: false };
  }

  const scaleLock = options?.scaleLock;
  if (scaleLock) {
    const isOctaveShift = Math.abs(deltaSemitones) >= 12 && deltaSemitones % 12 === 0;
    const preferDirection: -1 | 1 = deltaSemitones < 0 ? -1 : 1;
    let moved: NoteEvent[];

    if (isOctaveShift) {
      const { minDeltaMidi, maxDeltaMidi } = computeGroupDeltaBounds(notes, selectedIndices, 32);
      const clampedDelta = clamp(Math.round(deltaSemitones), minDeltaMidi, maxDeltaMidi);
      moved = notes.map((note, idx) => {
        if (!selectedIndices.has(idx)) {
          return { ...note };
        }
        const rawMidi = clamp(note.midi + clampedDelta, MIN_TRANSPOSE_MIDI, MAX_TRANSPOSE_MIDI);
        const nextMidi = snapMidiToScale(rawMidi, scaleLock.keyRoot, scaleLock.keyMode, {
          minMidi: MIN_TRANSPOSE_MIDI,
          maxMidi: MAX_TRANSPOSE_MIDI,
          preferDirection,
        });
        return {
          ...note,
          midi: nextMidi,
          pitch: midiToPitch(nextMidi),
        };
      });
    } else {
      moved = notes.map((note, idx) => {
        if (!selectedIndices.has(idx)) {
          return { ...note };
        }
        const nextMidi = stepMidiInScale(
          note.midi,
          deltaSemitones,
          scaleLock.keyRoot,
          scaleLock.keyMode,
          {
            minMidi: MIN_TRANSPOSE_MIDI,
            maxMidi: MAX_TRANSPOSE_MIDI,
          },
        );
        return {
          ...note,
          midi: nextMidi,
          pitch: midiToPitch(nextMidi),
        };
      });
    }

    const finalized = deduplicateAndSortNotes(moved);
    return { notes: finalized, movedNotes: moved, changed: !notesEqual(notes, finalized) };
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
  return { notes: finalized, movedNotes: moved, changed: !notesEqual(notes, finalized) };
}

/** Insert a note at (midi, rawBeat), respecting snap, scaleLock, and bounds, and return its sorted index. */
export function addNoteAt(
  notes: readonly NoteEvent[],
  midi: number,
  rawBeat: number,
  options: {
    snap: boolean;
    stepBeats: number;
    trackBeats: number;
    durationBeats?: number;
    velocity?: number;
    scaleLock?: ScaleLockConfig;
  },
): { notes: NoteEvent[]; insertedIndex: number } {
  const clampedMidi = options.scaleLock
    ? snapMidiToScale(midi, options.scaleLock.keyRoot, options.scaleLock.keyMode, {
        minMidi: MIN_TRANSPOSE_MIDI,
        maxMidi: MAX_TRANSPOSE_MIDI,
      })
    : Math.max(MIN_TRANSPOSE_MIDI, Math.min(MAX_TRANSPOSE_MIDI, Math.round(midi)));
  const maxStart = Math.max(0, roundBeat(options.trackBeats - MIN_DURATION_BEATS));
  const startBeat = options.snap
    ? floorBeatToGrid(rawBeat, options.stepBeats, options.trackBeats)
    : Math.max(0, Math.min(maxStart, roundBeat(rawBeat)));
  const requestedDuration =
    options.durationBeats !== undefined && Number.isFinite(options.durationBeats)
      ? Math.max(MIN_DURATION_BEATS, options.durationBeats)
      : options.stepBeats;
  const durationBeats = clampNoteDuration(startBeat, requestedDuration, options.trackBeats);
  const velocity = Math.max(1, Math.min(127, Math.round(options.velocity ?? DEFAULT_NOTE_VELOCITY)));

  const created: NoteEvent = {
    midi: clampedMidi,
    pitch: midiToPitch(clampedMidi),
    start_beat: startBeat,
    duration_beats: durationBeats,
    velocity,
  };

  const finalized = deduplicateAndSortNotes([...notes, created]);
  const insertedIndex = finalized.findIndex((note) => notesMatchPosition(note, created));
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

/** Return indices of all notes matching the given MIDI pitch. */
export function findNotesByMidi(notes: readonly NoteEvent[], midi: number): Set<number> {
  const result = new Set<number>();
  for (let i = 0; i < notes.length; i += 1) {
    if (notes[i]!.midi === midi) {
      result.add(i);
    }
  }
  return result;
}

/**
 * Compute the next selection set when clicking a piano key for `midi`.
 * - Plain click (`additive = false`): selects all notes on that pitch row (or clears selection if empty).
 * - Shift-click (`additive = true`): if every note on that row is already selected, removes the row;
 *   otherwise (including partial row selection), adds all notes on that row. Empty rows leave selection unchanged.
 */
export function togglePitchRowSelection(
  notes: readonly NoteEvent[],
  currentSelection: ReadonlySet<number>,
  midi: number,
  additive: boolean,
): Set<number> {
  const rowIndices = findNotesByMidi(notes, midi);
  if (!additive) {
    return rowIndices;
  }

  const next = new Set(currentSelection);
  if (rowIndices.size === 0) {
    return next;
  }

  let allSelected = true;
  for (const idx of rowIndices) {
    if (!currentSelection.has(idx)) {
      allSelected = false;
      break;
    }
  }

  if (allSelected) {
    for (const idx of rowIndices) {
      next.delete(idx);
    }
  } else {
    for (const idx of rowIndices) {
      next.add(idx);
    }
  }
  return next;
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
      (candidate, idx) => !duplicatedIndices.has(idx) && notesMatchPosition(candidate, clone),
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

export interface ClipboardNote {
  midi: number;
  pitch: string;
  offset_beats: number;
  duration_beats: number;
  velocity: number;
}

export interface NoteClipboard {
  notes: ClipboardNote[];
}

/** Update individual note velocities (clamped to 1..127) while preserving array order. */
export function setNoteVelocities(
  notes: readonly NoteEvent[],
  updates: ReadonlyMap<number, number>,
): { notes: NoteEvent[]; changed: boolean } {
  if (updates.size === 0) {
    return { notes: notes as NoteEvent[], changed: false };
  }
  let anyChanged = false;
  for (const [idx, rawVel] of updates) {
    const existing = notes[idx];
    if (!existing) {
      continue;
    }
    const clamped = Math.max(1, Math.min(127, Math.round(rawVel)));
    if (existing.velocity !== clamped) {
      anyChanged = true;
      break;
    }
  }
  if (!anyChanged) {
    return { notes: notes as NoteEvent[], changed: false };
  }
  const updated = notes.map((note, idx) => {
    const nextVel = updates.get(idx);
    if (nextVel === undefined) {
      return note;
    }
    const clamped = Math.max(1, Math.min(127, Math.round(nextVel)));
    return note.velocity === clamped ? note : { ...note, velocity: clamped };
  });
  return { notes: updated, changed: true };
}

/**
 * Paint a linear velocity ramp segment across eligible notes whose start_beat falls between
 * startBeat and endBeat. Restricts to targetIndices when non-empty, or applies to all notes.
 */
export function applyVelocityRampSegment(
  notes: readonly NoteEvent[],
  targetIndices: ReadonlySet<number> | null,
  startBeat: number,
  startVelocity: number,
  endBeat: number,
  endVelocity: number,
  hitToleranceBeats = 0,
): { notes: NoteEvent[]; changed: boolean } {
  if (notes.length === 0) {
    return { notes: [], changed: false };
  }
  const restrictToSelection = targetIndices !== null && targetIndices.size > 0;
  const minBeat = Math.min(startBeat, endBeat) - hitToleranceBeats;
  const maxBeat = Math.max(startBeat, endBeat) + hitToleranceBeats;
  const beatSpan = endBeat - startBeat;
  const updates = new Map<number, number>();

  for (let i = 0; i < notes.length; i += 1) {
    if (restrictToSelection && !targetIndices.has(i)) {
      continue;
    }
    const note = notes[i]!;
    if (note.start_beat < minBeat - 1e-6 || note.start_beat > maxBeat + 1e-6) {
      continue;
    }
    let velocity: number;
    if (Math.abs(beatSpan) < 1e-6) {
      velocity = endVelocity;
    } else {
      const t = clamp((note.start_beat - startBeat) / beatSpan, 0, 1);
      velocity = startVelocity + t * (endVelocity - startVelocity);
    }
    updates.set(i, Math.max(1, Math.min(127, Math.round(velocity))));
  }

  return setNoteVelocities(notes, updates);
}

/** Serialize selected notes relative to the earliest selected start beat for clipboard reuse. */
export function copySelectedNotes(
  notes: readonly NoteEvent[],
  selectedIndices: ReadonlySet<number>,
): NoteClipboard | null {
  const selected = notes.filter((_, idx) => selectedIndices.has(idx));
  if (selected.length === 0) {
    return null;
  }
  let minStart = Infinity;
  for (const note of selected) {
    minStart = Math.min(minStart, note.start_beat);
  }
  const serialized: ClipboardNote[] = selected
    .map((note) => ({
      midi: note.midi,
      pitch: note.pitch,
      offset_beats: roundBeat(note.start_beat - minStart),
      duration_beats: note.duration_beats,
      velocity: clamp(Math.round(note.velocity), 1, 127),
    }))
    .sort((a, b) => a.offset_beats - b.offset_beats || a.midi - b.midi);

  return { notes: serialized };
}

/** Paste serialized clipboard notes at pasteBeat, clamping to track bounds and deduplicating. */
export function pasteClipboardNotes(
  notes: readonly NoteEvent[],
  clipboard: NoteClipboard | null,
  pasteBeat: number,
  options: { snap: boolean; stepBeats: number; trackBeats: number },
): { notes: NoteEvent[]; pastedIndices: Set<number>; changed: boolean } {
  if (!clipboard || clipboard.notes.length === 0) {
    return {
      notes: notes.map((n) => ({ ...n })),
      pastedIndices: new Set(),
      changed: false,
    };
  }

  const safeRawBeat = Math.max(0, pasteBeat);
  const anchorBeat = options.snap
    ? snapBeatToGrid(safeRawBeat, options.stepBeats, options.trackBeats)
    : roundBeat(safeRawBeat);
  const maxStartBeat = roundBeat(options.trackBeats - MIN_DURATION_BEATS);

  const pasted: NoteEvent[] = [];
  for (const item of clipboard.notes) {
    const startBeat = roundBeat(anchorBeat + item.offset_beats);
    if (startBeat < 0 || startBeat >= maxStartBeat - 1e-6) {
      continue;
    }
    const midi = clamp(Math.round(item.midi), MIN_TRANSPOSE_MIDI, MAX_TRANSPOSE_MIDI);
    pasted.push({
      midi,
      pitch: midiToPitch(midi),
      start_beat: startBeat,
      duration_beats: clampNoteDuration(startBeat, item.duration_beats, options.trackBeats),
      velocity: clamp(Math.round(item.velocity), 1, 127),
    });
  }

  if (pasted.length === 0) {
    return {
      notes: notes.map((n) => ({ ...n })),
      pastedIndices: new Set(),
      changed: false,
    };
  }

  const finalized = deduplicateAndSortNotes([...notes, ...pasted]);
  const pastedIndices = new Set<number>();
  for (const item of pasted) {
    const matchIdx = finalized.findIndex(
      (candidate, idx) => !pastedIndices.has(idx) && notesMatchPosition(candidate, item),
    );
    if (matchIdx >= 0) {
      pastedIndices.add(matchIdx);
    }
  }
  return {
    notes: finalized,
    pastedIndices,
    changed: !notesEqual(notes, finalized),
  };
}

/**
 * Split selected notes longer than 2 * MIN_DURATION_BEATS at splitBeat if it intersects with at
 * least MIN_DURATION_BEATS on each side, or at each note's midpoint otherwise.
 */
export function splitNotesAtBeat(
  notes: readonly NoteEvent[],
  selectedIndices: ReadonlySet<number>,
  splitBeat: number | null,
): { notes: NoteEvent[]; splitIndices: Set<number>; changed: boolean } {
  if (selectedIndices.size === 0) {
    return {
      notes: notes.map((n) => ({ ...n })),
      splitIndices: new Set(),
      changed: false,
    };
  }

  const minSplitDuration = roundBeat(2 * MIN_DURATION_BEATS);
  const nextNotes: NoteEvent[] = [];
  const selectedTargets: NoteEvent[] = [];
  let anySplit = false;

  for (let i = 0; i < notes.length; i += 1) {
    const note = notes[i]!;
    if (!selectedIndices.has(i)) {
      nextNotes.push({ ...note });
      continue;
    }
    if (note.duration_beats <= minSplitDuration + 1e-6) {
      const kept = { ...note };
      nextNotes.push(kept);
      selectedTargets.push(kept);
      continue;
    }

    const noteStart = note.start_beat;
    const noteEnd = roundBeat(noteStart + note.duration_beats);
    const usePlayhead =
      splitBeat !== null &&
      splitBeat >= noteStart + MIN_DURATION_BEATS - 1e-6 &&
      splitBeat <= noteEnd - MIN_DURATION_BEATS + 1e-6;
    const cutBeat = usePlayhead
      ? roundBeat(splitBeat)
      : roundBeat(noteStart + note.duration_beats / 2);

    const leftDur = roundBeat(cutBeat - noteStart);
    const rightDur = roundBeat(noteEnd - cutBeat);
    if (leftDur < MIN_DURATION_BEATS - 1e-6 || rightDur < MIN_DURATION_BEATS - 1e-6) {
      const kept = { ...note };
      nextNotes.push(kept);
      selectedTargets.push(kept);
      continue;
    }

    const leftNote: NoteEvent = {
      ...note,
      start_beat: noteStart,
      duration_beats: leftDur,
    };
    const rightNote: NoteEvent = {
      ...note,
      start_beat: cutBeat,
      duration_beats: rightDur,
    };
    nextNotes.push(leftNote, rightNote);
    selectedTargets.push(leftNote, rightNote);
    anySplit = true;
  }

  if (!anySplit) {
    return {
      notes: notes.map((n) => ({ ...n })),
      splitIndices: new Set(selectedIndices),
      changed: false,
    };
  }

  const finalized = deduplicateAndSortNotes(nextNotes);
  const splitIndices = new Set<number>();
  for (const target of selectedTargets) {
    const matchIdx = finalized.findIndex(
      (candidate, idx) => !splitIndices.has(idx) && notesMatchPosition(candidate, target),
    );
    if (matchIdx >= 0) {
      splitIndices.add(matchIdx);
    }
  }
  return {
    notes: finalized,
    splitIndices,
    changed: !notesEqual(notes, finalized),
  };
}

/**
 * Join contiguous or overlapping same-pitch selected notes into single notes spanning from the
 * earliest start beat to the latest end beat.
 */
export function joinSelectedNotes(
  notes: readonly NoteEvent[],
  selectedIndices: ReadonlySet<number>,
): { notes: NoteEvent[]; joinedIndices: Set<number>; changed: boolean } {
  if (selectedIndices.size < 2) {
    return {
      notes: notes.map((n) => ({ ...n })),
      joinedIndices: new Set(selectedIndices),
      changed: false,
    };
  }

  const unselected: NoteEvent[] = [];
  const byMidi = new Map<number, NoteEvent[]>();

  for (let i = 0; i < notes.length; i += 1) {
    const note = notes[i]!;
    if (!selectedIndices.has(i)) {
      unselected.push({ ...note });
      continue;
    }
    const group = byMidi.get(note.midi);
    if (group) {
      group.push({ ...note });
    } else {
      byMidi.set(note.midi, [{ ...note }]);
    }
  }

  const mergedSelected: NoteEvent[] = [];
  let anyJoined = false;

  for (const group of byMidi.values()) {
    group.sort((a, b) => a.start_beat - b.start_beat || b.duration_beats - a.duration_beats);
    let current = { ...group[0]! };
    let currentEnd = roundBeat(current.start_beat + current.duration_beats);

    for (let i = 1; i < group.length; i += 1) {
      const next = group[i]!;
      const nextEnd = roundBeat(next.start_beat + next.duration_beats);
      if (next.start_beat <= currentEnd + COLLISION_EPSILON) {
        currentEnd = Math.max(currentEnd, nextEnd);
        current = {
          ...current,
          duration_beats: roundBeat(currentEnd - current.start_beat),
        };
        anyJoined = true;
      } else {
        mergedSelected.push(current);
        current = { ...next };
        currentEnd = nextEnd;
      }
    }
    mergedSelected.push(current);
  }

  if (!anyJoined) {
    return {
      notes: notes.map((n) => ({ ...n })),
      joinedIndices: new Set(selectedIndices),
      changed: false,
    };
  }

  const finalized = deduplicateAndSortNotes([...unselected, ...mergedSelected]);
  const joinedIndices = new Set<number>();
  for (const item of mergedSelected) {
    const matchIdx = finalized.findIndex(
      (candidate, idx) => !joinedIndices.has(idx) && notesMatchPosition(candidate, item),
    );
    if (matchIdx >= 0) {
      joinedIndices.add(matchIdx);
    }
  }
  return {
    notes: finalized,
    joinedIndices,
    changed: !notesEqual(notes, finalized),
  };
}

/**
 * Apply bounded timing and velocity jitter to selected notes (or all notes when none are selected),
 * clamping start beats/durations to track bounds and velocity to 1..127.
 */
export function humanizeNotes(
  notes: readonly NoteEvent[],
  selectedIndices: ReadonlySet<number>,
  options: HumanizeNotesOptions,
): { notes: NoteEvent[]; humanizedNotes: NoteEvent[]; changed: boolean } {
  if (notes.length === 0) {
    return { notes: [], humanizedNotes: [], changed: false };
  }
  const timingRange = Math.max(0, options.timingRangeBeats ?? DEFAULT_HUMANIZE_TIMING_BEATS);
  const velocityRange = Math.max(0, options.velocityRange ?? DEFAULT_HUMANIZE_VELOCITY_RANGE);
  const rng = options.rng ?? Math.random;
  const maxStartBeat = Math.max(0, roundBeat(options.trackBeats - MIN_DURATION_BEATS));
  const restrictToSelection = selectedIndices.size > 0;

  const humanizedNotes = notes.map((note, idx) => {
    if (restrictToSelection && !selectedIndices.has(idx)) {
      return { ...note };
    }
    const timeJitter = (rng() * 2 - 1) * timingRange;
    const velJitter = Math.round((rng() * 2 - 1) * velocityRange);
    const nextStart = clamp(roundBeat(note.start_beat + timeJitter), 0, maxStartBeat);
    const nextDuration = clampNoteDuration(nextStart, note.duration_beats, options.trackBeats);
    const nextVelocity = clamp(Math.round(note.velocity + velJitter), 1, 127);
    return {
      ...note,
      start_beat: nextStart,
      duration_beats: nextDuration,
      velocity: nextVelocity,
    };
  });

  const finalized = deduplicateAndSortNotes(humanizedNotes);
  return {
    notes: finalized,
    humanizedNotes,
    changed: !notesEqual(notes, finalized),
  };
}
