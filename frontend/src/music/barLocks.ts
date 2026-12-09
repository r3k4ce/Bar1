import type { LoopBars } from "../types/music";

/** Return sorted unique bar indices within [0, bars). */
export function normalizeLockedBars(lockedBars: unknown, bars: LoopBars): number[] {
  if (!Array.isArray(lockedBars)) {
    return [];
  }
  const unique = new Set<number>();
  for (const item of lockedBars) {
    if (typeof item === "number" && Number.isInteger(item) && item >= 0 && item < bars) {
      unique.add(item);
    }
  }
  return Array.from(unique).sort((a, b) => a - b);
}

/** Return the validated Set and sorted array of locked bar indices within [0, bars). */
export function getLockedBarState(
  lockedBars: readonly number[] | undefined,
  bars: LoopBars,
): { lockedBarSet: Set<number>; lockedBarIndices: number[] } {
  const lockedBarIndices = normalizeLockedBars(lockedBars, bars);
  return {
    lockedBarSet: new Set(lockedBarIndices),
    lockedBarIndices,
  };
}

/** Toggle or clear a single bar index inside a validated sorted lock list. */
export function toggleBarInLockedList(
  lockedBars: readonly number[] | undefined,
  barIndex: number,
  bars: LoopBars,
  forceLock?: boolean,
): number[] {
  const current = new Set(normalizeLockedBars(lockedBars, bars));
  const shouldLock = forceLock !== undefined ? forceLock : !current.has(barIndex);
  if (shouldLock) {
    if (Number.isInteger(barIndex) && barIndex >= 0 && barIndex < bars) {
      current.add(barIndex);
    }
  } else {
    current.delete(barIndex);
  }
  return Array.from(current).sort((a, b) => a - b);
}
