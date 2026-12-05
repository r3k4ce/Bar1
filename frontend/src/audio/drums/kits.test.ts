import { describe, expect, it } from "vitest";
import { DRUM_KITS, getDrumSampleUrl } from "./kits";
import type { DrumKitId } from "./types";

describe("DRUM_KITS catalog", () => {
  it("defines all 6 kits with valid sample URLs, pans, and hi-hat choke targets", () => {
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

    for (const kit of Object.values(DRUM_KITS)) {
      expect(kit.voices.length).toBeGreaterThanOrEqual(8);
      for (const voice of kit.voices) {
        expect(getDrumSampleUrl(kit.id, voice)).toBe(`/drums/${kit.id}/${voice}.wav`);
        const pan = kit.defaultPan[voice] ?? 0;
        expect(pan).toBeGreaterThanOrEqual(-1);
        expect(pan).toBeLessThanOrEqual(1);
      }
    }
  });
});
