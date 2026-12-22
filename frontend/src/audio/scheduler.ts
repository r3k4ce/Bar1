import type { LoopBars, NoteEvent, SwingGrid, TrackData } from "../types/music";
import { MIN_DURATION_BEATS, roundBeat } from "../music/quantize";
import type { DrumPattern, ScheduledDrumHit } from "./drums/types";

const MD5_SHIFTS = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9,
  14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
] as const;

const MD5_K = Array.from({ length: 64 }, (_, i) =>
  Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000),
);

function md5FirstWordBigEndian(input: string): number {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = (((bytes.length + 8) >> 6) + 1) << 6;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, bitLen >>> 0, true);
  view.setUint32(paddedLen - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  const words = new Uint32Array(16);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      words[i] = view.getUint32(offset + i * 4, true);
    }
    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;

    for (let i = 0; i < 64; i += 1) {
      let f: number;
      let g: number;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) % 16;
      }
      const sum = (a + f + MD5_K[i]! + words[g]!) >>> 0;
      const shift = MD5_SHIFTS[i]!;
      const rotated = ((sum << shift) | (sum >>> (32 - shift))) >>> 0;
      a = d;
      d = c;
      c = b;
      b = (b + rotated) >>> 0;
    }

    a0 = (a0 + a) >>> 0;
    b0 = (b0 + b) >>> 0;
    c0 = (c0 + c) >>> 0;
    d0 = (d0 + d) >>> 0;
  }

  const byte0 = a0 & 0xff;
  const byte1 = (a0 >>> 8) & 0xff;
  const byte2 = (a0 >>> 16) & 0xff;
  const byte3 = (a0 >>> 24) & 0xff;
  return (((byte0 << 24) | (byte1 << 16) | (byte2 << 8) | byte3) >>> 0);
}

/**
 * Return a deterministic float in [-1.0, 1.0] derived from trackSeed, note index, and channel,
 * matching backend/src/bar1_backend/groove.py:_deterministic_unit.
 */
export function deterministicGrooveUnit(
  trackSeed: string,
  index: number,
  channel: "time" | "vel",
): number {
  const raw = md5FirstWordBigEndian(`${trackSeed}:${index}:${channel}`);
  return raw / 0x7fffffff - 1.0;
}

export const DEFAULT_LOOP_BARS: LoopBars = 4;
const LOOP_BARS = 8;
export const BEATS_PER_BAR = 4;
export const LOOP_BEATS = LOOP_BARS * BEATS_PER_BAR;

export function barsToBeats(bars: LoopBars = DEFAULT_LOOP_BARS): number {
  return bars * BEATS_PER_BAR;
}

export function getMasterBars(
  tracks: readonly TrackData[],
  defaultBars: LoopBars = DEFAULT_LOOP_BARS,
): LoopBars {
  if (defaultBars === 8 || tracks.some((track) => track.bars === 8)) {
    return 8;
  }
  return 4;
}

interface ScheduledTrackNote {
  trackId: string;
  instrumentId: string;
  note: NoteEvent;
  /** Beat offset relative to windowStart (0.0 .. windowDurationBeats). */
  offsetBeats: number;
}

export function beatsToSeconds(beats: number, bpm: number): number {
  return (beats * 60) / bpm;
}

export function secondsToBeats(seconds: number, bpm: number): number {
  return (seconds * bpm) / 60;
}

export function wrapBeat(beat: number, loopBeats = LOOP_BEATS): number {
  const mod = beat % loopBeats;
  return mod < 0 ? mod + loopBeats : mod;
}

export function applySwingToBeat(beat: number, swing: number, swingGrid: SwingGrid): number {
  if (swing <= 0) {
    return beat;
  }
  if (swingGrid === "8th") {
    const frac = beat % 1.0;
    if (Math.abs(frac - 0.5) <= 0.05) {
      return beat + swing * (1 / 6);
    }
    return beat;
  }
  const frac = beat % 0.5;
  if (Math.abs(frac - 0.25) <= 0.04) {
    return beat + swing * (1 / 12);
  }
  return beat;
}

