import { describe, expect, it } from "vitest";
import { makeTrack as makeBaseTrack } from "../test/fixtures";
import type { TrackData } from "../types/music";
import {
  LOOP_BEATS,
  applySwingToBeat,
  barsToBeats,
  beatsToSeconds,
  collectIndexedDrumHitsInWindow,
  collectIndexedEventsInWindow,
  compileDrumSchedule,
  compileTrackSchedule,
  deterministicGrooveUnit,
  formatBarBeat,
  getMasterBars,
  secondsToBeats,
  wrapBeat,
} from "./scheduler";

function makeTrack(overrides: Partial<TrackData> = {}): TrackData {
  return makeBaseTrack({
    id: "t1",
    name: "Rhodes",
    prompt: "chords",
    musical_summary: "Am9",
    notes: [
      { midi: 57, pitch: "A3", start_beat: 0.0, duration_beats: 2.0, velocity: 80 },
      { midi: 60, pitch: "C4", start_beat: 31.5, duration_beats: 0.5, velocity: 90 },
    ],
    bars: 8,
    ...overrides,
  });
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
    const schedule = compileTrackSchedule([track], 0, "16th", 16);
    const events = collectIndexedEventsInWindow(schedule, 15.25, 16.25);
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

    const schedule = compileTrackSchedule([bass4, lead8], 0, "16th", 32);

    // At bar 5 downbeat (beat 16): 4-bar bass loops back to beat 0 while 8-bar lead plays beat 16.
    const bar5Events = collectIndexedEventsInWindow(schedule, 15.5, 16.5);
    expect(bar5Events.map((e) => [e.trackId, e.note.midi, e.offsetBeats])).toEqual([
      ["bass", 45, 0.5],
      ["lead", 67, 0.5],
    ]);

    // At bar 1 wrap (beat 32): both fire beat 0.
    const bar1Events = collectIndexedEventsInWindow(schedule, 31.5, 32.5);
    expect(bar1Events.map((e) => [e.trackId, e.note.midi, e.offsetBeats])).toEqual([
      ["bass", 45, 0.5],
      ["lead", 60, 0.5],
    ]);
  });

  it("compiles all tracks regardless of muted, solo, or zero volume without embedding volume", () => {
    const t1 = makeTrack({ id: "t1", muted: true, volume: 0.25 });
    const t2 = makeTrack({ id: "t2", solo: true, volume: 0.9 });
    const t3 = makeTrack({ id: "t3", volume: 0 });

    const compiled = collectIndexedEventsInWindow(
      compileTrackSchedule([t1, t2, t3], 0, "16th", 32),
      0,
      0.5,
    );
    expect(compiled.map((e) => e.trackId)).toEqual(["t1", "t2", "t3"]);
    for (const event of compiled) {
      expect(event).not.toHaveProperty("volume");
    }
  });

  it("collects note events across the bar 8 -> bar 1 loop boundary", () => {
    const track = makeTrack();
    const schedule = compileTrackSchedule([track], 0, "16th", 32);
    const events = collectIndexedEventsInWindow(schedule, 31.25, 32.25);

    expect(events).toHaveLength(2);
    expect(events[0]?.note.start_beat).toBe(31.5);
    expect(events[0]?.offsetBeats).toBeCloseTo(0.25);
    expect(events[1]?.note.start_beat).toBe(0);
    expect(events[1]?.offsetBeats).toBeCloseTo(0.75);

    expect(collectIndexedEventsInWindow(schedule, 5, 5)).toEqual([]);
    expect(
      collectIndexedEventsInWindow(compileTrackSchedule([makeTrack({ volume: 0 })]), 0, 4),
    ).toHaveLength(1);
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

    const wrapHits = collectIndexedDrumHitsInWindow(
      compileDrumSchedule(pattern, 0, "16th", { closed_hat: 0.2, snare: 0 }),
      15.25,
      16.25,
    );
    expect(wrapHits).toEqual([
      { voice: "snare", velocity: 0.85, offsetBeats: 0.25, offsetMs: 12, pan: -0.1, rate: 0.98 },
      { voice: "kick", velocity: 0.9, offsetBeats: 0.75, offsetMs: 0, pan: 0, rate: 1 },
    ]);

    // Swings straight 16th offbeat (0.25 -> 0.25 + 1/12) across an 8-bar master cycle,
    // while keeping triplet roll beat (2 + 1/6) untouched by 16th or 8th swing.
    const swungSchedule = compileDrumSchedule(pattern, 1.0, "16th", { closed_hat: 0.2 });
    const swung = collectIndexedDrumHitsInWindow(swungSchedule, 16.0, 18.5);
    const swungHat = swung.find((h) => h.voice === "closed_hat" && h.offsetBeats < 1);
    const tripletHat = swung.find((h) => h.voice === "closed_hat" && h.offsetBeats > 2);
    expect(swungHat?.offsetBeats).toBeCloseTo(0.25 + 1 / 12);
    expect(swungHat?.pan).toBe(0.2);
    expect(swungHat?.offsetMs).toBe(-3);
    expect(tripletHat?.offsetBeats).toBeCloseTo(2 + 1 / 6);

    expect(collectIndexedDrumHitsInWindow(swungSchedule, 4, 4)).toEqual([]);
  });

  it("applies 16th and 8th swing accurately", () => {
    expect(applySwingToBeat(0.25, 0, "16th")).toBe(0.25);
    expect(applySwingToBeat(0.25, 1, "16th")).toBeCloseTo(0.25 + 1 / 12);
    expect(applySwingToBeat(0.0, 1, "16th")).toBe(0);
    expect(applySwingToBeat(0.5, 1, "8th")).toBeCloseTo(0.5 + 1 / 6);

    const swungTrack = makeTrack({
      notes: [{ midi: 60, pitch: "C4", start_beat: 0.25, duration_beats: 0.5, velocity: 80 }],
    });
    const events = collectIndexedEventsInWindow(
      compileTrackSchedule([swungTrack], 1.0, "16th"),
      0.3,
      0.4,
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.offsetBeats).toBeCloseTo(0.25 + 1 / 12 - 0.3);
  });

  it("handles exact boundary hits, zero/negative spans, and multi-cycle stalls accurately", () => {
    const sortNotes = (items: ReturnType<typeof collectIndexedEventsInWindow>) =>
      [...items].sort(
        (a, b) =>
          a.offsetBeats - b.offsetBeats ||
          a.trackId.localeCompare(b.trackId) ||
          a.note.midi - b.note.midi ||
          a.note.start_beat - b.note.start_beat,
      );

    const track4 = makeTrack({
      id: "t4",
      bars: 4,
      notes: [
        { midi: 60, pitch: "C4", start_beat: 0, duration_beats: 0.5, velocity: 90 },
        { midi: 64, pitch: "E4", start_beat: 0.5, duration_beats: 0.5, velocity: 80 },
        { midi: 67, pitch: "G4", start_beat: 16.0, duration_beats: 0.5, velocity: 88 }, // ignored out-of-range
      ],
    });
    const track8 = makeTrack({
      id: "t8",
      bars: 8,
      notes: [{ midi: 48, pitch: "C3", start_beat: 0, duration_beats: 1, velocity: 92 }],
    });

    const compiled = compileTrackSchedule([track4, track8], 0, "16th", 32);
    // [start, end): beat 0 included, beat 0.5 excluded at [0, 0.5)
    expect(
      sortNotes(collectIndexedEventsInWindow(compiled, 0, 0.5)).map((e) => [
        e.trackId,
        e.note.midi,
        e.offsetBeats,
      ]),
    ).toEqual([
      ["t4", 60, 0],
      ["t8", 48, 0],
    ]);

    // Zero/negative spans emit nothing
    expect(collectIndexedEventsInWindow(compiled, 4, 4)).toEqual([]);
    expect(collectIndexedEventsInWindow(compiled, 5, 4)).toEqual([]);

    // Huge stall across [0, 40): t4 (16b) wraps at 0, 16, 32 (beat 0*3 + beat 0.5*3 = 6);
    // t8 (32b) fires at 0 and 32 (2). Total = 8 events.
    const stallEvents = sortNotes(collectIndexedEventsInWindow(compiled, 0, 40));
    expect(stallEvents.map((e) => [e.trackId, e.note.midi, e.offsetBeats])).toEqual([
      ["t4", 60, 0],
      ["t8", 48, 0],
      ["t4", 64, 0.5],
      ["t4", 60, 16],
      ["t4", 64, 16.5],
      ["t4", 60, 32],
      ["t8", 48, 32],
      ["t4", 64, 32.5],
    ]);

    const pattern = {
      bars: 4 as const,
      hits: [
        { voice: "kick", beat: -1, velocity: 0.9 },
        { voice: "kick", beat: 0, velocity: 0.9 },
        { voice: "snare", beat: 15.9, velocity: 0.85, pan: 0.1, rate: 1.02 },
        { voice: "crash", beat: 16, velocity: 0.9 },
      ],
    };
    const drumSchedule = compileDrumSchedule(pattern, 0, "16th");
    expect(collectIndexedDrumHitsInWindow(drumSchedule, 3, 3)).toEqual([]);
    const stallDrums = collectIndexedDrumHitsInWindow(drumSchedule, 2, 24);
    expect(stallDrums.map((h) => [h.voice, Number(h.offsetBeats.toFixed(4))])).toEqual([
      ["snare", 13.9],
      ["kick", 14],
    ]);
  });

  it("matches backend groove.py MD5 deterministic units and applies humanize timing/velocity offsets", () => {
    // Exact reference values from backend/src/bar1_backend/groove.py:_deterministic_unit
    expect(deterministicGrooveUnit("t1", 0, "time")).toBeCloseTo(0.9501678375295213, 12);
    expect(deterministicGrooveUnit("t1", 0, "vel")).toBeCloseTo(0.8066328893446517, 12);
    expect(deterministicGrooveUnit("t1", 1, "time")).toBeCloseTo(0.08745486572731975, 12);
    expect(deterministicGrooveUnit("track-abc-123", 42, "vel")).toBeCloseTo(-0.23599473537690696, 12);

    const track = makeTrack({
      id: "t1",
      bars: 4,
      notes: [
        { midi: 60, pitch: "C4", start_beat: 0.0, duration_beats: 1.0, velocity: 80 },
        { midi: 64, pitch: "E4", start_beat: 2.0, duration_beats: 1.0, velocity: 125 },
        { midi: 67, pitch: "G4", start_beat: 15.9, duration_beats: 0.5, velocity: 2 },
      ],
    });

    const dry = compileTrackSchedule([track], 0, "16th", 16, 0);
    const wetA = compileTrackSchedule([track], 0, "16th", 16, 0.04);
    const wetB = compileTrackSchedule([track], 0, "16th", 16, 0.04);

    const dryEvents = collectIndexedEventsInWindow(dry, 0, 16);
    const wetEventsA = collectIndexedEventsInWindow(wetA, 0, 16);
    const wetEventsB = collectIndexedEventsInWindow(wetB, 0, 16);

    // Deterministic across compilations
    expect(wetEventsA).toEqual(wetEventsB);

    // Note 0: beat = 0 + 0.9501678375 * 0.04 = 0.038, vel = 80 + round(0.8066328893 * 8) = 86
    expect(dryEvents[0]?.offsetBeats).toBe(0);
    expect(wetEventsA[0]?.offsetBeats).toBeCloseTo(0.038, 4);
    expect(wetEventsA[0]?.note.velocity).toBe(86);

    // Note 1: beat = 2 + 0.0874548657 * 0.04 = 2.0035, velocity clamped <= 127
    expect(wetEventsA[1]?.offsetBeats).toBeCloseTo(2.0035, 4);
    expect(wetEventsA[1]?.note.velocity).toBeGreaterThanOrEqual(1);
    expect(wetEventsA[1]?.note.velocity).toBeLessThanOrEqual(127);

    // Note 2 near loop end: start beat clamped <= 16 - 0.0625 and duration fits inside trackBeats
    const last = wetEventsA[2]!;
    expect(last.note.start_beat).toBeLessThanOrEqual(16 - 0.0625);
    expect(last.note.start_beat + last.note.duration_beats).toBeLessThanOrEqual(16 + 1e-6);
    expect(last.note.velocity).toBeGreaterThanOrEqual(1);
  });
});
