import type { KeyMode } from "../types/music";

const BASE_SEMITONES: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

const SCALE_INTERVALS: Record<KeyMode, readonly number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  harmonic_minor: [0, 2, 3, 5, 7, 8, 11],
  pentatonic_minor: [0, 3, 5, 7, 10],
};

const BLACK_KEY_PITCH_CLASSES = new Set<number>([1, 3, 6, 8, 10]);

/** Convert a key root name (e.g. "C", "F#", "Bb") to pitch class 0..11, defaulting to 0. */
export function rootToPitchClass(keyRoot: string): number {
  const match = /^\s*([A-Ga-g])([#b]?)\s*$/.exec(keyRoot);
  if (!match) {
    return 0;
  }
  const base = BASE_SEMITONES[match[1]!.toUpperCase()];
  if (base === undefined) {
    return 0;
  }
  let offset = 0;
  if (match[2] === "#") {
    offset = 1;
  } else if (match[2] === "b") {
    offset = -1;
  }
  return (((base + offset) % 12) + 12) % 12;
}

/** Return the set of pitch classes (0..11) in the active key and mode. */
export function getScalePitchClasses(keyRoot: string, keyMode: KeyMode): ReadonlySet<number> {
  const rootPc = rootToPitchClass(keyRoot);
  const intervals = SCALE_INTERVALS[keyMode] ?? SCALE_INTERVALS.minor;
  return new Set(intervals.map((interval) => (rootPc + interval) % 12));
}

/** Return true if a MIDI pitch belongs to the given key and mode. */
export function isPitchInScale(midi: number, keyRoot: string, keyMode: KeyMode): boolean {
  const pc = ((Math.round(midi) % 12) + 12) % 12;
  return getScalePitchClasses(keyRoot, keyMode).has(pc);
}

/** Return true if a MIDI pitch falls on a black piano key. */
export function isBlackKey(midi: number): boolean {
  const pc = ((Math.round(midi) % 12) + 12) % 12;
  return BLACK_KEY_PITCH_CLASSES.has(pc);
}

/** Pick a random (key_root, key_mode) pair from genre-recommended modes, avoiding back-to-back repeats. */
export function pickRandomGenreKey(
  keyRoots: readonly string[],
  recommendedModes: readonly KeyMode[],
  currentRoot: string,
  currentMode: KeyMode,
  rng: () => number = Math.random,
): { key_root: string; key_mode: KeyMode } {
  const modes = recommendedModes.length > 0 ? recommendedModes : [currentMode];
  if (keyRoots.length === 0) {
    return { key_root: currentRoot, key_mode: modes[0] ?? currentMode };
  }
  const candidates: Array<{ key_root: string; key_mode: KeyMode }> = [];
  for (const key_root of keyRoots) {
    for (const key_mode of modes) {
      candidates.push({ key_root, key_mode });
    }
  }
  const pool =
    candidates.length > 1
      ? candidates.filter((c) => c.key_root !== currentRoot || c.key_mode !== currentMode)
      : candidates;
  const rawIndex = Math.floor(rng() * pool.length);
  const index = Math.min(pool.length - 1, Math.max(0, Number.isFinite(rawIndex) ? rawIndex : 0));
  return pool[index]!;
}
