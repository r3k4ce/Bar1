import type { DrumHit, DrumPattern, GenreDrumPreset } from "./types";

function repeatBar(barHits: readonly DrumHit[], bars = 4): DrumHit[] {
  const out: DrumHit[] = [];
  for (let bar = 0; bar < bars; bar += 1) {
    const offset = bar * 4;
    for (const hit of barHits) {
      out.push({ ...hit, beat: hit.beat + offset });
    }
  }
  return out;
}

function twoBarCycle(twoBarHits: readonly DrumHit[]): DrumHit[] {
  const out: DrumHit[] = [];
  for (const shift of [0, 8]) {
    for (const hit of twoBarHits) {
      out.push({ ...hit, beat: hit.beat + shift });
    }
  }
  return out;
}

function buildPattern(hits: readonly DrumHit[]): DrumPattern {
  return {
    bars: 4,
    hits: [...hits].sort((a, b) => a.beat - b.beat),
  };
}

function replaceBar4(hits: readonly DrumHit[], bar4Hits: readonly DrumHit[]): DrumPattern {
  return buildPattern([
    ...hits.filter((h) => h.beat < 12),
    ...bar4Hits.map((h) => ({ ...h, beat: h.beat + 12 })),
  ]);
}

// 1. Classic Trance (TR-909, club glue)
const classicTranceA = replaceBar4(
  [
    { voice: "crash", beat: 0, velocity: 0.72 },
    ...repeatBar([
      { voice: "kick", beat: 0, velocity: 0.96 },
      { voice: "kick", beat: 1, velocity: 0.94 },
      { voice: "kick", beat: 2, velocity: 0.96 },
      { voice: "kick", beat: 3, velocity: 0.94 },
      { voice: "clap", beat: 1, velocity: 0.82 },
      { voice: "clap", beat: 3, velocity: 0.84 },
      { voice: "open_hat", beat: 0.5, velocity: 0.72 },
      { voice: "open_hat", beat: 1.5, velocity: 0.72 },
      { voice: "open_hat", beat: 2.5, velocity: 0.72 },
      { voice: "open_hat", beat: 3.5, velocity: 0.74 },
      { voice: "closed_hat", beat: 0.25, velocity: 0.42 },
      { voice: "closed_hat", beat: 0.75, velocity: 0.46 },
      { voice: "closed_hat", beat: 1.25, velocity: 0.42 },
      { voice: "closed_hat", beat: 1.75, velocity: 0.46 },
      { voice: "closed_hat", beat: 2.25, velocity: 0.42 },
      { voice: "closed_hat", beat: 2.75, velocity: 0.46 },
      { voice: "closed_hat", beat: 3.25, velocity: 0.42 },
      { voice: "closed_hat", beat: 3.75, velocity: 0.48 },
    ]),
  ],
  [
    { voice: "kick", beat: 0, velocity: 0.96 },
    { voice: "kick", beat: 1, velocity: 0.94 },
    { voice: "kick", beat: 2, velocity: 0.96 },
    { voice: "kick", beat: 3, velocity: 0.94 },
    { voice: "clap", beat: 1, velocity: 0.84 },
    { voice: "clap", beat: 3, velocity: 0.86 },
    { voice: "open_hat", beat: 0.5, velocity: 0.72 },
    { voice: "open_hat", beat: 1.5, velocity: 0.72 },
    { voice: "open_hat", beat: 2.5, velocity: 0.72 },
    { voice: "snare", beat: 3.25, velocity: 0.62 },
    { voice: "snare", beat: 3.5, velocity: 0.76 },
    { voice: "snare", beat: 3.75, velocity: 0.88 },
  ],
);

const classicTranceB = replaceBar4(
  [
    { voice: "crash", beat: 0, velocity: 0.78 },
    ...repeatBar([
      { voice: "kick", beat: 0, velocity: 0.98 },
      { voice: "kick", beat: 1, velocity: 0.95 },
      { voice: "kick", beat: 2, velocity: 0.98 },
      { voice: "kick", beat: 3, velocity: 0.95 },
      { voice: "clap", beat: 1, velocity: 0.86 },
      { voice: "snare", beat: 1, velocity: 0.55 },
      { voice: "clap", beat: 3, velocity: 0.88 },
      { voice: "snare", beat: 3, velocity: 0.58 },
      { voice: "open_hat", beat: 0.5, velocity: 0.76 },
      { voice: "open_hat", beat: 1.5, velocity: 0.76 },
      { voice: "open_hat", beat: 2.5, velocity: 0.76 },
      { voice: "open_hat", beat: 3.5, velocity: 0.78 },
      { voice: "closed_hat", beat: 0.25, velocity: 0.52 },
      { voice: "closed_hat", beat: 0.75, velocity: 0.56 },
      { voice: "closed_hat", beat: 1.25, velocity: 0.52 },
      { voice: "closed_hat", beat: 1.75, velocity: 0.56 },
      { voice: "closed_hat", beat: 2.25, velocity: 0.52 },
      { voice: "closed_hat", beat: 2.75, velocity: 0.56 },
      { voice: "closed_hat", beat: 3.25, velocity: 0.52 },
      { voice: "closed_hat", beat: 3.75, velocity: 0.58 },
      { voice: "ride", beat: 0, velocity: 0.58 },
      { voice: "ride", beat: 1, velocity: 0.54 },
      { voice: "ride", beat: 2, velocity: 0.58 },
      { voice: "ride", beat: 3, velocity: 0.54 },
    ]),
  ],
  [
    { voice: "kick", beat: 0, velocity: 0.98 },
    { voice: "kick", beat: 1, velocity: 0.95 },
    { voice: "kick", beat: 2, velocity: 0.98 },
    { voice: "kick", beat: 2.75, velocity: 0.75 },
    { voice: "clap", beat: 1, velocity: 0.88 },
    { voice: "snare", beat: 3, velocity: 0.82 },
    { voice: "snare", beat: 3.25, velocity: 0.72 },
    { voice: "snare", beat: 3.5, velocity: 0.86 },
    { voice: "snare", beat: 3.75, velocity: 0.94 },
    { voice: "clap", beat: 3.75, velocity: 0.86 },
  ],
);

// 2. Techno / Acid (TR-909, club glue)
const technoAcidA = replaceBar4(
  repeatBar([
    { voice: "kick", beat: 0, velocity: 1.0 },
    { voice: "kick", beat: 1, velocity: 0.98 },
    { voice: "kick", beat: 2, velocity: 1.0 },
    { voice: "kick", beat: 3, velocity: 0.98 },
    { voice: "open_hat", beat: 0.5, velocity: 0.76 },
    { voice: "open_hat", beat: 1.5, velocity: 0.76 },
    { voice: "open_hat", beat: 2.5, velocity: 0.76 },
    { voice: "open_hat", beat: 3.5, velocity: 0.78 },
    { voice: "closed_hat", beat: 0.25, velocity: 0.45 },
    { voice: "closed_hat", beat: 1.25, velocity: 0.45 },
    { voice: "closed_hat", beat: 2.25, velocity: 0.45 },
    { voice: "closed_hat", beat: 3.25, velocity: 0.45 },
    { voice: "rim", beat: 0.75, velocity: 0.62 },
    { voice: "rim", beat: 2.75, velocity: 0.66 },
  ]),
  [
    { voice: "kick", beat: 0, velocity: 1.0 },
    { voice: "kick", beat: 1, velocity: 0.98 },
    { voice: "kick", beat: 2, velocity: 1.0 },
    { voice: "kick", beat: 3.5, velocity: 0.92 },
    { voice: "open_hat", beat: 0.5, velocity: 0.76 },
    { voice: "open_hat", beat: 1.5, velocity: 0.76 },
    { voice: "rim", beat: 2.5, velocity: 0.74 },
    { voice: "rim", beat: 3.25, velocity: 0.76 },
    { voice: "snare", beat: 3.75, velocity: 0.82 },
  ],
);