interface IndexedTrackNote {
  trackId: string;
  instrumentId: string;
  note: NoteEvent;
  swungBeat: number;
}

interface IndexedTrackBucket {
  cycleBeats: number;
  notes: IndexedTrackNote[];
}

export interface IndexedTrackSchedule {
  buckets: IndexedTrackBucket[];
}

interface IndexedDrumHit {
  hit: ScheduledDrumHit;
  swungBeat: number;
}

export interface IndexedDrumSchedule {
  cycleBeats: number;
  hits: IndexedDrumHit[];
}

function resolveTrackCycleBeats(track: TrackData, loopBeats: number): number {
  return track.bars === 4 || track.bars === 8 ? barsToBeats(track.bars) : loopBeats;
}

function lowerBoundSwungBeat<T extends { swungBeat: number }>(
  items: readonly T[],
  target: number,
): number {
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (items[mid]!.swungBeat < target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

function collectSortedCycleRange<T extends { swungBeat: number }, R>(
  items: readonly T[],
  cycleBeats: number,
  startWrapped: number,
  limitBeat: number,
  baseOffset: number,
  out: R[],
  mapItem: (item: T, offsetBeats: number) => R,
): void {
  const firstEnd = Math.min(cycleBeats, limitBeat);
  const startIdx = lowerBoundSwungBeat(items, startWrapped);
  for (let i = startIdx; i < items.length; i += 1) {
    const item = items[i]!;
    if (item.swungBeat >= firstEnd) {
      break;
    }
    out.push(mapItem(item, baseOffset + (item.swungBeat - startWrapped)));
  }

  if (limitBeat > cycleBeats) {
    const wrapEnd = limitBeat - cycleBeats;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i]!;
      if (item.swungBeat >= wrapEnd) {
        break;
      }
      out.push(mapItem(item, baseOffset + (cycleBeats - startWrapped + item.swungBeat)));
    }
  }
}

function collectFromSortedCycle<T extends { swungBeat: number }, R>(
  items: readonly T[],
  cycleBeats: number,
  windowStartBeat: number,
  windowEndBeat: number,
  out: R[],
  mapItem: (item: T, offsetBeats: number) => R,
): void {
  const span = windowEndBeat - windowStartBeat;
  if (span <= 0 || items.length === 0 || cycleBeats <= 0) {
    return;
  }
  const startWrapped = wrapBeat(windowStartBeat, cycleBeats);
  const fullCycles = Math.floor(span / cycleBeats);
  const remainder = span - fullCycles * cycleBeats;

  for (let cycle = 0; cycle < fullCycles; cycle += 1) {
    collectSortedCycleRange(
      items,
      cycleBeats,
      startWrapped,
      startWrapped + cycleBeats,
      cycle * cycleBeats,
      out,
      mapItem,
    );
  }

  if (remainder > 0) {
    collectSortedCycleRange(
      items,
      cycleBeats,
      startWrapped,
      startWrapped + remainder,
      fullCycles * cycleBeats,
      out,
      mapItem,
    );
  }
}

