import { describe, expect, it } from "vitest";
import type { NoteEvent } from "../types/music";
import {
  MAX_TRANSPOSE_MIDI,
  MIN_TRANSPOSE_MIDI,
  canShiftOctave,
  formatPitchRange,
  midiToPitch,
  shiftNotesOctave,
} from "./pitch";

function note(midi: number, pitch = "C4"): NoteEvent {
  return {
    midi,
    pitch,
    start_beat: 0,
    duration_beats: 1,
    velocity: 84,
  };
}

describe("pitch helpers", () => {
  it("exposes transpose MIDI bounds C0..G9", () => {
    expect(MIN_TRANSPOSE_MIDI).toBe(12);
    expect(MAX_TRANSPOSE_MIDI).toBe(127);
  });

  it("converts MIDI numbers to canonical sharp pitch names with safe clamping", () => {
    expect(midiToPitch(0)).toBe("C-1");
    expect(midiToPitch(12)).toBe("C0");
    expect(midiToPitch(60)).toBe("C4");
    expect(midiToPitch(61)).toBe("C#4");
    expect(midiToPitch(127)).toBe("G9");
    expect(midiToPitch(-5)).toBe("C-1");
    expect(midiToPitch(140)).toBe("G9");
  });

  it("checks octave shift bounds across all notes", () => {
    expect(canShiftOctave([], 1)).toBe(false);
    expect(canShiftOctave([note(60)], 0)).toBe(false);

    expect(canShiftOctave([note(24, "C1")], -1)).toBe(true);
    expect(canShiftOctave([note(24, "C1")], -2)).toBe(false);
    expect(canShiftOctave([note(23, "B0")], -1)).toBe(false);

    expect(canShiftOctave([note(115, "G8")], 1)).toBe(true);
    expect(canShiftOctave([note(115, "G8")], 2)).toBe(false);
    expect(canShiftOctave([note(116, "G#8")], 1)).toBe(false);

    expect(canShiftOctave([note(20, "G#0"), note(60, "C4")], -1)).toBe(false);
    expect(canShiftOctave([note(60, "C4"), note(120, "C9")], 1)).toBe(false);
  });

  it("shifts notes by octaves without mutating inputs or collapsing out-of-bounds chords", () => {
    const chord = [note(57, "A3"), note(60, "C4"), note(64, "E4")];
    const snapshot = JSON.stringify(chord);

    const up = shiftNotesOctave(chord, 1);
    expect(up).toEqual([
      { midi: 69, pitch: "A4", start_beat: 0, duration_beats: 1, velocity: 84 },
      { midi: 72, pitch: "C5", start_beat: 0, duration_beats: 1, velocity: 84 },
      { midi: 76, pitch: "E5", start_beat: 0, duration_beats: 1, velocity: 84 },
    ]);
    expect(JSON.stringify(chord)).toBe(snapshot);

    const down = shiftNotesOctave(up, -1);
    expect(down.map((item) => item.pitch)).toEqual(["A3", "C4", "E4"]);

    const bounded = [note(20, "G#0"), note(60, "C4")];
    const unchanged = shiftNotesOctave(bounded, -1);
    expect(unchanged).toEqual(bounded);
    expect(unchanged).not.toBe(bounded);
  });

  it("formats single, multi-note, and empty pitch ranges", () => {
    expect(formatPitchRange([])).toBe("—");
    expect(formatPitchRange([note(60, "C4")])).toBe("C4");
    expect(formatPitchRange([note(60, "C4"), note(60, "C4")])).toBe("C4");
    expect(formatPitchRange([note(60, "C4"), note(67, "G4"), note(57, "A3")])).toBe("A3\u2013G4");
  });
});
