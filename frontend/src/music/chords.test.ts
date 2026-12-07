import { describe, expect, it } from "vitest";
import { MAX_TRANSPOSE_MIDI, MIN_TRANSPOSE_MIDI } from "./pitch";
import {
  buildChordPreviewNotes,
  buildChordPreviewSegments,
  expandChordChart,
  isValidChordBar,
  parseChordToMidiVoicing,
} from "./chords";

function pitchClasses(midiNotes: readonly number[]): number[] {
  return Array.from(new Set(midiNotes.map((midi) => midi % 12))).sort((a, b) => a - b);
}

describe("expandChordChart", () => {
  it("mirrors bars 1-4 into blank bars 5-8 while respecting explicit bars 5-8", () => {
    expect(expandChordChart(["Am9", "Fmaj7", "", ""], 8)).toEqual([
      "Am9",
      "Fmaj7",
      "",
      "",
      "Am9",
      "Fmaj7",
      "",
      "",
    ]);

    expect(
      expandChordChart([" Am9 ", "Fmaj7", "Dm9", "G7", "", "Cadd9", "", " E7 "], 8),
    ).toEqual(["Am9", "Fmaj7", "Dm9", "G7", "Am9", "Cadd9", "Dm9", "E7"]);
  });

  it("pads and truncates to 4 bars when bars is 4", () => {
    expect(expandChordChart(["Cm9", " Fm7 "], 4)).toEqual(["Cm9", "Fm7", "", ""]);
    expect(
      expandChordChart(["C", "G", "Am", "F", "Dm", "G", "C", "C"], 4),
    ).toEqual(["C", "G", "Am", "F"]);
  });
});

describe("parseChordToMidiVoicing", () => {
  const requiredChords: Array<{ symbol: string; expectedPcs: number[]; bassPc: number }> = [
    { symbol: "Cm9", expectedPcs: [0, 2, 3, 7, 10], bassPc: 0 },
    { symbol: "Abmaj9", expectedPcs: [0, 3, 7, 8, 10], bassPc: 8 },
    { symbol: "Fm11", expectedPcs: [0, 3, 5, 7, 8, 10], bassPc: 5 },
    { symbol: "Dm7b5", expectedPcs: [0, 2, 5, 8], bassPc: 2 },
    { symbol: "G7#9", expectedPcs: [2, 5, 7, 10, 11], bassPc: 7 },
    { symbol: "G7b9", expectedPcs: [2, 5, 7, 8, 11], bassPc: 7 },
    { symbol: "G7alt", expectedPcs: [3, 5, 7, 8, 10, 11], bassPc: 7 },
    { symbol: "G/B", expectedPcs: [2, 7, 11], bassPc: 11 },
    { symbol: "Gsus4", expectedPcs: [0, 2, 7], bassPc: 7 },
    { symbol: "Cadd9", expectedPcs: [0, 2, 4, 7], bassPc: 0 },
    { symbol: "Cm7", expectedPcs: [0, 3, 7, 10], bassPc: 0 },
    { symbol: "Cdim7", expectedPcs: [0, 3, 6, 9], bassPc: 0 },
    { symbol: "Caug", expectedPcs: [0, 4, 8], bassPc: 0 },
  ];

  it.each(requiredChords)(
    "parses $symbol into sorted valid MIDI notes with expected pitch classes",
    ({ symbol, expectedPcs, bassPc }) => {
      const midiNotes = parseChordToMidiVoicing(symbol);
      expect(midiNotes.length).toBeGreaterThanOrEqual(3);

      for (let i = 0; i < midiNotes.length; i += 1) {
        const midi = midiNotes[i]!;
        expect(Number.isInteger(midi)).toBe(true);
        expect(midi).toBeGreaterThanOrEqual(MIN_TRANSPOSE_MIDI);
        expect(midi).toBeLessThanOrEqual(MAX_TRANSPOSE_MIDI);
        if (i > 0) {
          expect(midi).toBeGreaterThan(midiNotes[i - 1]!);
        }
      }

      expect(midiNotes[0]! % 12).toBe(bassPc);
      expect(pitchClasses(midiNotes)).toEqual(expectedPcs);
    },
  );

  it("places slash bass in octave 3 below upper chord tones", () => {
    const gOverB = parseChordToMidiVoicing("G/B");
    expect(gOverB[0]).toBe(59); // B3
    expect(gOverB.slice(1).every((midi) => midi >= 60 && midi <= 83)).toBe(true);

    const dOverC = parseChordToMidiVoicing("D/C");
    expect(dOverC[0]).toBe(48); // C3
    expect(pitchClasses(dOverC)).toEqual([0, 2, 6, 9]);
  });

  it("handles Maj/maj case-insensitivity without confusing M7 and m7", () => {
    const upperMaj = parseChordToMidiVoicing("EbMaj7");
    const lowerMaj = parseChordToMidiVoicing("Ebmaj7");
    const shortMaj = parseChordToMidiVoicing("EbM7");
    const minorSeven = parseChordToMidiVoicing("Ebm7");

    expect(upperMaj).toEqual(lowerMaj);
    expect(shortMaj).toEqual(lowerMaj);
    expect(pitchClasses(upperMaj)).toEqual([2, 3, 7, 10]); // Eb, G, Bb, D
    expect(pitchClasses(minorSeven)).toEqual([1, 3, 6, 10]); // Eb, Gb, Bb, Db
  });

  it("supports additional genre template chords cleanly", () => {
    for (const symbol of [
      "Cm",
      "Ab",
      "Eb",
      "Bb",
      "Bb6",
      "C6/9",
      "G13",
      "Ab13",
      "Ebsus2",
      "Bbadd9",
      "Fmaj7#11",
      "G7b13",
      "Cm(maj7)",
      "  Fmaj7  ",
    ]) {
      const notes = parseChordToMidiVoicing(symbol);
      expect(notes.length).toBeGreaterThanOrEqual(3);
      expect(notes.every((m) => m >= 12 && m <= 127)).toBe(true);
    }
  });

  it("returns [] for empty, whitespace, or invalid chord symbols", () => {
    for (const invalid of [
      "",
      "   ",
      "not-a-chord",
      "H7",
      "Cxyz",
      "G/",
      "/B",
      "C/H",
      "G/B/D",
    ]) {
      expect(parseChordToMidiVoicing(invalid)).toEqual([]);
    }
  });
});

