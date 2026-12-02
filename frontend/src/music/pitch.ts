import type { NoteEvent } from "../types/music";

export const MIN_TRANSPOSE_MIDI = 12; // C0
export const MAX_TRANSPOSE_MIDI = 127; // G9

const SHARP_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;

export function midiToPitch(midi: number): string {
  const clamped = Math.max(0, Math.min(127, Math.round(midi)));
  const octave = Math.floor(clamped / 12) - 1;
  return `${SHARP_NAMES[clamped % 12]}${octave}`;
}

export function canShiftOctave(notes: readonly NoteEvent[], deltaOctaves: number): boolean {
  if (notes.length === 0 || deltaOctaves === 0) {
    return false;
  }
  const semitones = deltaOctaves * 12;
  return notes.every((note) => {
    const nextMidi = note.midi + semitones;
    return nextMidi >= MIN_TRANSPOSE_MIDI && nextMidi <= MAX_TRANSPOSE_MIDI;
  });
}

export function shiftNotesOctave(notes: readonly NoteEvent[], deltaOctaves: number): NoteEvent[] {
  if (!canShiftOctave(notes, deltaOctaves)) {
    return notes.map((note) => ({ ...note }));
  }
  const semitones = deltaOctaves * 12;
  return notes.map((note) => {
    const nextMidi = note.midi + semitones;
    return {
      ...note,
      midi: nextMidi,
      pitch: midiToPitch(nextMidi),
    };
  });
}

export function formatPitchRange(notes: readonly NoteEvent[]): string {
  if (notes.length === 0) {
    return "—";
  }
  let minMidi = notes[0]!.midi;
  let maxMidi = notes[0]!.midi;
  for (let i = 1; i < notes.length; i += 1) {
    const value = notes[i]!.midi;
    if (value < minMidi) {
      minMidi = value;
    }
    if (value > maxMidi) {
      maxMidi = value;
    }
  }
  if (minMidi === maxMidi) {
    return midiToPitch(minMidi);
  }
  return `${midiToPitch(minMidi)}\u2013${midiToPitch(maxMidi)}`;
}