const technoAcidB = replaceBar4(
  repeatBar([
    { voice: "kick", beat: 0, velocity: 1.0 },
    { voice: "kick", beat: 1, velocity: 0.98 },
    { voice: "kick", beat: 2, velocity: 1.0 },
    { voice: "kick", beat: 3, velocity: 0.98 },
    { voice: "clap", beat: 1, velocity: 0.84 },
    { voice: "clap", beat: 3, velocity: 0.84 },
    { voice: "open_hat", beat: 0.5, velocity: 0.78 },
    { voice: "open_hat", beat: 1.5, velocity: 0.78 },
    { voice: "open_hat", beat: 2.5, velocity: 0.78 },
    { voice: "open_hat", beat: 3.5, velocity: 0.8 },
    { voice: "ride", beat: 0.5, velocity: 0.62 },
    { voice: "ride", beat: 1.5, velocity: 0.62 },
    { voice: "ride", beat: 2.5, velocity: 0.62 },
    { voice: "ride", beat: 3.5, velocity: 0.62 },
    { voice: "rim", beat: 0.75, velocity: 0.68 },
    { voice: "rim", beat: 2.25, velocity: 0.58 },
    { voice: "rim", beat: 2.75, velocity: 0.7 },
  ]),
  [
    { voice: "kick", beat: 0, velocity: 1.0 },
    { voice: "kick", beat: 1, velocity: 0.98 },
    { voice: "snare", beat: 2.5, velocity: 0.72 },
    { voice: "snare", beat: 3, velocity: 0.84 },
    { voice: "snare", beat: 3.5, velocity: 0.9 },
    { voice: "clap", beat: 3.5, velocity: 0.84 },
    { voice: "kick", beat: 3.75, velocity: 0.88 },
  ],
);

// 3. Deep House (TR-909, club glue)
const deepHouseA = replaceBar4(
  twoBarCycle([
    // Bar 1
    { voice: "kick", beat: 0, velocity: 0.92 },
    { voice: "kick", beat: 1, velocity: 0.9 },
    { voice: "kick", beat: 2, velocity: 0.92 },
    { voice: "kick", beat: 3, velocity: 0.9 },
    { voice: "clap", beat: 1, velocity: 0.74 },
    { voice: "clap", beat: 3, velocity: 0.76 },
    { voice: "open_hat", beat: 0.5, velocity: 0.58 },
    { voice: "open_hat", beat: 1.5, velocity: 0.56 },
    { voice: "open_hat", beat: 2.5, velocity: 0.58 },
    { voice: "open_hat", beat: 3.5, velocity: 0.6 },
    { voice: "closed_hat", beat: 0.75, velocity: 0.42 },
    { voice: "closed_hat", beat: 1.75, velocity: 0.44 },
    { voice: "closed_hat", beat: 2.75, velocity: 0.42 },
    { voice: "closed_hat", beat: 3.75, velocity: 0.45 },
    { voice: "rim", beat: 1.75, velocity: 0.48 },
    // Bar 2
    { voice: "kick", beat: 4, velocity: 0.92 },
    { voice: "kick", beat: 5, velocity: 0.9 },
    { voice: "kick", beat: 6, velocity: 0.92 },
    { voice: "kick", beat: 7, velocity: 0.9 },
    { voice: "clap", beat: 5, velocity: 0.74 },
    { voice: "clap", beat: 7, velocity: 0.76 },
    { voice: "open_hat", beat: 4.5, velocity: 0.58 },
    { voice: "open_hat", beat: 5.5, velocity: 0.56 },
    { voice: "open_hat", beat: 6.5, velocity: 0.58 },
    { voice: "open_hat", beat: 7.5, velocity: 0.6 },
    { voice: "closed_hat", beat: 4.75, velocity: 0.42 },
    { voice: "closed_hat", beat: 5.75, velocity: 0.44 },
    { voice: "closed_hat", beat: 6.75, velocity: 0.42 },
    { voice: "closed_hat", beat: 7.75, velocity: 0.45 },
    { voice: "rim", beat: 7.5, velocity: 0.52 },
  ]),
  [
    { voice: "kick", beat: 0, velocity: 0.92 },
    { voice: "kick", beat: 1, velocity: 0.9 },
    { voice: "kick", beat: 2, velocity: 0.92 },
    { voice: "kick", beat: 3, velocity: 0.9 },
    { voice: "clap", beat: 1, velocity: 0.76 },
    { voice: "clap", beat: 3, velocity: 0.78 },
    { voice: "open_hat", beat: 0.5, velocity: 0.58 },
    { voice: "open_hat", beat: 1.5, velocity: 0.56 },
    { voice: "open_hat", beat: 2.5, velocity: 0.58 },
    { voice: "closed_hat", beat: 3.25, velocity: 0.48 },
    { voice: "closed_hat", beat: 3.5, velocity: 0.55 },
    { voice: "rim", beat: 3.75, velocity: 0.58 },
  ],
);

const deepHouseB = replaceBar4(
  repeatBar([
    { voice: "kick", beat: 0, velocity: 0.94 },
    { voice: "kick", beat: 1, velocity: 0.92 },
    { voice: "kick", beat: 2, velocity: 0.94 },
    { voice: "kick", beat: 3, velocity: 0.92 },
    { voice: "clap", beat: 1, velocity: 0.8 },
    { voice: "snare", beat: 1, velocity: 0.45 },
    { voice: "clap", beat: 3, velocity: 0.82 },
    { voice: "snare", beat: 3, velocity: 0.48 },
    { voice: "open_hat", beat: 0.5, velocity: 0.64 },
    { voice: "open_hat", beat: 1.5, velocity: 0.64 },
    { voice: "open_hat", beat: 2.5, velocity: 0.64 },
    { voice: "open_hat", beat: 3.5, velocity: 0.66 },
    { voice: "closed_hat", beat: 0.25, velocity: 0.45 },
    { voice: "closed_hat", beat: 0.75, velocity: 0.5 },
    { voice: "closed_hat", beat: 1.75, velocity: 0.5 },
    { voice: "closed_hat", beat: 2.75, velocity: 0.5 },
    { voice: "closed_hat", beat: 3.75, velocity: 0.54 },
    { voice: "ride", beat: 0.5, velocity: 0.48 },
    { voice: "ride", beat: 2.5, velocity: 0.48 },
    { voice: "rim", beat: 1.75, velocity: 0.56 },
  ]),
  [
    { voice: "kick", beat: 0, velocity: 0.94 },
    { voice: "kick", beat: 1, velocity: 0.92 },
    { voice: "kick", beat: 2, velocity: 0.94 },
    { voice: "kick", beat: 3.75, velocity: 0.78 },
    { voice: "clap", beat: 1, velocity: 0.82 },
    { voice: "clap", beat: 3, velocity: 0.84 },
    { voice: "snare", beat: 3.5, velocity: 0.7 },
    { voice: "rim", beat: 3.75, velocity: 0.62 },
  ],
);