export function compileTrackSchedule(
  tracks: readonly TrackData[],
  swing = 0,
  swingGrid: SwingGrid = "16th",
  loopBeats = LOOP_BEATS,
  humanize = 0,
): IndexedTrackSchedule {
  const byCycleBeats = new Map<number, IndexedTrackNote[]>();

  for (const track of tracks) {
    const trackBeats = resolveTrackCycleBeats(track, loopBeats);
    let bucket = byCycleBeats.get(trackBeats);
    if (!bucket) {
      bucket = [];
      byCycleBeats.set(trackBeats, bucket);
    }
    const maxBeat = Math.max(0, trackBeats - MIN_DURATION_BEATS);
    for (let idx = 0; idx < track.notes.length; idx += 1) {
      const note = track.notes[idx]!;
      if (note.start_beat >= trackBeats) {
        continue;
      }
      let beat = applySwingToBeat(note.start_beat, swing, swingGrid);
      let scheduledNote = note;
      let swungBeat: number;

      if (humanize > 0) {
        beat += deterministicGrooveUnit(track.id, idx, "time") * humanize;
        const clampedBeat = roundBeat(Math.max(0, Math.min(maxBeat, beat)));
        const maxDur = trackBeats - clampedBeat;
        const clampedDur = roundBeat(
          Math.max(MIN_DURATION_BEATS, Math.min(note.duration_beats, maxDur)),
        );
        const velDelta = Math.round(deterministicGrooveUnit(track.id, idx, "vel") * (humanize * 200));
        const velocity = Math.max(1, Math.min(127, note.velocity + velDelta));
        swungBeat = wrapBeat(clampedBeat, trackBeats);
        scheduledNote = {
          ...note,
          start_beat: clampedBeat,
          duration_beats: clampedDur,
          velocity,
        };
      } else {
        swungBeat = wrapBeat(beat, trackBeats);
      }

      bucket.push({
        trackId: track.id,
        instrumentId: track.instrument_id,
        note: scheduledNote,
        swungBeat,
      });
    }
  }

  const buckets: IndexedTrackBucket[] = [];
  for (const [cycleBeats, notes] of byCycleBeats.entries()) {
    if (notes.length === 0) {
      continue;
    }
    notes.sort((a, b) => a.swungBeat - b.swungBeat);
    buckets.push({ cycleBeats, notes });
  }
  return { buckets };
}

export function collectIndexedEventsInWindow(
  schedule: IndexedTrackSchedule,
  windowStartBeat: number,
  windowEndBeat: number,
): ScheduledTrackNote[] {
  if (windowEndBeat <= windowStartBeat || schedule.buckets.length === 0) {
    return [];
  }
  const events: ScheduledTrackNote[] = [];
  for (const bucket of schedule.buckets) {
    collectFromSortedCycle(
      bucket.notes,
      bucket.cycleBeats,
      windowStartBeat,
      windowEndBeat,
      events,
      (item, offsetBeats) => ({
        trackId: item.trackId,
        instrumentId: item.instrumentId,
        note: item.note,
        offsetBeats,
      }),
    );
  }
  return events;
}

export function compileDrumSchedule(
  pattern: DrumPattern,
  swing = 0,
  swingGrid: SwingGrid = "16th",
  defaultPan: Record<string, number> = {},
): IndexedDrumSchedule {
  const cycleBeats = pattern.bars * BEATS_PER_BAR;
  const hits: IndexedDrumHit[] = [];

  for (const hit of pattern.hits) {
    if (hit.beat < 0 || hit.beat >= cycleBeats) {
      continue;
    }
    const swungBeat = wrapBeat(applySwingToBeat(hit.beat, swing, swingGrid), cycleBeats);
    hits.push({
      swungBeat,
      hit: {
        voice: hit.voice,
        velocity: hit.velocity,
        offsetBeats: 0,
        offsetMs: hit.offsetMs ?? 0,
        pan: hit.pan ?? defaultPan[hit.voice] ?? 0,
        rate: hit.rate ?? 1,
      },
    });
  }

  hits.sort((a, b) => a.swungBeat - b.swungBeat);
  return { cycleBeats, hits };
}

export function collectIndexedDrumHitsInWindow(
  schedule: IndexedDrumSchedule,
  windowStartBeat: number,
  windowEndBeat: number,
): ScheduledDrumHit[] {
  if (windowEndBeat <= windowStartBeat || schedule.hits.length === 0) {
    return [];
  }
  const scheduled: ScheduledDrumHit[] = [];
  collectFromSortedCycle(
    schedule.hits,
    schedule.cycleBeats,
    windowStartBeat,
    windowEndBeat,
    scheduled,
    (item, offsetBeats) => ({
      ...item.hit,
      offsetBeats,
    }),
  );
  return scheduled;
}

export function formatBarBeat(beat: number, loopBeats = LOOP_BEATS): string {
  const wrapped = wrapBeat(beat, loopBeats);
  const bar = Math.floor(wrapped / BEATS_PER_BAR) + 1;
  const beatInBar = Math.floor(wrapped % BEATS_PER_BAR) + 1;
  return `Bar ${bar} · Beat ${beatInBar}`;
}
