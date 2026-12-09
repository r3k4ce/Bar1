import type { DrumVariation } from "../../types/music";

export type { DrumVariation };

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

export type DrumVoiceGroup = "kick" | "snare" | "hats" | "perc";

export interface DrumAdsrEnvelope {
  attackMs: number;
  holdMs: number;
  decayMs: number;
  sustainLevel: number;
  releaseMs: number;
  /** Extra attack softening (ms) applied at very low velocities (ghost notes). */
  velocityAttackBoostMs?: number;
  /** Decay multiplier at velocity=0 (e.g. 0.55 means soft hits are tighter/shorter). */
  velocityDecayMinScale?: number;
}

export interface VoiceGroupMix {
  gainDb: number;
  hpfHz?: number;
  lpfHz?: number;
  eqBell?: { freqHz: number; q: number; gainDb: number };
  reverbSend: number;
  dubSend?: number;
  adsr: DrumAdsrEnvelope;
  /** If set, soft hits lower per-hit LPF smoothly down toward this cutoff (Hz). */
  velocityLpfMinHz?: number;
  /** Subtle micro-pitch jitter (+/- cents) for organic non-tonal voices; 0 for kicks/tonal. */
  pitchJitterCents?: number;
}

export interface GenreReverbSpec {
  durationSec: number;
  decayPower: number;
  preDelaySec: number;
  hpfHz: number;
  lpfStartHz: number;
  lpfEndHz: number;
  wetGain: number;
  gated?: { plateauSec: number; gateDropSec: number };
}

interface GenreBusSpec {
  compThresholdDb: number;
  compKneeDb: number;
  compRatio: number;
  compAttackSec: number;
  compReleaseSec: number;
  saturationDrive: number;
  busLpfHz?: number;
  outputGainDb: number;
}

export interface GenreDrumMixProfile {
  id: string;
  groups: Record<DrumVoiceGroup, VoiceGroupMix>;
  /** Optional voice-specific ADSR overrides (e.g. open_hat, ride, crash, cymbal_swell, orch_boom). */
  voiceAdsrOverrides?: Record<string, DrumAdsrEnvelope>;
  reverb: GenreReverbSpec;
  dubDelay?: { sendGain: number; feedback: number; lpfHz: number; hpfHz: number };
  bus: GenreBusSpec;
}