// 4. Trap / Dark R&B (TR-808, club glue)
const trapA = buildPattern([
  // Bar 1
  { voice: "kick", beat: 0, velocity: 0.98 },
  { voice: "kick", beat: 1.5, velocity: 0.86 },
  { voice: "snare", beat: 2, velocity: 0.9 },
  { voice: "clap", beat: 2, velocity: 0.86 },
  { voice: "closed_hat", beat: 0, velocity: 0.7 },
  { voice: "closed_hat", beat: 0.5, velocity: 0.6 },
  { voice: "closed_hat", beat: 1, velocity: 0.7 },
  { voice: "closed_hat", beat: 1.5, velocity: 0.62 },
  { voice: "closed_hat", beat: 2, velocity: 0.72 },
  { voice: "closed_hat", beat: 2.5, velocity: 0.6 },
  { voice: "closed_hat", beat: 3, velocity: 0.7 },
  { voice: "open_hat", beat: 3.5, velocity: 0.66 },
  // Bar 2 (with 16th-triplet hat roll)
  { voice: "kick", beat: 4, velocity: 0.96 },
  { voice: "kick", beat: 6.75, velocity: 0.84 },
  { voice: "snare", beat: 6, velocity: 0.92 },
  { voice: "clap", beat: 6, velocity: 0.86 },
  { voice: "closed_hat", beat: 4, velocity: 0.7 },
  { voice: "closed_hat", beat: 4.5, velocity: 0.6 },
  { voice: "closed_hat", beat: 5, velocity: 0.7 },
  { voice: "closed_hat", beat: 5.5, velocity: 0.6 },
  { voice: "closed_hat", beat: 6, velocity: 0.7 },
  { voice: "closed_hat", beat: 6 + 1 / 6, velocity: 0.58 },
  { voice: "closed_hat", beat: 6 + 2 / 6, velocity: 0.64 },
  { voice: "closed_hat", beat: 6.5, velocity: 0.68 },
  { voice: "closed_hat", beat: 7, velocity: 0.7 },
  { voice: "closed_hat", beat: 7.5, velocity: 0.62 },
  // Bar 3
  { voice: "kick", beat: 8, velocity: 0.98 },
  { voice: "kick", beat: 9.5, velocity: 0.86 },
  { voice: "snare", beat: 10, velocity: 0.9 },
  { voice: "clap", beat: 10, velocity: 0.86 },
  { voice: "closed_hat", beat: 8, velocity: 0.72 },
  { voice: "closed_hat", beat: 8.5, velocity: 0.6 },
  { voice: "closed_hat", beat: 9, velocity: 0.7 },
  { voice: "closed_hat", beat: 9.5, velocity: 0.62 },
  { voice: "closed_hat", beat: 10, velocity: 0.7 },
  { voice: "closed_hat", beat: 10.5, velocity: 0.6 },
  { voice: "closed_hat", beat: 11, velocity: 0.72 },
  { voice: "open_hat", beat: 11.5, velocity: 0.66 },
  // Bar 4 (turnaround roll)
  { voice: "kick", beat: 12, velocity: 0.96 },
  { voice: "kick", beat: 14.75, velocity: 0.88 },
  { voice: "snare", beat: 14, velocity: 0.92 },
  { voice: "clap", beat: 14, velocity: 0.86 },
  { voice: "closed_hat", beat: 12, velocity: 0.7 },
  { voice: "closed_hat", beat: 12.5, velocity: 0.62 },
  { voice: "closed_hat", beat: 13, velocity: 0.7 },
  { voice: "closed_hat", beat: 13.5, velocity: 0.62 },
  { voice: "closed_hat", beat: 14, velocity: 0.7 },
  { voice: "closed_hat", beat: 14.5, velocity: 0.64 },
  { voice: "closed_hat", beat: 15, velocity: 0.72 },
  { voice: "closed_hat", beat: 15 + 1 / 6, velocity: 0.62 },
  { voice: "closed_hat", beat: 15 + 2 / 6, velocity: 0.66 },
  { voice: "closed_hat", beat: 15.5, velocity: 0.74 },
  { voice: "rim", beat: 15.75, velocity: 0.64 },
]);

const trapB = buildPattern([
  ...trapA.hits.filter((h) => h.beat < 12),
  { voice: "perc", beat: 3.25, velocity: 0.64, rate: 0.92 },
  { voice: "rim", beat: 5.75, velocity: 0.62 },
  { voice: "perc", beat: 7.5, velocity: 0.68, rate: 1.08 },
  { voice: "kick", beat: 11.75, velocity: 0.82 },
  // Bar 4 energetic bounce + triplet hi-hat fill
  { voice: "kick", beat: 12, velocity: 0.98 },
  { voice: "kick", beat: 13.5, velocity: 0.86 },
  { voice: "snare", beat: 14, velocity: 0.94 },
  { voice: "clap", beat: 14, velocity: 0.88 },
  { voice: "kick", beat: 14.75, velocity: 0.9 },
  { voice: "closed_hat", beat: 12, velocity: 0.72 },
  { voice: "closed_hat", beat: 12 + 1 / 6, velocity: 0.58 },
  { voice: "closed_hat", beat: 12 + 2 / 6, velocity: 0.64 },
  { voice: "closed_hat", beat: 12.5, velocity: 0.7 },
  { voice: "closed_hat", beat: 13, velocity: 0.72 },
  { voice: "closed_hat", beat: 13.5, velocity: 0.64 },
  { voice: "closed_hat", beat: 14, velocity: 0.72 },
  { voice: "closed_hat", beat: 14.5, velocity: 0.66 },
  { voice: "snare", beat: 15.25, velocity: 0.66 },
  { voice: "snare", beat: 15.5, velocity: 0.78 },
  { voice: "cowbell", beat: 15.75, velocity: 0.56 },
]);

// 5. UK Garage / 2-Step (TR-808, club glue)
const ukGarageA = replaceBar4(
  twoBarCycle([
    // Bar 1
    { voice: "kick", beat: 0, velocity: 0.96 },
    { voice: "kick", beat: 2.75, velocity: 0.9 },
    { voice: "snare", beat: 1, velocity: 0.86 },
    { voice: "rim", beat: 1, velocity: 0.72 },
    { voice: "snare", beat: 3, velocity: 0.88 },
    { voice: "rim", beat: 3, velocity: 0.74 },
    { voice: "closed_hat", beat: 0.5, velocity: 0.62 },
    { voice: "closed_hat", beat: 0.75, velocity: 0.5 },
    { voice: "open_hat", beat: 1.5, velocity: 0.68 },
    { voice: "closed_hat", beat: 1.75, velocity: 0.56 },
    { voice: "closed_hat", beat: 2.5, velocity: 0.62 },
    { voice: "closed_hat", beat: 3.25, velocity: 0.52 },
    { voice: "closed_hat", beat: 3.75, velocity: 0.6 },
    { voice: "perc", beat: 1.25, velocity: 0.58, rate: 1.15 },
    // Bar 2
    { voice: "kick", beat: 4, velocity: 0.96 },
    { voice: "kick", beat: 5.5, velocity: 0.84 },
    { voice: "kick", beat: 6.75, velocity: 0.88 },
    { voice: "snare", beat: 5, velocity: 0.86 },
    { voice: "snare", beat: 7, velocity: 0.88 },
    { voice: "closed_hat", beat: 4.5, velocity: 0.62 },
    { voice: "open_hat", beat: 5.5, velocity: 0.68 },
    { voice: "closed_hat", beat: 5.75, velocity: 0.56 },
    { voice: "closed_hat", beat: 6.5, velocity: 0.64 },
    { voice: "closed_hat", beat: 7.5, velocity: 0.66 },
    { voice: "perc", beat: 7.75, velocity: 0.6, rate: 0.94 },
  ]),
  [
    { voice: "kick", beat: 0, velocity: 0.96 },
    { voice: "kick", beat: 2.75, velocity: 0.9 },
    { voice: "snare", beat: 1, velocity: 0.86 },
    { voice: "snare", beat: 3, velocity: 0.88 },
    { voice: "rim", beat: 3.25, velocity: 0.7 },
    { voice: "snare", beat: 3.75, velocity: 0.74 },
    { voice: "closed_hat", beat: 0.5, velocity: 0.64 },
    { voice: "open_hat", beat: 1.5, velocity: 0.68 },
    { voice: "closed_hat", beat: 1.75, velocity: 0.56 },
    { voice: "closed_hat", beat: 2.5, velocity: 0.62 },
  ],
);

