import { describe, expect, it } from "vitest";
import { DRUM_KITS } from "./kits";
import { GENRE_DRUM_PRESETS, getGenreDrumPreset } from "./patterns";

const ALL_GENRE_IDS = [
  "auto",
  "lofi_neosoul",
  "deep_house",
  "synthwave",
  "jazz_swing",
  "funk",
  "bossa_nova",
  "trap_dark_rnb",
  "uk_garage",
  "reggae_dub",
  "afrobeat",
  "cinematic_ambient",
  "techno_acid",
  "classic_trance",
] as const;

describe("GENRE_DRUM_PRESETS", () => {
  it("provides presets for all 13 genres plus auto and falls back unknown genres to auto", () => {
    for (const genreId of ALL_GENRE_IDS) {
      expect(GENRE_DRUM_PRESETS[genreId], `Missing drum preset: ${genreId}`).toBeDefined();
      expect(getGenreDrumPreset(genreId).genreId).toBe(genreId);
    }
    expect(getGenreDrumPreset("nonexistent_genre")).toBe(GENRE_DRUM_PRESETS.auto);
  });

  it("uses valid 4-bar straight-grid hits and valid voices for every genre A/B variation", () => {
    for (const preset of Object.values(GENRE_DRUM_PRESETS)) {
      const kit = DRUM_KITS[preset.kitId];
      expect(kit).toBeDefined();

      for (const variation of ["A", "B"] as const) {
        const pattern = preset.patterns[variation];
        expect(pattern.bars).toBe(4);
        expect(pattern.hits.length).toBeGreaterThanOrEqual(8);

        for (const hit of pattern.hits) {
          expect(kit.voices).toContain(hit.voice);
          expect(hit.beat).toBeGreaterThanOrEqual(0);
          expect(hit.beat).toBeLessThan(16);
          expect(hit.velocity).toBeGreaterThan(0);
          expect(hit.velocity).toBeLessThanOrEqual(1);
          if (hit.rate !== undefined) {
            expect(hit.rate).toBeGreaterThan(0.25);
            expect(hit.rate).toBeLessThan(4);
          }
        }
      }

      expect(preset.patterns.A.hits).not.toEqual(preset.patterns.B.hits);
    }
  });

  it("encodes genre-authentic kits, FX presets, grooves, micro-timing, and triplets", () => {
    for (const id of ["classic_trance", "techno_acid", "deep_house"] as const) {
      const preset = getGenreDrumPreset(id);
      expect(preset.kitId).toBe("tr909");
      expect(preset.fxPreset).toBe("club_glue");
      const bar1Kicks = preset.patterns.A.hits
        .filter((h) => h.voice === "kick" && h.beat < 4)
        .map((h) => h.beat);
      expect(bar1Kicks).toEqual(expect.arrayContaining([0, 1, 2, 3]));
    }

    const trap = getGenreDrumPreset("trap_dark_rnb");
    expect(trap.kitId).toBe("tr808");
    const hasTripletHat = trap.patterns.A.hits.some(
      (h) => h.voice === "closed_hat" && Math.abs((h.beat * 6) % 1) < 1e-6 && Math.abs((h.beat * 4) % 1) > 1e-3,
    );
    expect(hasTripletHat).toBe(true);

    const reggae = getGenreDrumPreset("reggae_dub");
    expect(reggae.kitId).toBe("acoustic_studio");
    expect(reggae.fxPreset).toBe("dub_delay");
    expect(reggae.patterns.A.hits.some((h) => h.voice === "kick" && h.beat === 2)).toBe(true);
    expect(reggae.patterns.A.hits.some((h) => h.voice === "rim" && h.beat === 2)).toBe(true);

    expect(getGenreDrumPreset("jazz_swing").kitId).toBe("jazz_brush");
    expect(getGenreDrumPreset("bossa_nova").kitId).toBe("jazz_brush");
    expect(getGenreDrumPreset("synthwave").kitId).toBe("linndrum");

    const lofi = getGenreDrumPreset("lofi_neosoul");
    expect(lofi.kitId).toBe("acoustic_studio");
    expect(lofi.fxPreset).toBe("lofi_warm");
    expect(lofi.patterns.A.hits.some((h) => h.voice === "snare" && (h.offsetMs ?? 0) > 0)).toBe(true);

    const afro = getGenreDrumPreset("afrobeat");
    expect(afro.kitId).toBe("world_cinematic");
    expect(afro.patterns.A.hits.some((h) => h.voice === "shaker")).toBe(true);
    expect(afro.patterns.A.hits.some((h) => h.voice === "log_drum")).toBe(true);

    const cine = getGenreDrumPreset("cinematic_ambient");
    expect(cine.kitId).toBe("world_cinematic");
    expect(cine.fxPreset).toBe("cinematic_hall");
    expect(cine.patterns.A.hits.some((h) => h.voice === "orch_boom")).toBe(true);
  });
});
