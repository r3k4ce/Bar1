import { describe, expect, it } from "vitest";
import {
  getScalePitchClasses,
  isBlackKey,
  isPitchInScale,
  pickRandomGenreKey,
  rootToPitchClass,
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

  it("checks whether MIDI notes belong to a given key and mode", () => {
    expect(isPitchInScale(60, "C", "major")).toBe(true); // C4
    expect(isPitchInScale(61, "C", "major")).toBe(false); // C#4
    expect(isPitchInScale(68, "A", "harmonic_minor")).toBe(true); // G#4
    expect(isPitchInScale(67, "A", "harmonic_minor")).toBe(false); // G4
    expect(isPitchInScale(58, "Eb", "minor")).toBe(true); // Bb3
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
});
