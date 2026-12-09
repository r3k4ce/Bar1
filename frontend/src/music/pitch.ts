import type { NoteEvent } from "../types/music";

export const MIN_TRANSPOSE_MIDI = 12; // C0
export const MAX_TRANSPOSE_MIDI = 127; // G9

const SHARP_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;
const BASE_SEMITONES: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

/** Clamp a finite number to [min, max], returning fallback when value is non-finite. */
export function clamp(value: number, min: number, max: number, fallback = min): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, value));
}

/** Parse a leading pitch-class token ("C", "F#", "Bb") and trailing suffix, or null. */
export function parsePitchClassToken(token: string): { pitchClass: number; rest: string } | null {
  const match = /^([A-Ga-g])([#b]?)(.*)$/.exec(token);
  if (!match) {
    return null;
  }
  const base = BASE_SEMITONES[match[1]!.toUpperCase()];
  if (base === undefined) {
    return null;
  }
  let offset = 0;
  if (match[2] === "#") {
    offset = 1;
  } else if (match[2] === "b") {
    offset = -1;
  }
  return {
    pitchClass: (((base + offset) % 12) + 12) % 12,
    rest: match[3]!,
  };
}

export function midiToPitch(midi: number): string {
  const clamped = clamp(Math.round(midi), 0, 127);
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
