import type { LoopBars, NoteEvent, SwingGrid, TrackData } from "../types/music";
import type { DrumPattern, ScheduledDrumHit } from "./drums/types";

export const DEFAULT_LOOP_BARS: LoopBars = 4;
export const LOOP_BARS = 8;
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

export interface ScheduledTrackNote {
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

export function isTrackAudible(track: TrackData, allTracks: TrackData[]): boolean {
  const hasSolo = allTracks.some((item) => item.solo);
  if (hasSolo) {
    return track.solo;
  }
  return !track.muted;
}

export function collectEventsInWindow(
  tracks: TrackData[],
  windowStartBeat: number,
  windowEndBeat: number,
  swing = 0,
  swingGrid: SwingGrid = "16th",
  loopBeats = LOOP_BEATS,
): ScheduledTrackNote[] {
  const span = windowEndBeat - windowStartBeat;
  if (span <= 0) {
    return [];
  }

  const events: ScheduledTrackNote[] = [];
  for (const track of tracks) {
    if (!isTrackAudible(track, tracks) || track.volume <= 0) {
      continue;
    }
    const trackBeats =
      track.bars === 4 || track.bars === 8 ? barsToBeats(track.bars) : loopBeats;
    const windowStartWrapped = wrapBeat(windowStartBeat, trackBeats);
    for (const note of track.notes) {
      if (note.start_beat >= trackBeats) {
        continue;
      }
      const swungBeat = applySwingToBeat(note.start_beat, swing, swingGrid);
      let delta = wrapBeat(swungBeat, trackBeats) - windowStartWrapped;
      if (delta < 0) {
        delta += trackBeats;
      }
      while (delta < span) {
        events.push({
          trackId: track.id,
          instrumentId: track.instrument_id,
          volume: track.volume,
          note,
          offsetBeats: delta,
        });
        delta += trackBeats;
      }
    }
  }
  return events;
}

export function collectDrumHitsInWindow(
  pattern: DrumPattern,
  windowStartBeat: number,
  windowEndBeat: number,
  swing = 0,
  swingGrid: SwingGrid = "16th",
  defaultPan: Record<string, number> = {},
): ScheduledDrumHit[] {
  const span = windowEndBeat - windowStartBeat;
  if (span <= 0) {
    return [];
  }

  const patternBeats = pattern.bars * BEATS_PER_BAR;
  const startWrapped = wrapBeat(windowStartBeat, patternBeats);
  const scheduled: ScheduledDrumHit[] = [];

  for (const hit of pattern.hits) {
    if (hit.beat < 0 || hit.beat >= patternBeats) {
      continue;
    }
    const swungBeat = applySwingToBeat(hit.beat, swing, swingGrid);
    let delta = wrapBeat(swungBeat, patternBeats) - startWrapped;
    if (delta < 0) {
      delta += patternBeats;
    }
    while (delta < span) {
      scheduled.push({
        voice: hit.voice,
        velocity: hit.velocity,
        offsetBeats: delta,
        offsetMs: hit.offsetMs ?? 0,
        pan: hit.pan ?? defaultPan[hit.voice] ?? 0,
        rate: hit.rate ?? 1,
      });
      delta += patternBeats;
    }
  }

  return scheduled;
}

export function formatBarBeat(beat: number, loopBeats = LOOP_BEATS): string {
  const wrapped = wrapBeat(beat, loopBeats);
  const bar = Math.floor(wrapped / BEATS_PER_BAR) + 1;
  const beatInBar = Math.floor(wrapped % BEATS_PER_BAR) + 1;
  return `Bar ${bar} · Beat ${beatInBar}`;
}