const ukGarageB = buildPattern([
  ...ukGarageA.hits.filter((h) => h.beat < 12),
  { voice: "snare", beat: 1.75, velocity: 0.46 },
  { voice: "snare", beat: 5.75, velocity: 0.48 },
  { voice: "perc", beat: 9.25, velocity: 0.64, rate: 1.18 },
  // Bar 4 fill
  { voice: "kick", beat: 12, velocity: 0.96 },
  { voice: "kick", beat: 13.5, velocity: 0.86 },
  { voice: "snare", beat: 13, velocity: 0.88 },
  { voice: "clap", beat: 13, velocity: 0.68 },
  { voice: "snare", beat: 15, velocity: 0.9 },
  { voice: "rim", beat: 15.25, velocity: 0.72 },
  { voice: "snare", beat: 15.5, velocity: 0.78 },
  { voice: "perc", beat: 15.75, velocity: 0.74, rate: 1.25 },
]);

// 6. Synthwave / Retrowave (LinnDrum, 80s gated room)
const synthwaveA = replaceBar4(
  [
    { voice: "crash", beat: 0, velocity: 0.76 },
    ...repeatBar([
      { voice: "kick", beat: 0, velocity: 0.96 },
      { voice: "kick", beat: 2, velocity: 0.94 },
      { voice: "kick", beat: 2.5, velocity: 0.78 },
      { voice: "snare", beat: 1, velocity: 0.92 },
      { voice: "clap", beat: 1, velocity: 0.62 },
      { voice: "snare", beat: 3, velocity: 0.94 },
      { voice: "clap", beat: 3, velocity: 0.64 },
      { voice: "closed_hat", beat: 0, velocity: 0.62 },
      { voice: "closed_hat", beat: 0.5, velocity: 0.68 },
      { voice: "closed_hat", beat: 1, velocity: 0.6 },
      { voice: "closed_hat", beat: 1.5, velocity: 0.68 },
      { voice: "closed_hat", beat: 2, velocity: 0.62 },
      { voice: "closed_hat", beat: 2.5, velocity: 0.68 },
      { voice: "closed_hat", beat: 3, velocity: 0.6 },
      { voice: "open_hat", beat: 3.5, velocity: 0.68 },
      { voice: "tambourine", beat: 1, velocity: 0.52 },
      { voice: "tambourine", beat: 3, velocity: 0.56 },
    ]),
  ],
  [
    { voice: "kick", beat: 0, velocity: 0.96 },
    { voice: "kick", beat: 2, velocity: 0.94 },
    { voice: "snare", beat: 1, velocity: 0.92 },
    { voice: "snare", beat: 3, velocity: 0.94 },
    { voice: "tom_hi", beat: 3.25, velocity: 0.8 },
    { voice: "tom_hi", beat: 3.5, velocity: 0.84 },
    { voice: "tom_lo", beat: 3.75, velocity: 0.9 },
  ],
);

const synthwaveB = replaceBar4(
  [
    { voice: "crash", beat: 0, velocity: 0.84 },
    { voice: "crash", beat: 8, velocity: 0.78 },
    ...repeatBar([
      { voice: "kick", beat: 0, velocity: 0.98 },
      { voice: "kick", beat: 0.5, velocity: 0.72 },
      { voice: "kick", beat: 2, velocity: 0.96 },
      { voice: "kick", beat: 2.5, velocity: 0.82 },
      { voice: "snare", beat: 1, velocity: 0.95 },
      { voice: "clap", beat: 1, velocity: 0.74 },
      { voice: "snare", beat: 3, velocity: 0.96 },
      { voice: "clap", beat: 3, velocity: 0.76 },
      { voice: "closed_hat", beat: 0, velocity: 0.68 },
      { voice: "closed_hat", beat: 0.5, velocity: 0.74 },
      { voice: "closed_hat", beat: 1, velocity: 0.66 },
      { voice: "closed_hat", beat: 1.5, velocity: 0.74 },
      { voice: "closed_hat", beat: 2, velocity: 0.68 },
      { voice: "closed_hat", beat: 2.5, velocity: 0.74 },
      { voice: "closed_hat", beat: 3, velocity: 0.66 },
      { voice: "open_hat", beat: 3.5, velocity: 0.74 },
      { voice: "tambourine", beat: 1, velocity: 0.62 },
      { voice: "tambourine", beat: 3, velocity: 0.66 },
    ]),
  ],
  [
    { voice: "kick", beat: 0, velocity: 0.98 },
    { voice: "snare", beat: 1, velocity: 0.95 },
    { voice: "kick", beat: 2, velocity: 0.96 },
    { voice: "snare", beat: 2.5, velocity: 0.88 },
    { voice: "tom_hi", beat: 2.75, velocity: 0.86 },
    { voice: "tom_hi", beat: 3, velocity: 0.9 },
    { voice: "tom_lo", beat: 3.25, velocity: 0.9 },
    { voice: "tom_lo", beat: 3.5, velocity: 0.94 },
    { voice: "kick", beat: 3.75, velocity: 0.9 },
    { voice: "clap", beat: 3.75, velocity: 0.82 },
  ],
);

// 7. Lo-Fi / Neo-Soul (Acoustic Studio, Lo-Fi warm FX, laid-back pocket)
const lofiA = replaceBar4(
  twoBarCycle([
    // Bar 1
    { voice: "kick", beat: 0, velocity: 0.9 },
    { voice: "kick", beat: 1.5, velocity: 0.78, offsetMs: 6 },
    { voice: "kick", beat: 2.25, velocity: 0.74, offsetMs: 8 },
    { voice: "snare", beat: 1, velocity: 0.78, offsetMs: 14 },
    { voice: "rim", beat: 1, velocity: 0.42, offsetMs: 14 },
    { voice: "snare", beat: 3, velocity: 0.82, offsetMs: 16 },
    { voice: "closed_hat", beat: 0, velocity: 0.62 },
    { voice: "closed_hat", beat: 0.5, velocity: 0.44, offsetMs: 6 },
    { voice: "closed_hat", beat: 1, velocity: 0.6 },
    { voice: "closed_hat", beat: 1.5, velocity: 0.46, offsetMs: 6 },
    { voice: "closed_hat", beat: 2, velocity: 0.62 },
    { voice: "closed_hat", beat: 2.5, velocity: 0.44, offsetMs: 6 },
    { voice: "closed_hat", beat: 3, velocity: 0.6 },
    { voice: "closed_hat", beat: 3.5, velocity: 0.48, offsetMs: 6 },
    // Bar 2
    { voice: "kick", beat: 4, velocity: 0.9 },
    { voice: "kick", beat: 5.5, velocity: 0.76, offsetMs: 6 },
    { voice: "snare", beat: 5, velocity: 0.8, offsetMs: 14 },
    { voice: "snare", beat: 6.75, velocity: 0.34, offsetMs: 12 },
    { voice: "snare", beat: 7, velocity: 0.82, offsetMs: 16 },
    { voice: "closed_hat", beat: 4, velocity: 0.62 },
    { voice: "closed_hat", beat: 4.5, velocity: 0.44, offsetMs: 6 },
    { voice: "closed_hat", beat: 5, velocity: 0.6 },
    { voice: "closed_hat", beat: 5.5, velocity: 0.46, offsetMs: 6 },
    { voice: "closed_hat", beat: 6, velocity: 0.62 },
    { voice: "closed_hat", beat: 6.5, velocity: 0.44, offsetMs: 6 },
    { voice: "closed_hat", beat: 7, velocity: 0.6 },
    { voice: "pedal_hat", beat: 7.5, velocity: 0.48 },
  ]),
  [
    { voice: "kick", beat: 0, velocity: 0.9 },
    { voice: "kick", beat: 1.5, velocity: 0.78, offsetMs: 6 },
    { voice: "snare", beat: 1, velocity: 0.8, offsetMs: 14 },
    { voice: "snare", beat: 3, velocity: 0.82, offsetMs: 16 },
    { voice: "closed_hat", beat: 0, velocity: 0.6 },
    { voice: "closed_hat", beat: 0.5, velocity: 0.44 },
    { voice: "closed_hat", beat: 1, velocity: 0.58 },
    { voice: "closed_hat", beat: 1.5, velocity: 0.44 },
    { voice: "closed_hat", beat: 2, velocity: 0.6 },
    { voice: "snare", beat: 3.5, velocity: 0.46, offsetMs: 12 },
    { voice: "rim", beat: 3.75, velocity: 0.54, offsetMs: 10 },
  ],
);

