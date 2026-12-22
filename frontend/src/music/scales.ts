import type { KeyMode } from "../types/music";
import { parsePitchClassToken } from "./pitch";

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
  const parsed = parsePitchClassToken(keyRoot.trim());
  if (!parsed || parsed.rest !== "") {
    return 0;
  }
  return parsed.pitchClass;
}

/** Return the set of pitch classes (0..11) in the active key and mode. */
export function getScalePitchClasses(keyRoot: string, keyMode: KeyMode): ReadonlySet<number> {
  const rootPc = rootToPitchClass(keyRoot);
  const intervals = SCALE_INTERVALS[keyMode] ?? SCALE_INTERVALS.minor;
  return new Set(intervals.map((interval) => (rootPc + interval) % 12));
}

export interface ScaleSnapBounds {
  minMidi?: number;
  maxMidi?: number;
  preferDirection?: -1 | 1;
}

/** Snap a MIDI pitch to the nearest pitch in the active key and mode within bounds. */
export function snapMidiToScale(
  midi: number,
  keyRoot: string,
  keyMode: KeyMode,
  options: ScaleSnapBounds = {},
): number {
  const minMidi = options.minMidi ?? 0;
  const maxMidi = options.maxMidi ?? 127;
  const clamped = Math.max(minMidi, Math.min(maxMidi, Math.round(midi)));
  const scalePitchClasses = getScalePitchClasses(keyRoot, keyMode);
  const pc = ((clamped % 12) + 12) % 12;
  if (scalePitchClasses.has(pc)) {
    return clamped;
  }

  for (let delta = 1; delta <= 12; delta += 1) {
    const down = clamped - delta;
    const up = clamped + delta;
    const downValid = down >= minMidi && scalePitchClasses.has(((down % 12) + 12) % 12);
    const upValid = up <= maxMidi && scalePitchClasses.has(((up % 12) + 12) % 12);
    if (downValid && upValid) {
      return options.preferDirection === -1 ? down : up;
    }
    if (upValid) {
      return up;
    }
    if (downValid) {
      return down;
    }
  }
  return clamped;
}

/** Move a MIDI pitch by a signed number of scale degrees within bounds. */
export function stepMidiInScale(
  midi: number,
  steps: number,
  keyRoot: string,
  keyMode: KeyMode,
  options: { minMidi?: number; maxMidi?: number } = {},
): number {
  const minMidi = options.minMidi ?? 0;
  const maxMidi = options.maxMidi ?? 127;
  let current = Math.max(minMidi, Math.min(maxMidi, Math.round(midi)));
  const count = Math.trunc(steps);
  if (count === 0) {
    return snapMidiToScale(current, keyRoot, keyMode, { minMidi, maxMidi });
  }

  const scalePitchClasses = getScalePitchClasses(keyRoot, keyMode);
  const dir = count > 0 ? 1 : -1;
  let remaining = Math.abs(count);

  while (remaining > 0) {
    let candidate = current + dir;
    let found = false;
    while (candidate >= minMidi && candidate <= maxMidi) {
      if (scalePitchClasses.has(((candidate % 12) + 12) % 12)) {
        current = candidate;
        found = true;
        break;
      }
      candidate += dir;
    }
    if (!found) {
      return snapMidiToScale(current, keyRoot, keyMode, {
        minMidi,
        maxMidi,
        preferDirection: dir === 1 ? -1 : 1,
      });
    }
    remaining -= 1;
  }
  return current;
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
