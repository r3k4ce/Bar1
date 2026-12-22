import { describe, expect, it } from "vitest";
import {
  getScalePitchClasses,
  isBlackKey,
  pickRandomGenreKey,
  rootToPitchClass,
  snapMidiToScale,
  stepMidiInScale,
} from "./scales";

describe("scales", () => {
  it("maps root note names including flats and sharps to pitch classes 0..11", () => {
    expect(rootToPitchClass("C")).toBe(0);
    expect(rootToPitchClass("C#")).toBe(1);
    expect(rootToPitchClass("Db")).toBe(1);
    expect(rootToPitchClass("Eb")).toBe(3);
    expect(rootToPitchClass("F#")).toBe(6);
    expect(rootToPitchClass("Ab")).toBe(8);
    expect(rootToPitchClass("Bb")).toBe(10);
    expect(rootToPitchClass("B")).toBe(11);
    expect(rootToPitchClass("invalid")).toBe(0);
  });

  it("computes pitch classes for all 8 supported KeyModes", () => {
    expect(Array.from(getScalePitchClasses("C", "major")).sort((a, b) => a - b)).toEqual([
      0, 2, 4, 5, 7, 9, 11,
    ]);
    expect(Array.from(getScalePitchClasses("A", "minor")).sort((a, b) => a - b)).toEqual([
      0, 2, 4, 5, 7, 9, 11,
    ]);
    expect(Array.from(getScalePitchClasses("D", "dorian")).sort((a, b) => a - b)).toEqual([
      0, 2, 4, 5, 7, 9, 11,
    ]);
    expect(Array.from(getScalePitchClasses("E", "phrygian")).sort((a, b) => a - b)).toEqual([
      0, 2, 4, 5, 7, 9, 11,
    ]);
    expect(Array.from(getScalePitchClasses("F", "lydian")).sort((a, b) => a - b)).toEqual([
      0, 2, 4, 5, 7, 9, 11,
    ]);
    expect(Array.from(getScalePitchClasses("G", "mixolydian")).sort((a, b) => a - b)).toEqual([
      0, 2, 4, 5, 7, 9, 11,
    ]);
    expect(Array.from(getScalePitchClasses("A", "harmonic_minor")).sort((a, b) => a - b)).toEqual(
      [0, 2, 4, 5, 8, 9, 11],
    );
    expect(Array.from(getScalePitchClasses("A", "pentatonic_minor")).sort((a, b) => a - b)).toEqual(
      [0, 2, 4, 7, 9],
    );
  });

  it("identifies black keys across octaves", () => {
    expect(isBlackKey(60)).toBe(false); // C4
    expect(isBlackKey(61)).toBe(true); // C#4
    expect(isBlackKey(62)).toBe(false); // D4
    expect(isBlackKey(63)).toBe(true); // D#4
    expect(isBlackKey(64)).toBe(false); // E4
    expect(isBlackKey(65)).toBe(false); // F4
    expect(isBlackKey(66)).toBe(true); // F#4
    expect(isBlackKey(68)).toBe(true); // G#4
    expect(isBlackKey(70)).toBe(true); // A#4
    expect(isBlackKey(71)).toBe(false); // B4
  });

  it("picks a random root and genre-recommended mode without repeating the current pair", () => {
    const roots = ["C", "D", "A"];
    const modes = ["minor", "dorian"] as const;

    for (const rngValue of [0, 0.25, 0.5, 0.75, 0.999]) {
      const picked = pickRandomGenreKey(roots, modes, "C", "minor", () => rngValue);
      expect(roots).toContain(picked.key_root);
      expect(modes).toContain(picked.key_mode);
      expect(`${picked.key_root}|${picked.key_mode}`).not.toBe("C|minor");
    }

    // Single-option and empty-mode edge cases degrade gracefully
    expect(pickRandomGenreKey(["A"], ["minor"], "A", "minor", () => 0)).toEqual({
      key_root: "A",
      key_mode: "minor",
    });
    expect(pickRandomGenreKey(["D", "F"], [], "D", "dorian", () => 0)).toEqual({
      key_root: "F",
      key_mode: "dorian",
    });
  });

  it("snaps pitches to the nearest scale tone respecting bounds and preferred direction", () => {
    // C major: C D E F G A B (0,2,4,5,7,9,11)
    expect(snapMidiToScale(60, "C", "major")).toBe(60); // already in scale
    expect(snapMidiToScale(61, "C", "major")).toBe(62); // C#4 equidistant between C4 and D4 -> default up
    expect(snapMidiToScale(61, "C", "major", { preferDirection: -1 })).toBe(60); // prefer down
    expect(snapMidiToScale(61, "C", "major", { minMidi: 60, maxMidi: 61 })).toBe(60); // upper bound forces down

    // A pentatonic minor: A C D E G (9, 0, 2, 4, 7)
    expect(snapMidiToScale(61, "A", "pentatonic_minor")).toBe(62); // equidistant between C4 (60) and D4 (62) -> default up
    expect(snapMidiToScale(61, "A", "pentatonic_minor", { preferDirection: -1 })).toBe(60);
    expect(snapMidiToScale(66, "A", "pentatonic_minor")).toBe(67); // F#4 closer to G4 (67) than E4 (64)
    expect(snapMidiToScale(65, "A", "pentatonic_minor")).toBe(64); // F4 closer to E4 (64) than G4 (67)
  });

  it("steps pitches up and down by scale degrees within bounds", () => {
    // C major
    expect(stepMidiInScale(60, 1, "C", "major")).toBe(62); // C4 -> D4
    expect(stepMidiInScale(60, 2, "C", "major")).toBe(64); // C4 -> E4
    expect(stepMidiInScale(64, 1, "C", "major")).toBe(65); // E4 -> F4
    expect(stepMidiInScale(60, -1, "C", "major")).toBe(59); // C4 -> B3
    expect(stepMidiInScale(60, 7, "C", "major")).toBe(72); // C4 -> C5 (octave)
    expect(stepMidiInScale(61, 1, "C", "major")).toBe(62); // off-scale C#4 up 1 -> D4
    expect(stepMidiInScale(61, -1, "C", "major")).toBe(60); // off-scale C#4 down 1 -> C4
    expect(stepMidiInScale(61, 0, "C", "major")).toBe(62); // 0 steps snaps

    // Respects min/max bounds
    expect(stepMidiInScale(72, 1, "C", "major", { minMidi: 48, maxMidi: 72 })).toBe(72);
    expect(stepMidiInScale(48, -1, "C", "major", { minMidi: 48, maxMidi: 72 })).toBe(48);
  });
});