const lofiB = buildPattern([
  ...lofiA.hits.filter((h) => h.beat < 12 && !(h.beat === 7.5 && h.voice === "pedal_hat")),
  { voice: "rim", beat: 2.75, velocity: 0.45, offsetMs: 10 },
  { voice: "open_hat", beat: 7.5, velocity: 0.52 },
  // Bar 4 neo-soul tom turnaround
  { voice: "kick", beat: 12, velocity: 0.9 },
  { voice: "kick", beat: 13.75, velocity: 0.78, offsetMs: 6 },
  { voice: "snare", beat: 13, velocity: 0.82, offsetMs: 14 },
  { voice: "snare", beat: 15, velocity: 0.84, offsetMs: 15 },
  { voice: "closed_hat", beat: 12, velocity: 0.62 },
  { voice: "closed_hat", beat: 12.5, velocity: 0.46 },
  { voice: "closed_hat", beat: 13, velocity: 0.6 },
  { voice: "tom_hi", beat: 15.25, velocity: 0.56, offsetMs: 8 },
  { voice: "tom_lo", beat: 15.5, velocity: 0.64, offsetMs: 8 },
  { voice: "kick", beat: 15.75, velocity: 0.76, offsetMs: 6 },
]);

// 8. Funk (Acoustic Studio, dry room)
const funkA = replaceBar4(
  repeatBar([
    { voice: "kick", beat: 0, velocity: 0.96 },
    { voice: "kick", beat: 0.75, velocity: 0.72 },
    { voice: "kick", beat: 1.5, velocity: 0.86 },
    { voice: "kick", beat: 2.5, velocity: 0.84 },
    { voice: "snare", beat: 1, velocity: 0.9 },
    { voice: "snare", beat: 1.75, velocity: 0.32 },
    { voice: "snare", beat: 2.75, velocity: 0.3 },
    { voice: "snare", beat: 3, velocity: 0.92 },
    { voice: "snare", beat: 3.75, velocity: 0.34 },
    { voice: "closed_hat", beat: 0, velocity: 0.7 },
    { voice: "closed_hat", beat: 0.25, velocity: 0.44 },
    { voice: "closed_hat", beat: 0.5, velocity: 0.64 },
    { voice: "closed_hat", beat: 0.75, velocity: 0.44 },
    { voice: "closed_hat", beat: 1, velocity: 0.72 },
    { voice: "closed_hat", beat: 1.25, velocity: 0.44 },
    { voice: "closed_hat", beat: 1.5, velocity: 0.64 },
    { voice: "closed_hat", beat: 1.75, velocity: 0.46 },
    { voice: "closed_hat", beat: 2, velocity: 0.7 },
    { voice: "closed_hat", beat: 2.25, velocity: 0.44 },
    { voice: "closed_hat", beat: 2.5, velocity: 0.64 },
    { voice: "closed_hat", beat: 2.75, velocity: 0.44 },
    { voice: "closed_hat", beat: 3, velocity: 0.72 },
    { voice: "closed_hat", beat: 3.25, velocity: 0.44 },
    { voice: "open_hat", beat: 3.5, velocity: 0.68 },
  ]),
  [
    { voice: "kick", beat: 0, velocity: 0.96 },
    { voice: "kick", beat: 1.5, velocity: 0.86 },
    { voice: "snare", beat: 1, velocity: 0.9 },
    { voice: "snare", beat: 2.5, velocity: 0.74 },
    { voice: "snare", beat: 3, velocity: 0.92 },
    { voice: "snare", beat: 3.5, velocity: 0.78 },
    { voice: "snare", beat: 3.75, velocity: 0.86 },
    { voice: "closed_hat", beat: 0, velocity: 0.7 },
    { voice: "closed_hat", beat: 0.5, velocity: 0.62 },
    { voice: "closed_hat", beat: 1, velocity: 0.7 },
    { voice: "closed_hat", beat: 2, velocity: 0.7 },
  ],
);

const funkB = replaceBar4(
  [
    { voice: "crash", beat: 0, velocity: 0.74 },
    ...repeatBar([
      { voice: "kick", beat: 0, velocity: 0.98 },
      { voice: "kick", beat: 0.75, velocity: 0.76 },
      { voice: "kick", beat: 1.5, velocity: 0.88 },
      { voice: "kick", beat: 2.25, velocity: 0.72 },
      { voice: "kick", beat: 2.75, velocity: 0.84 },
      { voice: "snare", beat: 1, velocity: 0.94 },
      { voice: "snare", beat: 1.75, velocity: 0.4 },
      { voice: "snare", beat: 2.5, velocity: 0.48 },
      { voice: "snare", beat: 3, velocity: 0.95 },
      { voice: "snare", beat: 3.75, velocity: 0.44 },
      { voice: "ride", beat: 0, velocity: 0.64 },
      { voice: "ride", beat: 0.5, velocity: 0.52 },
      { voice: "ride", beat: 1, velocity: 0.64 },
      { voice: "ride", beat: 1.5, velocity: 0.52 },
      { voice: "ride", beat: 2, velocity: 0.64 },
      { voice: "ride", beat: 2.5, velocity: 0.52 },
      { voice: "ride", beat: 3, velocity: 0.64 },
      { voice: "open_hat", beat: 3.5, velocity: 0.68 },
    ]),
  ],
  [
    { voice: "kick", beat: 0, velocity: 0.98 },
    { voice: "snare", beat: 1, velocity: 0.94 },
    { voice: "snare", beat: 2.25, velocity: 0.76 },
    { voice: "tom_hi", beat: 2.75, velocity: 0.8 },
    { voice: "snare", beat: 3, velocity: 0.94 },
    { voice: "tom_hi", beat: 3.25, velocity: 0.76 },
    { voice: "tom_lo", beat: 3.5, velocity: 0.84 },
  ],
);

