import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DRUM_KITS, getDrumSampleUrl } from "./kits";
import type { DrumKitId } from "./types";

const DRUMS_PUBLIC_DIR = path.resolve(process.cwd(), "public/drums");
const MAX_TOTAL_BYTES = 5 * 1024 * 1024;

describe("DRUM_KITS catalog & bundled assets", () => {
  it("defines all 6 kits with valid sample URLs and hi-hat choke targets", () => {
    const kitIds: DrumKitId[] = [
      "tr909",
      "tr808",
      "linndrum",
      "acoustic_studio",
      "jazz_brush",
      "world_cinematic",
    ];
    expect(Object.keys(DRUM_KITS).sort()).toEqual([...kitIds].sort());
    expect(getDrumSampleUrl("tr909", "kick")).toBe("/drums/tr909/kick.wav");
    expect(DRUM_KITS.acoustic_studio.chokeTargets.closed_hat).toContain("open_hat");
    expect(DRUM_KITS.acoustic_studio.chokeTargets.pedal_hat).toContain("open_hat");
  });

  it("provides a valid, non-silent WAV file for every (kit, voice) within the 5 MB cap", () => {
    let totalBytes = 0;
    for (const kit of Object.values(DRUM_KITS)) {
      expect(kit.voices.length).toBeGreaterThanOrEqual(8);
      for (const voice of kit.voices) {
        const wavPath = path.join(DRUMS_PUBLIC_DIR, kit.id, `${voice}.wav`);
        expect(fs.existsSync(wavPath), `Missing sample: ${wavPath}`).toBe(true);

        const buf = fs.readFileSync(wavPath);
        totalBytes += buf.byteLength;
        expect(buf.byteLength, `Sample too small: ${wavPath}`).toBeGreaterThan(500);
        expect(buf.subarray(0, 4).toString("ascii")).toBe("RIFF");
        expect(buf.subarray(8, 12).toString("ascii")).toBe("WAVE");

        // Verify non-zero 16-bit PCM sample energy in the first 4096 bytes after header.
        const dataOffset = 44;
        let peak = 0;
        for (let i = dataOffset; i + 1 < Math.min(buf.byteLength, dataOffset + 8192); i += 2) {
          const sample = Math.abs(buf.readInt16LE(i));
          if (sample > peak) peak = sample;
        }
        expect(peak, `Sample has zero energy: ${wavPath}`).toBeGreaterThan(100);
      }
    }
    expect(totalBytes).toBeLessThanOrEqual(MAX_TOTAL_BYTES);
  });

  it("includes LICENSES.md documenting every bundled drum kit", () => {
    const licensePath = path.join(DRUMS_PUBLIC_DIR, "LICENSES.md");
    expect(fs.existsSync(licensePath)).toBe(true);
    const content = fs.readFileSync(licensePath, "utf-8");
    for (const kitId of Object.keys(DRUM_KITS)) {
      expect(content).toContain(kitId);
    }
  });
});
