import { clamp, midiToPitch } from "../music/pitch";
import {
  MIN_DURATION_BEATS,
  type QuantizeGrid,
  clampNoteDuration,
  deduplicateAndSortNotes,
  getGridStepBeats,
  roundBeat,
  snapBeatToGrid,
} from "../music/quantize";
import type { NoteEvent } from "../types/music";
import { wrapBeat } from "./scheduler";

interface ActiveRecordedNote {
  midi: number;
  velocity: number;
  rawStartBeat: number;
  startBeat: number;
}

export interface LiveRecorderOptions {
  trackBeats: number;
  snapToGrid: boolean;
  quantizeGrid: QuantizeGrid;
}

/**
 * Captures polyphonic live note-on/note-off events into a single take buffer
 * aligned to the track's loop length, ready to commit as one undoable edit.
 */
export class LiveTakeRecorder {
  private readonly openNotes = new Map<number, ActiveRecordedNote>();
  private completedNotes: NoteEvent[] = [];

  noteOn(
    midi: number,
    velocity: number,
    rawBeat: number,
    options: LiveRecorderOptions,
  ): void {
    const clampedMidi = clamp(Math.round(midi), 0, 127);
    const clampedVelocity = clamp(Math.round(velocity), 1, 127);
    const trackBeats = Math.max(1, options.trackBeats);
    const localBeat = wrapBeat(Math.max(0, rawBeat), trackBeats);

    // If the same pitch is already held, finalize the previous note before starting a new one.
    if (this.openNotes.has(clampedMidi)) {
      this.noteOff(clampedMidi, rawBeat, trackBeats);
    }

    const startBeat = options.snapToGrid
      ? snapBeatToGrid(localBeat, getGridStepBeats(options.quantizeGrid), trackBeats)
      : roundBeat(Math.min(Math.max(0, localBeat), Math.max(0, trackBeats - MIN_DURATION_BEATS)));

    this.openNotes.set(clampedMidi, {
      midi: clampedMidi,
      velocity: clampedVelocity,
      rawStartBeat: localBeat,
      startBeat,
    });
  }

  noteOff(midi: number, rawBeat: number, trackBeats: number): NoteEvent | null {
    const clampedMidi = clamp(Math.round(midi), 0, 127);
    const open = this.openNotes.get(clampedMidi);
    if (!open) {
      return null;
    }
    this.openNotes.delete(clampedMidi);

    const safeTrackBeats = Math.max(1, trackBeats);
    const localEndBeat = wrapBeat(Math.max(0, rawBeat), safeTrackBeats);

    // If the playhead wrapped past the end of the loop while the key was held,
    // clamp the note to the end of the track loop rather than producing negative duration.
    const rawDuration =
      localEndBeat >= open.rawStartBeat
        ? localEndBeat - open.rawStartBeat
        : safeTrackBeats - open.startBeat;

    const duration = clampNoteDuration(open.startBeat, rawDuration, safeTrackBeats);
    const finalized: NoteEvent = {
      midi: open.midi,
      pitch: midiToPitch(open.midi),
      start_beat: open.startBeat,
      duration_beats: duration,
      velocity: open.velocity,
    };
    this.completedNotes.push(finalized);
    return finalized;
  }

  getCompletedNotes(): NoteEvent[] {
    return deduplicateAndSortNotes(this.completedNotes);
  }

  hasPendingOrCompleted(): boolean {
    return this.openNotes.size > 0 || this.completedNotes.length > 0;
  }

  flush(rawBeat: number, trackBeats: number): NoteEvent[] {
    for (const midi of Array.from(this.openNotes.keys())) {
      this.noteOff(midi, rawBeat, trackBeats);
    }
    const result = deduplicateAndSortNotes(this.completedNotes);
    this.completedNotes = [];
    return result;
  }

  clear(): void {
    this.openNotes.clear();
    this.completedNotes = [];
  }
}

/** Merge newly recorded take notes with existing track notes without overlapping duplicates. */
export function mergeRecordedTake(
  existingNotes: readonly NoteEvent[],
  recordedNotes: readonly NoteEvent[],
): NoteEvent[] {
  if (recordedNotes.length === 0) {
    return [...existingNotes];
  }
  return deduplicateAndSortNotes([...existingNotes, ...recordedNotes]);
}