// 9. Reggae / Dub (Acoustic Studio, tempo-synced dub delay)
const reggaeA = replaceBar4(
  repeatBar([
    // Classic One-Drop on beat 2 (zero-indexed)
    { voice: "kick", beat: 2, velocity: 0.95 },
    { voice: "rim", beat: 2, velocity: 0.92 },
    { voice: "closed_hat", beat: 0, velocity: 0.52 },
    { voice: "closed_hat", beat: 0.5, velocity: 0.66 },
    { voice: "closed_hat", beat: 1, velocity: 0.5 },
    { voice: "closed_hat", beat: 1.5, velocity: 0.68 },
    { voice: "closed_hat", beat: 2, velocity: 0.52 },
    { voice: "closed_hat", beat: 2.5, velocity: 0.66 },
    { voice: "closed_hat", beat: 3, velocity: 0.5 },
    { voice: "closed_hat", beat: 3.5, velocity: 0.68 },
    { voice: "pedal_hat", beat: 1, velocity: 0.45 },
    { voice: "pedal_hat", beat: 3, velocity: 0.45 },
  ]),
  [
    { voice: "kick", beat: 2, velocity: 0.95 },
    { voice: "rim", beat: 2, velocity: 0.92 },
    { voice: "closed_hat", beat: 0.5, velocity: 0.66 },
    { voice: "closed_hat", beat: 1.5, velocity: 0.68 },
    { voice: "closed_hat", beat: 2.5, velocity: 0.66 },
    { voice: "snare", beat: 3.25, velocity: 0.74 },
    { voice: "rim", beat: 3.75, velocity: 0.84 },
  ],
);

const reggaeB = replaceBar4(
  repeatBar([
    // Steppers driving kick + heavy dub snare echo
    { voice: "kick", beat: 0, velocity: 0.9 },
    { voice: "kick", beat: 1, velocity: 0.84 },
    { voice: "kick", beat: 2, velocity: 0.96 },
    { voice: "kick", beat: 3, velocity: 0.86 },
    { voice: "rim", beat: 2, velocity: 0.94 },
    { voice: "snare", beat: 3.5, velocity: 0.72 },
    { voice: "closed_hat", beat: 0.5, velocity: 0.7 },
    { voice: "closed_hat", beat: 1.5, velocity: 0.72 },
    { voice: "closed_hat", beat: 2.5, velocity: 0.7 },
    { voice: "closed_hat", beat: 3.5, velocity: 0.72 },
  ]),
  [
    { voice: "kick", beat: 0, velocity: 0.92 },
    { voice: "kick", beat: 1, velocity: 0.84 },
    { voice: "kick", beat: 2, velocity: 0.96 },
    { voice: "rim", beat: 2, velocity: 0.92 },
    { voice: "tom_hi", beat: 2.75, velocity: 0.72 },
    { voice: "tom_lo", beat: 3.25, velocity: 0.78 },
    { voice: "snare", beat: 3.5, velocity: 0.86 },
  ],
);

// 10. Jazz / Swing (Jazz Brush Kit, acoustic room)
const jazzA = replaceBar4(
  repeatBar([
    // Classic spang-a-lang ride (8th offbeats at 1.5 & 3.5 follow global 8th swing!)
    { voice: "ride", beat: 0, velocity: 0.76 },
    { voice: "ride", beat: 1, velocity: 0.82 },
    { voice: "ride", beat: 1.5, velocity: 0.58 },
    { voice: "ride", beat: 2, velocity: 0.76 },
    { voice: "ride", beat: 3, velocity: 0.82 },
    { voice: "ride", beat: 3.5, velocity: 0.58 },
    { voice: "pedal_hat", beat: 1, velocity: 0.72 },
    { voice: "pedal_hat", beat: 3, velocity: 0.72 },
    // Feather kick + light brush chatter
    { voice: "kick", beat: 0, velocity: 0.42 },
    { voice: "kick", beat: 2, velocity: 0.38 },
    { voice: "brush_tap", beat: 1.5, velocity: 0.42 },
    { voice: "brush_tap", beat: 2.5, velocity: 0.36 },
  ]),
  [
    { voice: "ride", beat: 0, velocity: 0.76 },
    { voice: "ride", beat: 1, velocity: 0.82 },
    { voice: "ride", beat: 1.5, velocity: 0.58 },
    { voice: "ride", beat: 2, velocity: 0.76 },
    { voice: "pedal_hat", beat: 1, velocity: 0.72 },
    { voice: "pedal_hat", beat: 3, velocity: 0.72 },
    { voice: "snare", beat: 3, velocity: 0.56 },
    { voice: "snare", beat: 3 + 2 / 3, velocity: 0.64 },
    { voice: "kick", beat: 3 + 2 / 3, velocity: 0.62 },
  ],
);

const jazzB = replaceBar4(
  repeatBar([
    { voice: "ride", beat: 0, velocity: 0.78 },
    { voice: "ride_bell", beat: 1, velocity: 0.68 },
    { voice: "ride", beat: 1.5, velocity: 0.64 },
    { voice: "ride", beat: 2, velocity: 0.78 },
    { voice: "ride_bell", beat: 3, velocity: 0.7 },
    { voice: "ride", beat: 3.5, velocity: 0.64 },
    { voice: "pedal_hat", beat: 1, velocity: 0.76 },
    { voice: "pedal_hat", beat: 3, velocity: 0.76 },
    { voice: "kick", beat: 0, velocity: 0.46 },
    { voice: "kick", beat: 2, velocity: 0.42 },
    { voice: "brush_swish", beat: 0.5, velocity: 0.56 },
    { voice: "brush_tap", beat: 1.5, velocity: 0.52 },
    { voice: "brush_swish", beat: 2.5, velocity: 0.56 },
    { voice: "rim", beat: 3.5, velocity: 0.52 },
  ]),
  [
    { voice: "ride", beat: 0, velocity: 0.8 },
    { voice: "ride_bell", beat: 1, velocity: 0.7 },
    { voice: "pedal_hat", beat: 1, velocity: 0.76 },
    { voice: "snare", beat: 2, velocity: 0.62 },
    { voice: "snare", beat: 2 + 2 / 3, velocity: 0.68 },
    { voice: "snare", beat: 3, velocity: 0.74 },
    { voice: "kick", beat: 3 + 2 / 3, velocity: 0.76 },
  ],
);

// 11. Bossa Nova (Jazz Brush Kit, acoustic room)
const bossaNovaA = buildPattern(twoBarCycle([
  // Traditional 3-2 Bossa Nova clave + surdo kick + soft brushed 8th closed hats
  { voice: "kick", beat: 0, velocity: 0.84 },
  { voice: "kick", beat: 0.75, velocity: 0.68 },
  { voice: "kick", beat: 1, velocity: 0.78 },
  { voice: "kick", beat: 2, velocity: 0.82 },
  { voice: "kick", beat: 2.75, velocity: 0.68 },
  { voice: "kick", beat: 3, velocity: 0.78 },
  // Bar 1 (3-side)
  { voice: "rim", beat: 0, velocity: 0.76 },
  { voice: "rim", beat: 0.75, velocity: 0.74 },
  { voice: "rim", beat: 1.5, velocity: 0.74 },
  { voice: "rim", beat: 2.5, velocity: 0.74 },
  { voice: "rim", beat: 3.25, velocity: 0.72 },
  // Hats
  { voice: "closed_hat", beat: 0, velocity: 0.5 },
  { voice: "closed_hat", beat: 0.5, velocity: 0.42 },
  { voice: "closed_hat", beat: 1, velocity: 0.5 },
  { voice: "closed_hat", beat: 1.5, velocity: 0.42 },
  { voice: "closed_hat", beat: 2, velocity: 0.5 },
  { voice: "closed_hat", beat: 2.5, velocity: 0.42 },
  { voice: "closed_hat", beat: 3, velocity: 0.5 },
  { voice: "closed_hat", beat: 3.5, velocity: 0.42 },
  // Bar 2
  { voice: "kick", beat: 4, velocity: 0.84 },
  { voice: "kick", beat: 4.75, velocity: 0.68 },
  { voice: "kick", beat: 5, velocity: 0.78 },
  { voice: "kick", beat: 6, velocity: 0.82 },
  { voice: "kick", beat: 6.75, velocity: 0.68 },
  { voice: "kick", beat: 7, velocity: 0.78 },
  { voice: "rim", beat: 4, velocity: 0.74 },
  { voice: "rim", beat: 5, velocity: 0.76 },
  { voice: "rim", beat: 6.25, velocity: 0.72 },
  { voice: "rim", beat: 7, velocity: 0.76 },
  { voice: "closed_hat", beat: 4, velocity: 0.5 },
  { voice: "closed_hat", beat: 4.5, velocity: 0.42 },
  { voice: "closed_hat", beat: 5, velocity: 0.5 },
  { voice: "closed_hat", beat: 5.5, velocity: 0.42 },
  { voice: "closed_hat", beat: 6, velocity: 0.5 },
  { voice: "closed_hat", beat: 6.5, velocity: 0.42 },
  { voice: "closed_hat", beat: 7, velocity: 0.5 },
  { voice: "pedal_hat", beat: 7.5, velocity: 0.48 },
]));

