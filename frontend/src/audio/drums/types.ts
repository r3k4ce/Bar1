export type DrumVariation = "A" | "B";

export type DrumKitId =
  | "tr909"
  | "tr808"
  | "linndrum"
  | "acoustic_studio"
  | "jazz_brush"
  | "world_cinematic";

export type DrumFxPreset =
  | "club_glue"
  | "synthwave_room"
  | "lofi_warm"
  | "acoustic_room"
  | "dub_delay"
  | "cinematic_hall";

export interface DrumHit {
  voice: string;
  /** Straight-grid beat within the 4-bar pattern [0, 16). */
  beat: number;
  /** Velocity in (0, 1]. */
  velocity: number;
  /** Deterministic micro-timing shift in milliseconds (added at audio schedule time). */
  offsetMs?: number;
  /** Stereo pan override in [-1, 1]. */
  pan?: number;
  /** Playback rate multiplier (e.g. pitched 808 perc / log drum). */
  rate?: number;
}

export interface DrumPattern {
  bars: 4;
  hits: readonly DrumHit[];
}

export interface GenreDrumPreset {
  genreId: string;
  kitId: DrumKitId;
  fxPreset: DrumFxPreset;
  label: string;
  patterns: Record<DrumVariation, DrumPattern>;
}

export interface ScheduledDrumHit {
  voice: string;
  velocity: number;
  /** Beat offset relative to windowStart (0.0 .. windowDurationBeats). */
  offsetBeats: number;
  offsetMs: number;
  pan: number;
  rate: number;
}
