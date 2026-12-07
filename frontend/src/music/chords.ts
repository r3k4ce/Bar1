import type { LoopBars } from "../types/music";
import { MAX_TRANSPOSE_MIDI, MIN_TRANSPOSE_MIDI } from "./pitch";

export interface ChordPreviewNote {
  barIndex: number;
  symbol: string;
  midiNotes: number[];
}

export interface ChordPreviewSegment {
  barIndex: number;
  startBeatInBar: number;
  durationBeats: number;
  symbol: string;
  midiNotes: number[];
}

type BaseQuality = "plain" | "maj" | "delta" | "min" | "mmaj" | "dim" | "hdim" | "aug";

const NOTE_BASE_PITCH_CLASS: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

const BASS_OCTAVE_BASE = 48; // C3
const UPPER_OCTAVE_BASE = 60; // C4
const UPPER_OCTAVE_CEILING = 83; // B5

const QUALITY_PREFIXES: ReadonlyArray<{ pattern: RegExp; quality: BaseQuality }> = [
  { pattern: /^(?:m|[mM][iI][nN]|-)(?:[mM][aA][jJ]|M)(.*)$/, quality: "mmaj" },
  { pattern: /^[mM][aA][jJ](.*)$/, quality: "maj" },
  { pattern: /^M(.*)$/, quality: "maj" },
  { pattern: /^Δ(.*)$/, quality: "delta" },
  { pattern: /^[mM][iI][nN](.*)$/, quality: "min" },
  { pattern: /^(?:m|-)(.*)$/, quality: "min" },
  { pattern: /^(?:[dD][iI][mM]|o|°)(.*)$/, quality: "dim" },
  { pattern: /^ø(.*)$/, quality: "hdim" },
  { pattern: /^(?:[aA][uU][gG]|\+)(.*)$/, quality: "aug" },
];