const bossaNovaB = buildPattern([
  ...bossaNovaA.hits.filter((h) => h.beat < 12),
  { voice: "brush_swish", beat: 1, velocity: 0.48 },
  { voice: "ride", beat: 4, velocity: 0.46 },
  { voice: "brush_swish", beat: 5, velocity: 0.48 },
  { voice: "ride", beat: 6, velocity: 0.46 },
  { voice: "brush_swish", beat: 9, velocity: 0.48 },
  // Bar 4 subtle bossa turn
  { voice: "kick", beat: 12, velocity: 0.84 },
  { voice: "kick", beat: 14, velocity: 0.82 },
  { voice: "rim", beat: 12, velocity: 0.76 },
  { voice: "rim", beat: 13, velocity: 0.76 },
  { voice: "brush_tap", beat: 14.5, velocity: 0.52 },
  { voice: "brush_tap", beat: 15, velocity: 0.58 },
  { voice: "rim", beat: 15.5, velocity: 0.72 },
  { voice: "closed_hat", beat: 12.5, velocity: 0.44 },
  { voice: "closed_hat", beat: 13.5, velocity: 0.44 },
]);

// 12. Afrobeat / Amapiano (World Cinematic Kit, acoustic room)
const afrobeatA = replaceBar4(
  twoBarCycle([
    // Bar 1
    { voice: "kick", beat: 0, velocity: 0.94 },
    { voice: "kick", beat: 1.5, velocity: 0.82 },
    { voice: "kick", beat: 2.5, velocity: 0.86 },
    { voice: "rim", beat: 0.75, velocity: 0.74 },
    { voice: "rim", beat: 1.75, velocity: 0.7 },
    { voice: "rim", beat: 3, velocity: 0.78 },
    { voice: "shaker", beat: 0, velocity: 0.62 },
    { voice: "shaker", beat: 0.25, velocity: 0.42 },
    { voice: "shaker", beat: 0.5, velocity: 0.56 },
    { voice: "shaker", beat: 0.75, velocity: 0.44 },
    { voice: "shaker", beat: 1, velocity: 0.62 },
    { voice: "shaker", beat: 1.5, velocity: 0.58 },
    { voice: "shaker", beat: 2, velocity: 0.62 },
    { voice: "shaker", beat: 2.5, velocity: 0.58 },
    { voice: "shaker", beat: 3, velocity: 0.62 },
    { voice: "shaker", beat: 3.5, velocity: 0.58 },
    { voice: "conga_hi", beat: 1.25, velocity: 0.68 },
    { voice: "conga_lo", beat: 2.75, velocity: 0.72 },
    { voice: "log_drum", beat: 0, velocity: 0.74, rate: 1.0 },
    { voice: "log_drum", beat: 3.25, velocity: 0.78, rate: 0.89 },
    { voice: "log_drum", beat: 3.75, velocity: 0.72, rate: 1.12 },
    // Bar 2
    { voice: "kick", beat: 4, velocity: 0.94 },
    { voice: "kick", beat: 5.5, velocity: 0.82 },
    { voice: "kick", beat: 6.5, velocity: 0.86 },
    { voice: "rim", beat: 4.75, velocity: 0.74 },
    { voice: "rim", beat: 6, velocity: 0.76 },
    { voice: "shaker", beat: 4, velocity: 0.62 },
    { voice: "shaker", beat: 4.5, velocity: 0.58 },
    { voice: "shaker", beat: 5, velocity: 0.62 },
    { voice: "shaker", beat: 5.5, velocity: 0.58 },
    { voice: "shaker", beat: 6, velocity: 0.62 },
    { voice: "shaker", beat: 6.5, velocity: 0.58 },
    { voice: "shaker", beat: 7, velocity: 0.62 },
    { voice: "shaker", beat: 7.5, velocity: 0.58 },
    { voice: "conga_hi", beat: 5.25, velocity: 0.7 },
    { voice: "conga_lo", beat: 7.25, velocity: 0.74 },
    { voice: "log_drum", beat: 7.5, velocity: 0.78, rate: 1.0 },
  ]),
  [
    { voice: "kick", beat: 0, velocity: 0.94 },
    { voice: "kick", beat: 1.5, velocity: 0.82 },
    { voice: "rim", beat: 0.75, velocity: 0.74 },
    { voice: "shaker", beat: 0, velocity: 0.62 },
    { voice: "shaker", beat: 1, velocity: 0.62 },
    { voice: "shaker", beat: 2, velocity: 0.62 },
    { voice: "conga_hi", beat: 2.5, velocity: 0.74 },
    { voice: "conga_hi", beat: 3, velocity: 0.78 },
    { voice: "conga_lo", beat: 3.5, velocity: 0.84 },
    { voice: "log_drum", beat: 3.75, velocity: 0.82, rate: 0.89 },
  ],
);

const afrobeatB = buildPattern([
  ...afrobeatA.hits.filter((h) => h.beat < 12),
  { voice: "closed_hat", beat: 0.5, velocity: 0.48 },
  { voice: "closed_hat", beat: 2.5, velocity: 0.48 },
  { voice: "closed_hat", beat: 4.5, velocity: 0.48 },
  { voice: "closed_hat", beat: 6.5, velocity: 0.48 },
  { voice: "log_drum", beat: 6.75, velocity: 0.8, rate: 1.19 },
  // Bar 4 Amapiano log drum & snare roll
  { voice: "kick", beat: 12, velocity: 0.95 },
  { voice: "shaker", beat: 12.5, velocity: 0.64 },
  { voice: "log_drum", beat: 13, velocity: 0.82, rate: 1.0 },
  { voice: "log_drum", beat: 13.75, velocity: 0.78, rate: 1.12 },
  { voice: "log_drum", beat: 14.5, velocity: 0.84, rate: 0.89 },
  { voice: "snare", beat: 15, velocity: 0.74 },
  { voice: "conga_hi", beat: 15.25, velocity: 0.8 },
  { voice: "conga_lo", beat: 15.5, velocity: 0.84 },
  { voice: "snare", beat: 15.75, velocity: 0.86 },
]);

// 13. Cinematic / Ambient (World Cinematic Kit, cinematic hall)
const cinematicA = buildPattern([
  { voice: "orch_boom", beat: 0, velocity: 0.92 },
  { voice: "shaker", beat: 2, velocity: 0.36 },
  { voice: "conga_lo", beat: 3.5, velocity: 0.48 },
  { voice: "cymbal_swell", beat: 4, velocity: 0.58 },
  { voice: "rim", beat: 6, velocity: 0.45 },
  { voice: "orch_boom", beat: 8, velocity: 0.9 },
  { voice: "shaker", beat: 10, velocity: 0.36 },
  { voice: "conga_lo", beat: 11.5, velocity: 0.5 },
  { voice: "rim", beat: 14, velocity: 0.48 },
  { voice: "cymbal_swell", beat: 14, velocity: 0.64 },
]);

