import type { NoteEvent } from "../types/music";
import { clamp } from "./pitch";

export type QuantizeGrid = "1/4" | "1/8" | "1/16" | "1/8T" | "1/16T";

interface QuantizeGridOption {
  id: QuantizeGrid;
  label: string;
  stepBeats: number;
}

export const QUANTIZE_GRIDS: readonly QuantizeGridOption[] = [
  { id: "1/4", label: "1/4", stepBeats: 1 },
  { id: "1/8", label: "1/8", stepBeats: 0.5 },
  { id: "1/16", label: "1/16", stepBeats: 0.25 },
  { id: "1/8T", label: "1/8T", stepBeats: 1 / 3 },
  { id: "1/16T", label: "1/16T", stepBeats: 1 / 6 },
] as const;

export const MIN_DURATION_BEATS = 0.0625;
export const FINE_NUDGE_BEATS = 0.0625;

export const COLLISION_EPSILON = 1e-4;

/** Return beat spacing for a named quantize grid. */
export function getGridStepBeats(grid: QuantizeGrid): number {
  const found = QUANTIZE_GRIDS.find((item) => item.id === grid);
  return found ? found.stepBeats : 0.25;
}

/** Round beat values to 4 decimal places for clean serialization. */
export function roundBeat(beat: number): number {
  return Math.round(beat * 10000) / 10000;
}

/** Clamp a note's duration to [MIN_DURATION_BEATS, trackBeats - startBeat]. */
export function clampNoteDuration(
  startBeat: number,
  durationBeats: number,
  trackBeats: number,
): number {
  const maxDuration = Math.max(MIN_DURATION_BEATS, roundBeat(trackBeats - startBeat));
  return roundBeat(clamp(durationBeats, MIN_DURATION_BEATS, maxDuration));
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

/** Return true if two notes occupy the same pitch and start beat within COLLISION_EPSILON. */
export function notesMatchPosition(a: NoteEvent, b: NoteEvent): boolean {
  return a.midi === b.midi && Math.abs(a.start_beat - b.start_beat) < COLLISION_EPSILON;
}

function getLastValidGridBeat(stepBeats: number, trackBeats: number): number {
  const rawSteps = Math.floor((trackBeats - 1e-6) / stepBeats);
  return Math.max(0, roundBeat(rawSteps * stepBeats));
}

/** Snap a beat position to the nearest grid line strictly within [0, trackBeats). */
export function snapBeatToGrid(beat: number, stepBeats: number, trackBeats: number): number {
  if (beat <= 0) {
    return 0;
  }
  const lastValid = getLastValidGridBeat(stepBeats, trackBeats);
  const snapped = roundBeat(Math.round(beat / stepBeats) * stepBeats);
  return Math.max(0, Math.min(lastValid, snapped));
}

/** Floor a beat position to the containing grid cell strictly within [0, trackBeats). */
export function floorBeatToGrid(beat: number, stepBeats: number, trackBeats: number): number {
  if (beat <= 0) {
    return 0;
  }
  const lastValid = getLastValidGridBeat(stepBeats, trackBeats);
  const floored = roundBeat(Math.floor((beat + 1e-9) / stepBeats) * stepBeats);
  return Math.max(0, Math.min(lastValid, floored));
}

/** Sort notes by (start_beat, midi) and merge colliding identical-pitch/start notes. */
export function deduplicateAndSortNotes(notes: readonly NoteEvent[]): NoteEvent[] {
  const ordered = notes
    .map((note) => ({ ...note }))
    .sort((a, b) => a.start_beat - b.start_beat || a.midi - b.midi);

  const deduped: NoteEvent[] = [];
  for (const note of ordered) {
    let prevIndex = -1;
    for (let i = deduped.length - 1; i >= 0; i -= 1) {
      const existing = deduped[i]!;
      if (
        existing.midi === note.midi &&
        Math.abs(existing.start_beat - note.start_beat) < COLLISION_EPSILON
      ) {
        prevIndex = i;
        break;
      }
      if (note.start_beat - existing.start_beat >= COLLISION_EPSILON) {
        break;
      }
    }
    if (prevIndex === -1) {
      deduped.push(note);
      continue;
    }
    const prev = deduped[prevIndex]!;
    const replace =
      note.duration_beats > prev.duration_beats ||
      (note.duration_beats === prev.duration_beats && note.velocity > prev.velocity);
    if (replace) {
      deduped[prevIndex] = note;
    }
  }
  return deduped;
}

/** Quantize selected notes (or all notes if selection is empty) onto the given grid. */
export function quantizeNotes(
  notes: readonly NoteEvent[],
  grid: QuantizeGrid,
  trackBeats: number,
  selectedIndices?: ReadonlySet<number>,
): { notes: NoteEvent[]; changed: boolean } {
  if (notes.length === 0) {
    return { notes: [], changed: false };
  }
  const stepBeats = getGridStepBeats(grid);
  const quantizeAll = !selectedIndices || selectedIndices.size === 0;
  let anyMoved = false;

  const updated = notes.map((note, idx) => {
    if (!quantizeAll && !selectedIndices.has(idx)) {
      return { ...note };
    }
    const snappedBeat = snapBeatToGrid(note.start_beat, stepBeats, trackBeats);
    const clampedDuration = clampNoteDuration(snappedBeat, note.duration_beats, trackBeats);
    if (
      Math.abs(snappedBeat - note.start_beat) > 1e-6 ||
      Math.abs(clampedDuration - note.duration_beats) > 1e-6
    ) {
      anyMoved = true;
    }
    return {
      ...note,
      start_beat: snappedBeat,
      duration_beats: clampedDuration,
    };
  });

  const finalized = deduplicateAndSortNotes(updated);
  const changed = anyMoved || !notesEqual(notes, finalized);

  return { notes: finalized, changed };
}
