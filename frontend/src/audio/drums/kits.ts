import type { DrumKitId } from "./types";

export interface DrumKitDefinition {
  id: DrumKitId;
  label: string;
  voices: readonly string[];
  defaultPan: Record<string, number>;
  chokeTargets: Record<string, readonly string[]>;
}

export const DRUM_KITS: Record<DrumKitId, DrumKitDefinition> = {
  tr909: {
    id: "tr909",
    label: "TR-909 Club Kit",
    voices: ["kick", "snare", "clap", "closed_hat", "open_hat", "ride", "crash", "rim"],
    defaultPan: {
      kick: 0,
      snare: 0,
      clap: 0.05,
      closed_hat: 0.16,
      open_hat: 0.22,
      ride: 0.28,
      crash: -0.25,
      rim: -0.18,
    },
    chokeTargets: {
      closed_hat: ["open_hat"],
    },
  },
  tr808: {
    id: "tr808",
    label: "TR-808 Bass Kit",
    voices: ["kick", "snare", "clap", "closed_hat", "open_hat", "rim", "cowbell", "perc"],
    defaultPan: {
      kick: 0,
      snare: 0,
      clap: 0.06,
      closed_hat: 0.18,
      open_hat: 0.24,
      rim: -0.2,
      cowbell: 0.3,
      perc: -0.28,
    },
    chokeTargets: {
      closed_hat: ["open_hat"],
    },
  },
  linndrum: {
    id: "linndrum",
    label: "LinnDrum 80s Kit",
    voices: ["kick", "snare", "clap", "closed_hat", "open_hat", "tom_hi", "tom_lo", "crash", "tambourine"],
    defaultPan: {
      kick: 0,
      snare: 0,
      clap: 0.08,
      closed_hat: 0.2,
      open_hat: 0.24,
      tom_hi: -0.25,
      tom_lo: 0.28,
      crash: -0.3,
      tambourine: 0.34,
    },
    chokeTargets: {
      closed_hat: ["open_hat"],
    },
  },
  acoustic_studio: {
    id: "acoustic_studio",
    label: "Acoustic Studio Kit",
    voices: [
      "kick",
      "snare",
      "rim",
      "closed_hat",
      "open_hat",
      "pedal_hat",
      "ride",
      "crash",
      "tom_hi",
      "tom_lo",
    ],
    defaultPan: {
      kick: 0,
      snare: -0.05,
      rim: -0.08,
      closed_hat: 0.22,
      open_hat: 0.24,
      pedal_hat: 0.2,
      ride: -0.26,
      crash: 0.3,
      tom_hi: -0.22,
      tom_lo: 0.26,
    },
    chokeTargets: {
      closed_hat: ["open_hat"],
      pedal_hat: ["open_hat"],
    },
  },
  jazz_brush: {
    id: "jazz_brush",
    label: "Jazz Brush & Bossa Kit",
    voices: [
      "kick",
      "snare",
      "brush_tap",
      "brush_swish",
      "rim",
      "ride",
      "ride_bell",
      "pedal_hat",
      "closed_hat",
    ],
    defaultPan: {
      kick: 0,
      snare: -0.06,
      brush_tap: -0.08,
      brush_swish: -0.04,
      rim: -0.1,
      ride: 0.26,
      ride_bell: 0.28,
      pedal_hat: -0.22,
      closed_hat: -0.2,
    },
    chokeTargets: {},
  },
  world_cinematic: {
    id: "world_cinematic",
    label: "Afro / Cinematic Percussion Kit",
    voices: [
      "kick",
      "snare",
      "rim",
      "shaker",
      "conga_hi",
      "conga_lo",
      "log_drum",
      "closed_hat",
      "orch_boom",
      "cymbal_swell",
    ],
    defaultPan: {
      kick: 0,
      snare: -0.05,
      rim: 0.14,
      shaker: 0.32,
      conga_hi: -0.28,
      conga_lo: 0.28,
      log_drum: 0,
      closed_hat: 0.22,
      orch_boom: 0,
      cymbal_swell: -0.18,
    },
    chokeTargets: {},
  },
};

export function getDrumSampleUrl(kitId: DrumKitId, voice: string): string {
  return `/drums/${kitId}/${voice}.wav`;
}
