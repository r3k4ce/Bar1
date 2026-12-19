import { describe, expect, it } from "vitest";
import { LiveTakeRecorder, mergeRecordedTake } from "./liveRecorder";
import type { NoteEvent } from "../types/music";

describe("LiveTakeRecorder", () => {
  it("captures polyphonic notes with grid snap and clamps durations safely", () => {
    const recorder = new LiveTakeRecorder();
    const opts = { trackBeats: 16, snapToGrid: true, quantizeGrid: "1/16" as const };

    recorder.noteOn(60, 100, 0.04, opts);
    recorder.noteOn(64, 92, 0.06, opts);
    const n1 = recorder.noteOff(60, 1.04, 16);
    const n2 = recorder.noteOff(64, 0.56, 16);

    expect(n1).toEqual({
      midi: 60,
      pitch: "C4",
      start_beat: 0,
      duration_beats: 1,
      velocity: 100,
    });
    expect(n2).toEqual({
      midi: 64,
      pitch: "E4",
      start_beat: 0,
      duration_beats: 0.5,
      velocity: 92,
    });
    expect(recorder.getCompletedNotes()).toHaveLength(2);
  });

  it("supports unquantized capture, prevents zero-length notes, and clamps loop wraparound", () => {
    const recorder = new LiveTakeRecorder();
    const opts = { trackBeats: 16, snapToGrid: false, quantizeGrid: "1/16" as const };

    // Immediate release on same beat -> clamped to MIN_DURATION_BEATS (0.0625)
    recorder.noteOn(62, 85, 2.13, opts);
    const shortNote = recorder.noteOff(62, 2.13, 16);
    expect(shortNote?.start_beat).toBeCloseTo(2.13, 4);
    expect(shortNote?.duration_beats).toBe(0.0625);

    // Note started at beat 15.0 and held past loop wrap to beat 0.5 -> clamped to 16 - 15 = 1.0 beat
    recorder.noteOn(67, 110, 15.0, opts);
    const wrappedNote = recorder.noteOff(67, 0.5, 16);
    expect(wrappedNote?.start_beat).toBe(15);
    expect(wrappedNote?.duration_beats).toBe(1);
  });

  it("flushes still-held notes on stop and deduplicates overlapping pitch+start notes on merge", () => {
    const recorder = new LiveTakeRecorder();
    const opts = { trackBeats: 16, snapToGrid: true, quantizeGrid: "1/8" as const };

    recorder.noteOn(60, 95, 4.02, opts);
    recorder.noteOn(67, 105, 4.03, opts);
    const flushed = recorder.flush(5.0, 16);
    expect(flushed).toHaveLength(2);
    expect(recorder.hasPendingOrCompleted()).toBe(false);

    const existing: NoteEvent[] = [
      { midi: 60, pitch: "C4", start_beat: 4, duration_beats: 0.5, velocity: 80 },
      { midi: 48, pitch: "C3", start_beat: 0, duration_beats: 2, velocity: 90 },
    ];
    const merged = mergeRecordedTake(existing, flushed);
    // C4 at beat 4 is deduplicated instead of duplicated
    expect(merged).toHaveLength(3);
    expect(merged.filter((n) => n.midi === 60 && n.start_beat === 4)).toHaveLength(1);
  });
});
