import { screen } from "@testing-library/react";
import { vi } from "vitest";
import * as client from "../api/client";
import type { TrackData, TrackGenerationResponse } from "../types/music";
import { DEFAULT_USAGE, MOCK_CONFIG, makeTrack } from "./fixtures";

export const GENERATED_TRACK: TrackData = makeTrack({
  id: "track-1",
  name: "Warm Rhodes",
  instrument_id: "electric_piano_1",
  prompt: "lush chords",
  musical_summary: "Am9 to Fmaj7 progression",
  notes: [
    { midi: 57, pitch: "A3", start_beat: 0, duration_beats: 2, velocity: 82 },
    { midi: 60, pitch: "C4", start_beat: 2, duration_beats: 2, velocity: 78 },
  ],
  bars: 4,
  muted: false,
  solo: false,
  volume: 0.8,
});

export const SECOND_TRACK: TrackData = makeTrack({
  id: "track-2",
  name: "Finger Bass",
  instrument_id: "electric_bass_finger",
  prompt: "fingerstyle bassline",
  musical_summary: "Root-fifth pocket",
  notes: [
    { midi: 36, pitch: "C2", start_beat: 0, duration_beats: 1, velocity: 104 },
    { midi: 43, pitch: "G2", start_beat: 1, duration_beats: 0.5, velocity: 98 },
    { midi: 36, pitch: "C2", start_beat: 1.5, duration_beats: 0.5, velocity: 92 },
  ],
  bars: 4,
  muted: false,
  solo: false,
  volume: 0.7,
});

export function makeResponse(track: TrackData): TrackGenerationResponse {
  return { track, usage: DEFAULT_USAGE };
}

export function generate(track: TrackData) {
  return vi.spyOn(client, "generateTrack").mockResolvedValueOnce(makeResponse(track));
}

export function rowFor(name: string) {
  return screen.getByLabelText(`Select ${name}`);
}

export function setupDefaultAppSpies() {
  vi.clearAllMocks();
  vi.spyOn(client, "fetchConfig").mockResolvedValue(MOCK_CONFIG);
  vi.spyOn(client, "listArrangements").mockResolvedValue([]);
  vi.spyOn(client, "generateStarterGroove").mockResolvedValue({
    genre_id: "lofi_neosoul",
    chords: [],
    tracks: [],
    drum_variation: "A",
    starter_label: "Starter",
    usage: DEFAULT_USAGE,
  });
}