const cinematicB = buildPattern([
  { voice: "orch_boom", beat: 0, velocity: 0.96 },
  { voice: "conga_lo", beat: 1.5, velocity: 0.64 },
  { voice: "snare", beat: 2, velocity: 0.54 },
  { voice: "orch_boom", beat: 3.5, velocity: 0.78 },
  { voice: "cymbal_swell", beat: 4, velocity: 0.68 },
  { voice: "orch_boom", beat: 4, velocity: 0.94 },
  { voice: "conga_lo", beat: 5.5, velocity: 0.66 },
  { voice: "snare", beat: 6, velocity: 0.58 },
  { voice: "orch_boom", beat: 8, velocity: 0.96 },
  { voice: "conga_hi", beat: 9.5, velocity: 0.62 },
  { voice: "snare", beat: 10, velocity: 0.62 },
  { voice: "conga_lo", beat: 11.5, velocity: 0.68 },
  { voice: "orch_boom", beat: 12, velocity: 0.94 },
  { voice: "snare", beat: 14, velocity: 0.66 },
  { voice: "snare", beat: 14.5, velocity: 0.72 },
  { voice: "snare", beat: 15, velocity: 0.8 },
  { voice: "cymbal_swell", beat: 14, velocity: 0.76 },
  { voice: "orch_boom", beat: 15.5, velocity: 0.88 },
]);

// Neutral Auto fallback (Acoustic Studio, subtle room)
const autoA = replaceBar4(
  repeatBar([
    { voice: "kick", beat: 0, velocity: 0.9 },
    { voice: "kick", beat: 2, velocity: 0.86 },
    { voice: "snare", beat: 1, velocity: 0.82 },
    { voice: "snare", beat: 3, velocity: 0.84 },
    { voice: "closed_hat", beat: 0, velocity: 0.58 },
    { voice: "closed_hat", beat: 0.5, velocity: 0.46 },
    { voice: "closed_hat", beat: 1, velocity: 0.56 },
    { voice: "closed_hat", beat: 1.5, velocity: 0.46 },
    { voice: "closed_hat", beat: 2, velocity: 0.58 },
    { voice: "closed_hat", beat: 2.5, velocity: 0.46 },
    { voice: "closed_hat", beat: 3, velocity: 0.56 },
    { voice: "closed_hat", beat: 3.5, velocity: 0.48 },
  ]),
  [
    { voice: "kick", beat: 0, velocity: 0.9 },
    { voice: "kick", beat: 2, velocity: 0.86 },
    { voice: "snare", beat: 1, velocity: 0.82 },
    { voice: "snare", beat: 3, velocity: 0.84 },
    { voice: "open_hat", beat: 3.5, velocity: 0.6 },
    { voice: "snare", beat: 3.75, velocity: 0.52 },
  ],
);

const autoB = replaceBar4(
  repeatBar([
    { voice: "kick", beat: 0, velocity: 0.92 },
    { voice: "kick", beat: 1.5, velocity: 0.74 },
    { voice: "kick", beat: 2, velocity: 0.88 },
    { voice: "snare", beat: 1, velocity: 0.84 },
    { voice: "snare", beat: 3, velocity: 0.86 },
    { voice: "ride", beat: 0, velocity: 0.54 },
    { voice: "ride", beat: 0.5, velocity: 0.44 },
    { voice: "ride", beat: 1, velocity: 0.54 },
    { voice: "ride", beat: 1.5, velocity: 0.44 },
    { voice: "ride", beat: 2, velocity: 0.54 },
    { voice: "ride", beat: 2.5, velocity: 0.44 },
    { voice: "ride", beat: 3, velocity: 0.54 },
    { voice: "ride", beat: 3.5, velocity: 0.44 },
  ]),
  [
    { voice: "kick", beat: 0, velocity: 0.92 },
    { voice: "snare", beat: 1, velocity: 0.84 },
    { voice: "kick", beat: 2, velocity: 0.88 },
    { voice: "snare", beat: 3, velocity: 0.86 },
    { voice: "tom_hi", beat: 3.25, velocity: 0.68 },
    { voice: "tom_lo", beat: 3.5, velocity: 0.74 },
    { voice: "kick", beat: 3.75, velocity: 0.78 },
  ],
);

export const GENRE_DRUM_PRESETS: Record<string, GenreDrumPreset> = {
  auto: {
    genreId: "auto",
    kitId: "acoustic_studio",
    fxPreset: "acoustic_room",
    label: "Studio Pulse",
    patterns: { A: autoA, B: autoB },
  },
  classic_trance: {
    genreId: "classic_trance",
    kitId: "tr909",
    fxPreset: "club_glue",
    label: "909 Dutch Trance",
    patterns: { A: classicTranceA, B: classicTranceB },
  },
  techno_acid: {
    genreId: "techno_acid",
    kitId: "tr909",
    fxPreset: "club_glue",
    label: "909 Acid Drive",
    patterns: { A: technoAcidA, B: technoAcidB },
  },
  deep_house: {
    genreId: "deep_house",
    kitId: "tr909",
    fxPreset: "club_glue",
    label: "909 Deep Groove",
    patterns: { A: deepHouseA, B: deepHouseB },
  },
  trap_dark_rnb: {
    genreId: "trap_dark_rnb",
    kitId: "tr808",
    fxPreset: "club_glue",
    label: "808 Halftime Rolls",
    patterns: { A: trapA, B: trapB },
  },
  uk_garage: {
    genreId: "uk_garage",
    kitId: "tr808",
    fxPreset: "club_glue",
    label: "2-Step Skipper",
    patterns: { A: ukGarageA, B: ukGarageB },
  },
  synthwave: {
    genreId: "synthwave",
    kitId: "linndrum",
    fxPreset: "synthwave_room",
    label: "LinnDrum Gated 80s",
    patterns: { A: synthwaveA, B: synthwaveB },
  },
  lofi_neosoul: {
    genreId: "lofi_neosoul",
    kitId: "acoustic_studio",
    fxPreset: "lofi_warm",
    label: "Dusty Laid-Back Pocket",
    patterns: { A: lofiA, B: lofiB },
  },
  funk: {
    genreId: "funk",
    kitId: "acoustic_studio",
    fxPreset: "acoustic_room",
    label: "Tight Studio Funk",
    patterns: { A: funkA, B: funkB },
  },
  reggae_dub: {
    genreId: "reggae_dub",
    kitId: "acoustic_studio",
    fxPreset: "dub_delay",
    label: "One-Drop Dub",
    patterns: { A: reggaeA, B: reggaeB },
  },
  jazz_swing: {
    genreId: "jazz_swing",
    kitId: "jazz_brush",
    fxPreset: "acoustic_room",
    label: "Spang-a-Lang Ride & Brush",
    patterns: { A: jazzA, B: jazzB },
  },
  bossa_nova: {
    genreId: "bossa_nova",
    kitId: "jazz_brush",
    fxPreset: "acoustic_room",
    label: "Rio Clave & Surdo",
    patterns: { A: bossaNovaA, B: bossaNovaB },
  },
  afrobeat: {
    genreId: "afrobeat",
    kitId: "world_cinematic",
    fxPreset: "acoustic_room",
    label: "Afro / Amapiano Log Groove",
    patterns: { A: afrobeatA, B: afrobeatB },
  },
  cinematic_ambient: {
    genreId: "cinematic_ambient",
    kitId: "world_cinematic",
    fxPreset: "cinematic_hall",
    label: "Orchestral & Swell",
    patterns: { A: cinematicA, B: cinematicB },
  },
};

export function getGenreDrumPreset(genreId: string): GenreDrumPreset {
  return GENRE_DRUM_PRESETS[genreId] ?? GENRE_DRUM_PRESETS.auto;
}