const EXTENSION_REGEX = /^(6\/9|69|5|6|7|9|11|13)?(.*)$/;
const MODIFIER_REGEX =
  /^(sus4|sus2|sus|add13|add11|add9|add6|add4|add2|[b-]5|[#+]5|[b-]9|[#+]9|[#+]11|[b-]13|alt)(.*)$/;
const PAREN_MODIFIER_REGEX =
  /\(([#b+-]?(?:5|9|11|13)|maj(?:7|9|11|13)|add(?:2|4|6|9|11|13)|sus[24]?|alt)\)/gi;

function parsePitchClass(token: string): { pitchClass: number; rest: string } | null {
  const match = /^([A-Ga-g])([#b]?)(.*)$/.exec(token);
  if (!match) {
    return null;
  }
  const base = NOTE_BASE_PITCH_CLASS[match[1]!.toUpperCase()];
  if (base === undefined) {
    return null;
  }
  let offset = 0;
  if (match[2] === "#") {
    offset = 1;
  } else if (match[2] === "b") {
    offset = -1;
  }
  return {
    pitchClass: (base + offset + 12) % 12,
    rest: match[3]!,
  };
}

function replaceInterval(intervals: Set<number>, target: number, replacement: number): void {
  intervals.delete(target);
  intervals.add(replacement);
}

function parseChordIntervals(rawSuffix: string): number[] | null {
  const unwrapped = rawSuffix.replace(PAREN_MODIFIER_REGEX, "$1");
  if (unwrapped.includes("(") || unwrapped.includes(")")) {
    return null;
  }

  let quality: BaseQuality = "plain";
  let remainder = unwrapped;
  for (const entry of QUALITY_PREFIXES) {
    const match = entry.pattern.exec(unwrapped);
    if (match) {
      quality = entry.quality;
      remainder = match[1]!;
      break;
    }
  }

  const normalized = remainder.toLowerCase();
  const extMatch = EXTENSION_REGEX.exec(normalized);
  if (!extMatch) {
    return null;
  }
  const ext = extMatch[1] ?? "";
  let modifierTail = extMatch[2] ?? "";

  if (quality === "mmaj" && ext !== "7" && ext !== "9" && ext !== "11" && ext !== "13") {
    return null;
  }
  if (ext === "5" && quality !== "plain") {
    return null;
  }

  const intervals = new Set<number>([0]);
  if (ext === "5") {
    intervals.add(7);
  } else if (quality === "min" || quality === "mmaj") {
    intervals.add(3);
    intervals.add(7);
  } else if (quality === "dim" || quality === "hdim") {
    intervals.add(3);
    intervals.add(6);
  } else if (quality === "aug") {
    intervals.add(4);
    intervals.add(8);
  } else {
    intervals.add(4);
    intervals.add(7);
  }

  if (quality === "hdim" || quality === "delta") {
    intervals.add(quality === "hdim" ? 10 : 11);
  }

  const seventhInterval =
    quality === "maj" || quality === "mmaj" || quality === "delta"
      ? 11
      : quality === "dim"
        ? 9
        : 10;

  if (ext === "6") {
    intervals.add(9);
  } else if (ext === "6/9" || ext === "69") {
    intervals.add(9);
    intervals.add(14);
  } else if (ext === "7") {
    intervals.add(seventhInterval);
  } else if (ext === "9") {
    intervals.add(seventhInterval);
    intervals.add(14);
  } else if (ext === "11") {
    intervals.add(seventhInterval);
    intervals.add(14);
    intervals.add(17);
  } else if (ext === "13") {
    intervals.add(seventhInterval);
    intervals.add(14);
    intervals.add(21);
  }

  while (modifierTail.length > 0) {
    const modMatch = MODIFIER_REGEX.exec(modifierTail);
    if (!modMatch) {
      return null;
    }
    const token = modMatch[1]!;
    modifierTail = modMatch[2]!;

    if (token === "sus4" || token === "sus") {
      intervals.delete(3);
      intervals.delete(4);
      intervals.add(5);
    } else if (token === "sus2") {
      intervals.delete(3);
      intervals.delete(4);
      intervals.add(2);
    } else if (token === "add9" || token === "add2") {
      intervals.add(14);
    } else if (token === "add11" || token === "add4") {
      intervals.add(17);
    } else if (token === "add13" || token === "add6") {
      intervals.add(21);
    } else if (token === "b5" || token === "-5") {
      replaceInterval(intervals, 7, 6);
    } else if (token === "#5" || token === "+5") {
      replaceInterval(intervals, 7, 8);
    } else if (token === "b9" || token === "-9") {
      replaceInterval(intervals, 14, 13);
    } else if (token === "#9" || token === "+9") {
      replaceInterval(intervals, 14, 15);
    } else if (token === "#11" || token === "+11") {
      replaceInterval(intervals, 17, 18);
    } else if (token === "b13" || token === "-13") {
      replaceInterval(intervals, 21, 20);
    } else if (token === "alt") {
      if (quality !== "plain") {
        return null;
      }
      intervals.delete(7);
      intervals.add(10);
      intervals.add(13);
      intervals.add(15);
      intervals.add(20);
    }
  }

  return Array.from(intervals).sort((a, b) => a - b);
}

/**
 * Expand a chord chart to `bars` entries, mirroring bars 1-4 into blank bars 5-8.
 */
export function expandChordChart(chords: readonly string[], bars: LoopBars): string[] {
  const padded = Array.from({ length: bars }, (_, idx) =>
    idx < chords.length ? chords[idx]!.trim() : "",
  );
  if (bars === 8 && padded.slice(0, 4).some((symbol) => symbol.length > 0)) {
    for (let idx = 4; idx < 8; idx += 1) {
      if (!padded[idx] && padded[idx - 4]) {
        padded[idx] = padded[idx - 4]!;
      }
    }
  }
  return padded;
}

/**
 * Parse a chord symbol into sorted MIDI note numbers (bass in octave 3, upper tones in octaves 4-5).
 */
export function parseChordToMidiVoicing(symbol: string): number[] {
  const trimmed = symbol.trim();
  if (!trimmed) {
    return [];
  }

  let chordPart = trimmed;
  let explicitBassPc: number | null = null;
  const slashBassMatch = /^(.+)\/([A-Ga-g][#b]?)$/.exec(trimmed);
  if (slashBassMatch) {
    chordPart = slashBassMatch[1]!.trim();
    const parsedBass = parsePitchClass(slashBassMatch[2]!);
    if (!parsedBass || parsedBass.rest.length > 0) {
      return [];
    }
    explicitBassPc = parsedBass.pitchClass;
  }

  const parsedRoot = parsePitchClass(chordPart);
  if (!parsedRoot) {
    return [];
  }

  const intervals = parseChordIntervals(parsedRoot.rest);
  if (!intervals || intervals.length === 0) {
    return [];
  }

  const bassPc = explicitBassPc ?? parsedRoot.pitchClass;
  const midiNotes = new Set<number>();
  midiNotes.add(BASS_OCTAVE_BASE + bassPc);

  for (const interval of intervals) {
    let midi = UPPER_OCTAVE_BASE + parsedRoot.pitchClass + interval;
    while (midi > UPPER_OCTAVE_CEILING) {
      midi -= 12;
    }
    if (midi >= MIN_TRANSPOSE_MIDI && midi <= MAX_TRANSPOSE_MIDI) {
      midiNotes.add(midi);
    }
  }

  return Array.from(midiNotes).sort((a, b) => a - b);
}

/**
 * Build per-bar chord preview entries for a 4-bar or 8-bar progression.
 */
export function buildChordPreviewNotes(
  chords: readonly string[],
  bars: LoopBars,
): ChordPreviewNote[] {
  return expandChordChart(chords, bars).map((symbol, barIndex) => ({
    barIndex,
    symbol,
    midiNotes: parseChordToMidiVoicing(symbol),
  }));
}

const PREVIEW_BAR_BEATS = 4;

/**
 * Build playable chord preview segments for a 4-bar or 8-bar progression,
 * splitting `"A | B"` half-bar entries into `[0, 2)` and `[2, 4)` and omitting blank/invalid segments.
 */
export function buildChordPreviewSegments(
  chords: readonly string[],
  bars: LoopBars,
): ChordPreviewSegment[] {
  const segments: ChordPreviewSegment[] = [];
  const expanded = expandChordChart(chords, bars);

  for (let barIndex = 0; barIndex < expanded.length; barIndex += 1) {
    const barSymbol = expanded[barIndex]!;
    const tokens = barSymbol
      .split("|")
      .map((part) => part.trim())
      .filter((part) => part.length > 0)
      .slice(0, 2);

    if (tokens.length === 0) {
      continue;
    }

    const durationBeats = tokens.length === 1 ? PREVIEW_BAR_BEATS : PREVIEW_BAR_BEATS / 2;
    for (let slotIndex = 0; slotIndex < tokens.length; slotIndex += 1) {
      const symbol = tokens[slotIndex]!;
      const midiNotes = parseChordToMidiVoicing(symbol);
      if (midiNotes.length === 0) {
        continue;
      }
      segments.push({
        barIndex,
        startBeatInBar: slotIndex * durationBeats,
        durationBeats,
        symbol,
        midiNotes,
      });
    }
  }

  return segments;
}

/**
 * Validate a single bar entry from the chord chart (blank, single chord, or `A | B` split).
 */
export function isValidChordBar(symbol: string): boolean {
  const trimmed = symbol.trim();
  if (!trimmed) {
    return true;
  }
  const parts = trimmed.split("|");
  if (parts.length > 2) {
    return false;
  }
  return parts.every((part) => {
    const clean = part.trim();
    return clean.length > 0 && parseChordToMidiVoicing(clean).length > 0;
  });
}
