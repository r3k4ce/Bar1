import type { LoopBars, NoteEvent, SwingGrid, TrackData } from "../types/music";
import type { DrumPattern, ScheduledDrumHit } from "./drums/types";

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
  volume: number;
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
  volume: number;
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

export function isTrackAudible(track: TrackData, hasSolo: boolean): boolean {
  const audible = hasSolo ? track.solo : !track.muted;
  return audible && track.volume > 0;
}

export function getAudibleTrackIds(tracks: readonly TrackData[]): Set<string> {
  const hasSolo = tracks.some((item) => item.solo);
  const audibleIds = new Set<string>();
  for (const track of tracks) {
    if (isTrackAudible(track, hasSolo)) {
      audibleIds.add(track.id);
    }
  }
  return audibleIds;
}

export function compileTrackSchedule(
  tracks: readonly TrackData[],
  swing = 0,
  swingGrid: SwingGrid = "16th",
  loopBeats = LOOP_BEATS,
): IndexedTrackSchedule {
  const hasSolo = tracks.some((item) => item.solo);
  const byCycleBeats = new Map<number, IndexedTrackNote[]>();

  for (const track of tracks) {
    if (!isTrackAudible(track, hasSolo)) {
      continue;
    }
    const trackBeats = resolveTrackCycleBeats(track, loopBeats);
    let bucket = byCycleBeats.get(trackBeats);
    if (!bucket) {
      bucket = [];
      byCycleBeats.set(trackBeats, bucket);
    }
    for (const note of track.notes) {
      if (note.start_beat >= trackBeats) {
        continue;
      }
      const swungBeat = wrapBeat(applySwingToBeat(note.start_beat, swing, swingGrid), trackBeats);
      bucket.push({
        trackId: track.id,
        instrumentId: track.instrument_id,
        volume: track.volume,
        note,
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
        volume: item.volume,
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
