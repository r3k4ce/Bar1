export const TAP_TEMPO_MIN_BPM = 60;
export const TAP_TEMPO_MAX_BPM = 200;
export const TAP_TEMPO_RESET_MS = 2000;
export const TAP_TEMPO_MAX_TAPS = 8;

export interface TapTempoOptions {
  minBpm?: number;
  maxBpm?: number;
  resetMs?: number;
  maxTaps?: number;
}

export interface TapTempoTracker {
  /**
   * Record a tap at `timestampMs` (defaults to `performance.now()`).
   * Returns the rounded, clamped BPM once at least 2 valid taps are in the
   * active rolling window, or `null` on an initial/reset/invalid tap.
   */
  tap(timestampMs?: number): number | null;
  /** Clear all recorded tap timestamps. */
  reset(): void;
  /** Number of tap timestamps currently in the rolling window. */
  getTapCount(): number;
}

function nowMs(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

export function createTapTempoTracker(options: TapTempoOptions = {}): TapTempoTracker {
  const minBpm = options.minBpm ?? TAP_TEMPO_MIN_BPM;
  const maxBpm = options.maxBpm ?? TAP_TEMPO_MAX_BPM;
  const resetMs = options.resetMs ?? TAP_TEMPO_RESET_MS;
  const maxTaps = Math.max(2, Math.floor(options.maxTaps ?? TAP_TEMPO_MAX_TAPS));

  let timestamps: number[] = [];

  return {
    tap(timestampMs: number = nowMs()): number | null {
      if (!Number.isFinite(timestampMs)) {
        return null;
      }

      if (timestamps.length === 0) {
        timestamps = [timestampMs];
        return null;
      }

      const lastTimestamp = timestamps[timestamps.length - 1];
      const delta = timestampMs - lastTimestamp;

      if (delta <= 0) {
        return null;
      }

      if (delta > resetMs) {
        timestamps = [timestampMs];
        return null;
      }

      timestamps.push(timestampMs);
      if (timestamps.length > maxTaps) {
        timestamps.shift();
      }

      const totalSpanMs = timestamps[timestamps.length - 1] - timestamps[0];
      const meanIntervalMs = totalSpanMs / (timestamps.length - 1);
      const rawBpm = 60_000 / meanIntervalMs;
      const roundedBpm = Math.round(rawBpm);
      return Math.min(maxBpm, Math.max(minBpm, roundedBpm));
    },

    reset(): void {
      timestamps = [];
    },

    getTapCount(): number {
      return timestamps.length;
    },
  };
}
