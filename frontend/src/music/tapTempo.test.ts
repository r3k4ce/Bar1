import { describe, expect, it } from "vitest";
import {
  TAP_TEMPO_MAX_BPM,
  TAP_TEMPO_MAX_TAPS,
  TAP_TEMPO_MIN_BPM,
  TAP_TEMPO_RESET_MS,
  createTapTempoTracker,
} from "./tapTempo";

describe("createTapTempoTracker", () => {
  it("returns null on the first tap and computes rounded BPM from the second tap", () => {
    const tracker = createTapTempoTracker();

    expect(tracker.getTapCount()).toBe(0);
    expect(tracker.tap(1000)).toBeNull();
    expect(tracker.getTapCount()).toBe(1);

    expect(tracker.tap(1500)).toBe(120);
    expect(tracker.getTapCount()).toBe(2);

    // Next tap at +490ms => mean interval = 990 / 2 = 495ms => 121.21 -> 121 BPM
    expect(tracker.tap(1990)).toBe(121);
    expect(tracker.getTapCount()).toBe(3);
  });

  it("maintains a rolling window of up to 8 taps (7 intervals)", () => {
    const tracker = createTapTempoTracker();
    let t = 0;

    // 8 taps at 500ms intervals (120 BPM)
    expect(tracker.tap(t)).toBeNull();
    for (let i = 1; i < TAP_TEMPO_MAX_TAPS; i += 1) {
      t += 500;
      expect(tracker.tap(t)).toBe(120);
    }
    expect(tracker.getTapCount()).toBe(8);

    // 9th tap at +1000ms drops t=0; window spans 6*500 + 1000 = 4000ms over 7 intervals => 105 BPM
    t += 1000;
    expect(tracker.tap(t)).toBe(105);
    expect(tracker.getTapCount()).toBe(8);

    // 7 more taps at 1000ms => entire 8-tap window is 1000ms intervals => 60 BPM
    for (let i = 0; i < 6; i += 1) {
      t += 1000;
      tracker.tap(t);
    }
    expect(tracker.getTapCount()).toBe(8);
    expect(tracker.tap(t + 1000)).toBe(60);
  });

  it("resets the window when elapsed time exceeds 2000 ms", () => {
    const tracker = createTapTempoTracker();

    expect(tracker.tap(1000)).toBeNull();
    expect(tracker.tap(1500)).toBe(120);

    // Exactly 2000ms stays in the window: total span 2500 / 2 = 1250ms => 48 BPM clamped to 60
    expect(tracker.tap(1500 + TAP_TEMPO_RESET_MS)).toBe(TAP_TEMPO_MIN_BPM);
    expect(tracker.getTapCount()).toBe(3);

    // Exceeding 2000ms resets the window and returns null
    expect(tracker.tap(1500 + TAP_TEMPO_RESET_MS + 2001)).toBeNull();
    expect(tracker.getTapCount()).toBe(1);

    // Next tap after reset computes fresh tempo (600ms => 100 BPM)
    expect(tracker.tap(1500 + TAP_TEMPO_RESET_MS + 2001 + 600)).toBe(100);
    expect(tracker.getTapCount()).toBe(2);
  });

  it("clamps calculated BPM to the 60-200 BPM range", () => {
    const slowTracker = createTapTempoTracker();
    slowTracker.tap(0);
    // 1500ms interval = 40 BPM -> clamped to 60
    expect(slowTracker.tap(1500)).toBe(TAP_TEMPO_MIN_BPM);

    const fastTracker = createTapTempoTracker();
    fastTracker.tap(0);
    // 200ms interval = 300 BPM -> clamped to 200
    expect(fastTracker.tap(200)).toBe(TAP_TEMPO_MAX_BPM);
  });

  it("discards zero, negative, and non-finite timestamp deltas without corrupting state", () => {
    const tracker = createTapTempoTracker();

    expect(tracker.tap(Number.NaN)).toBeNull();
    expect(tracker.tap(Number.POSITIVE_INFINITY)).toBeNull();
    expect(tracker.getTapCount()).toBe(0);

    expect(tracker.tap(1000)).toBeNull();
    expect(tracker.tap(1000)).toBeNull(); // zero delta
    expect(tracker.tap(900)).toBeNull(); // negative delta
    expect(tracker.getTapCount()).toBe(1);

    // Valid tap after discarded ones still computes cleanly from 1000ms
    expect(tracker.tap(1500)).toBe(120);
    expect(tracker.getTapCount()).toBe(2);
  });

  it("clears recorded taps on reset()", () => {
    const tracker = createTapTempoTracker();
    tracker.tap(0);
    expect(tracker.tap(500)).toBe(120);

    tracker.reset();
    expect(tracker.getTapCount()).toBe(0);
    expect(tracker.tap(600)).toBeNull();
  });
});