describe("buildChordPreviewNotes", () => {
  it("returns one entry per bar 0..bars-1 with mirrored 8-bar entries", () => {
    const result = buildChordPreviewNotes(["Am9", "Fmaj7", "", ""], 8);
    expect(result).toHaveLength(8);
    expect(result.map((entry) => entry.barIndex)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(result.map((entry) => entry.symbol)).toEqual([
      "Am9",
      "Fmaj7",
      "",
      "",
      "Am9",
      "Fmaj7",
      "",
      "",
    ]);
    expect(result[0]!.midiNotes.length).toBeGreaterThan(0);
    expect(result[4]!.midiNotes).toEqual(result[0]!.midiNotes);
    expect(result[5]!.midiNotes).toEqual(result[1]!.midiNotes);
    expect(result[2]!.midiNotes).toEqual([]);
    expect(result[6]!.midiNotes).toEqual([]);
  });
});

describe("buildChordPreviewSegments", () => {
  it("splits half-bar chords into two 2-beat segments and ignores blank or invalid bars", () => {
    const segments = buildChordPreviewSegments(["Am9", "Bm7b5 | E7b9", "", "Xyz?"], 4);
    expect(segments).toEqual([
      {
        barIndex: 0,
        startBeatInBar: 0,
        durationBeats: 4,
        symbol: "Am9",
        midiNotes: parseChordToMidiVoicing("Am9"),
      },
      {
        barIndex: 1,
        startBeatInBar: 0,
        durationBeats: 2,
        symbol: "Bm7b5",
        midiNotes: parseChordToMidiVoicing("Bm7b5"),
      },
      {
        barIndex: 1,
        startBeatInBar: 2,
        durationBeats: 2,
        symbol: "E7b9",
        midiNotes: parseChordToMidiVoicing("E7b9"),
      },
    ]);
  });

  it("mirrors bars 1-4 into 8-bar segments and skips invalid halves without throwing", () => {
    const mirrored = buildChordPreviewSegments(["Am9", "Bm7b5 | E7b9", "", ""], 8);
    expect(mirrored.map((seg) => [seg.barIndex, seg.startBeatInBar, seg.durationBeats, seg.symbol])).toEqual([
      [0, 0, 4, "Am9"],
      [1, 0, 2, "Bm7b5"],
      [1, 2, 2, "E7b9"],
      [4, 0, 4, "Am9"],
      [5, 0, 2, "Bm7b5"],
      [5, 2, 2, "E7b9"],
    ]);

    const partial = buildChordPreviewSegments(["Am9 | Xyz?", "   |   ", "", ""], 4);
    expect(partial).toEqual([
      {
        barIndex: 0,
        startBeatInBar: 0,
        durationBeats: 2,
        symbol: "Am9",
        midiNotes: parseChordToMidiVoicing("Am9"),
      },
    ]);
  });
});

describe("isValidChordBar", () => {
  it("validates blank, single, and split half-bar chord entries", () => {
    expect(isValidChordBar("")).toBe(true);
    expect(isValidChordBar("   ")).toBe(true);
    expect(isValidChordBar("Am9")).toBe(true);
    expect(isValidChordBar("Fmaj7/A")).toBe(true);
    expect(isValidChordBar("Dm7 | G7")).toBe(true);

    expect(isValidChordBar("Hmaj7")).toBe(false);
    expect(isValidChordBar("???")).toBe(false);
    expect(isValidChordBar("Dm7 | ")).toBe(false);
    expect(isValidChordBar(" | G7")).toBe(false);
    expect(isValidChordBar("Am | H7")).toBe(false);
    expect(isValidChordBar("A | B | C")).toBe(false);
  });
});
