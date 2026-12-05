import { describe, expect, it } from "vitest";
import type { TrackData } from "../types/music";
import {
  LOOP_BEATS,
  applySwingToBeat,
  barsToBeats,
  beatsToSeconds,
  collectDrumHitsInWindow,
  collectEventsInWindow,
  formatBarBeat,
  getMasterBars,
  isTrackAudible,
  secondsToBeats,
  wrapBeat,
} from "./scheduler";

function makeTrack(overrides: Partial<TrackData> = {}): TrackData {
  return {
    id: "t1",
    name: "Rhodes",
    instrument_id: "electric_piano_1",
    prompt: "chords",
    musical_summary: "Am9",
    notes: [
      { midi: 57, pitch: "A3", start_beat: 0.0, duration_beats: 2.0, velocity: 80 },
      { midi: 60, pitch: "C4", start_beat: 31.5, duration_beats: 0.5, velocity: 90 },
    ],
    bars: 8,
    muted: false,
    solo: false,
    volume: 0.8,
    ...overrides,
  };
}

describe("scheduler", () => {
  it("converts between beats and seconds and wraps loop beats", () => {
    expect(beatsToSeconds(2, 120)).toBe(1);
    expect(secondsToBeats(1, 120)).toBe(2);
    expect(barsToBeats(4)).toBe(16);
    expect(barsToBeats(8)).toBe(32);
    expect(wrapBeat(33)).toBe(1);
    expect(wrapBeat(17, 16)).toBe(1);
    expect(wrapBeat(-1)).toBe(LOOP_BEATS - 1);
    expect(formatBarBeat(0)).toBe("Bar 1 · Beat 1");
    expect(formatBarBeat(5.5)).toBe("Bar 2 · Beat 2");
    expect(formatBarBeat(15.5, 16)).toBe("Bar 4 · Beat 4");
  });

  it("skips bar 5-8 notes when track.bars is 4", () => {
    const track = makeTrack({ bars: 4 });
    const events = collectEventsInWindow([track], 15.25, 16.25, 0, "16th", 16);
    expect(events).toHaveLength(1);
    expect(events[0]?.note.start_beat).toBe(0);
    expect(events[0]?.offsetBeats).toBeCloseTo(0.75);
  });

  it("derives master bars and wraps 4-bar tracks alongside 8-bar tracks", () => {
    const bass4 = makeTrack({
      id: "bass",
      bars: 4,
      notes: [{ midi: 45, pitch: "A2", start_beat: 0.0, duration_beats: 1.0, velocity: 88 }],
    });
    const lead8 = makeTrack({
      id: "lead",
      bars: 8,
      notes: [
        { midi: 60, pitch: "C4", start_beat: 0.0, duration_beats: 1.0, velocity: 80 },
        { midi: 67, pitch: "G4", start_beat: 16.0, duration_beats: 1.0, velocity: 86 },
      ],
    });

    expect(getMasterBars([], 4)).toBe(4);
    expect(getMasterBars([bass4], 4)).toBe(4);
    expect(getMasterBars([bass4, lead8], 4)).toBe(8);
    expect(getMasterBars([bass4], 8)).toBe(8);

    // At bar 5 downbeat (beat 16): 4-bar bass loops back to beat 0 while 8-bar lead plays beat 16.
    const bar5Events = collectEventsInWindow([bass4, lead8], 15.5, 16.5, 0, "16th", 32);
    expect(bar5Events.map((e) => [e.trackId, e.note.midi, e.offsetBeats])).toEqual([
      ["bass", 45, 0.5],
      ["lead", 67, 0.5],
    ]);

    // At bar 1 wrap (beat 32): both fire beat 0.
    const bar1Events = collectEventsInWindow([bass4, lead8], 31.5, 32.5, 0, "16th", 32);
    expect(bar1Events.map((e) => [e.trackId, e.note.midi, e.offsetBeats])).toEqual([
      ["bass", 45, 0.5],
      ["lead", 60, 0.5],
    ]);
  });

  it("resolves solo and mute audibility", () => {
    const t1 = makeTrack({ id: "t1", muted: true });
    const t2 = makeTrack({ id: "t2", solo: true });
    const t3 = makeTrack({ id: "t3" });

    expect(isTrackAudible(t1, [t1, t3])).toBe(false);
    expect(isTrackAudible(t3, [t1, t3])).toBe(true);
    expect(isTrackAudible(t2, [t1, t2, t3])).toBe(true);
    expect(isTrackAudible(t3, [t1, t2, t3])).toBe(false);
  });

  it("collects note events across the bar 8 -> bar 1 loop boundary", () => {
    const track = makeTrack();
    const events = collectEventsInWindow([track], 31.25, 32.25);

    expect(events).toHaveLength(2);
    expect(events[0]?.note.start_beat).toBe(0);
    expect(events[0]?.offsetBeats).toBeCloseTo(0.75);
    expect(events[1]?.note.start_beat).toBe(31.5);
    expect(events[1]?.offsetBeats).toBeCloseTo(0.25);

    expect(collectEventsInWindow([track], 5, 5)).toEqual([]);
    expect(collectEventsInWindow([makeTrack({ volume: 0 })], 0, 4)).toEqual([]);
  });

  it("collects drum hits with wrap-around, swing, triplet preservation, and defaults", () => {
    const pattern = {
      bars: 4 as const,
      hits: [
        { voice: "kick", beat: 0, velocity: 0.9 },
        { voice: "closed_hat", beat: 0.25, velocity: 0.65, offsetMs: -3 },
        { voice: "closed_hat", beat: 2 + 1 / 6, velocity: 0.7 },
        { voice: "snare", beat: 15.5, velocity: 0.85, pan: -0.1, offsetMs: 12, rate: 0.98 },
      ],
    };

    const wrapHits = collectDrumHitsInWindow(pattern, 15.25, 16.25, 0, "16th", {
      closed_hat: 0.2,
      snare: 0,
    });
    expect(wrapHits).toEqual([
      { voice: "kick", velocity: 0.9, offsetBeats: 0.75, offsetMs: 0, pan: 0, rate: 1 },
      { voice: "snare", velocity: 0.85, offsetBeats: 0.25, offsetMs: 12, pan: -0.1, rate: 0.98 },
    ]);

    // Swings straight 16th offbeat (0.25 -> 0.25 + 1/12) across an 8-bar master cycle,
    // while keeping triplet roll beat (2 + 1/6) untouched by 16th or 8th swing.
    const swung = collectDrumHitsInWindow(pattern, 16.0, 18.5, 1.0, "16th", {
      closed_hat: 0.2,
    });
    const swungHat = swung.find((h) => h.voice === "closed_hat" && h.offsetBeats < 1);
    const tripletHat = swung.find((h) => h.voice === "closed_hat" && h.offsetBeats > 2);
    expect(swungHat?.offsetBeats).toBeCloseTo(0.25 + 1 / 12);
    expect(swungHat?.pan).toBe(0.2);
    expect(swungHat?.offsetMs).toBe(-3);
    expect(tripletHat?.offsetBeats).toBeCloseTo(2 + 1 / 6);

    expect(collectDrumHitsInWindow(pattern, 4, 4)).toEqual([]);
  });

  it("applies 16th and 8th swing accurately", () => {
    expect(applySwingToBeat(0.25, 0, "16th")).toBe(0.25);
    expect(applySwingToBeat(0.25, 1, "16th")).toBeCloseTo(0.25 + 1 / 12);
    expect(applySwingToBeat(0.0, 1, "16th")).toBe(0);
    expect(applySwingToBeat(0.5, 1, "8th")).toBeCloseTo(0.5 + 1 / 6);

    const swungTrack = makeTrack({
      notes: [{ midi: 60, pitch: "C4", start_beat: 0.25, duration_beats: 0.5, velocity: 80 }],
    });
    const events = collectEventsInWindow([swungTrack], 0.3, 0.4, 1.0, "16th");
    expect(events).toHaveLength(1);
    expect(events[0]?.offsetBeats).toBeCloseTo(0.25 + 1 / 12 - 0.3);
  });
});
