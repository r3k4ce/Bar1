import { describe, expect, it } from "vitest";
import { DRUM_KITS } from "./kits";
import {
  GENRE_DRUM_MIX_PROFILES,
  NON_JITTER_VOICES,
  getGenreDrumMixProfile,
  resolveVoiceGroup,
} from "./mixProfiles";
import { GENRE_DRUM_PRESETS } from "./patterns";
import type { DrumAdsrEnvelope, DrumVoiceGroup } from "./types";

const GROUPS: DrumVoiceGroup[] = ["kick", "snare", "hats", "perc"];

function assertValidAdsr(adsr: DrumAdsrEnvelope): void {
  expect(Number.isFinite(adsr.attackMs)).toBe(true);
  expect(Number.isFinite(adsr.holdMs)).toBe(true);
  expect(Number.isFinite(adsr.decayMs)).toBe(true);
  expect(Number.isFinite(adsr.sustainLevel)).toBe(true);
  expect(Number.isFinite(adsr.releaseMs)).toBe(true);
  expect(adsr.attackMs).toBeGreaterThanOrEqual(0);
  expect(adsr.holdMs).toBeGreaterThanOrEqual(0);
  expect(adsr.decayMs).toBeGreaterThan(0);
  expect(adsr.sustainLevel).toBeGreaterThanOrEqual(0);
  expect(adsr.sustainLevel).toBeLessThanOrEqual(1);
  expect(adsr.releaseMs).toBeGreaterThan(0);
}

describe("mixProfiles", () => {
  it("provides a dedicated mix profile with valid ADSR and sub-bus settings for every genre preset", () => {
    for (const genreId of Object.keys(GENRE_DRUM_PRESETS)) {
      const profile = getGenreDrumMixProfile(genreId);
      expect(profile.id).toBe(genreId);
      expect(GENRE_DRUM_MIX_PROFILES[genreId]).toBe(profile);

      for (const group of GROUPS) {
        const mix = profile.groups[group];
        expect(mix).toBeDefined();
        expect(Number.isFinite(mix.gainDb)).toBe(true);
        expect(mix.reverbSend).toBeGreaterThanOrEqual(0);
        expect(mix.reverbSend).toBeLessThanOrEqual(1);
        assertValidAdsr(mix.adsr);
      }

      expect(profile.groups.hats.hpfHz).toBeGreaterThanOrEqual(250);
      expect(profile.reverb.durationSec).toBeGreaterThan(0);
      expect(profile.reverb.hpfHz).toBeGreaterThanOrEqual(150);

      if (profile.voiceAdsrOverrides) {
        for (const override of Object.values(profile.voiceAdsrOverrides)) {
          assertValidAdsr(override);
        }
      }
    }
  });

  it("maps every voice in every kit to a valid voice group and protects tonal anchors from jitter", () => {
    for (const kit of Object.values(DRUM_KITS)) {
      for (const voice of kit.voices) {
        const group = resolveVoiceGroup(voice);
        expect(GROUPS).toContain(group);
      }
    }

    expect(resolveVoiceGroup("kick")).toBe("kick");
    expect(resolveVoiceGroup("snare")).toBe("snare");
    expect(resolveVoiceGroup("clap")).toBe("snare");
    expect(resolveVoiceGroup("brush_swish")).toBe("snare");
    expect(resolveVoiceGroup("closed_hat")).toBe("hats");
    expect(resolveVoiceGroup("shaker")).toBe("hats");
    expect(resolveVoiceGroup("log_drum")).toBe("perc");
    expect(resolveVoiceGroup("orch_boom")).toBe("perc");

    expect(NON_JITTER_VOICES.has("kick")).toBe(true);
    expect(NON_JITTER_VOICES.has("log_drum")).toBe(true);
    expect(NON_JITTER_VOICES.has("cowbell")).toBe(true);
    expect(NON_JITTER_VOICES.has("orch_boom")).toBe(true);
  });

  it("enforces genre-authentic dry kicks, Trap vs Funk ADSR contrast, Synthwave gate, and Reggae dub sends", () => {
    const dryKickGenres = [
      "classic_trance",
      "techno_acid",
      "deep_house",
      "trap_dark_rnb",
      "uk_garage",
      "synthwave",
      "lofi_neosoul",
      "funk",
      "reggae_dub",
      "afrobeat",
    ];
    for (const genreId of dryKickGenres) {
      expect(getGenreDrumMixProfile(genreId).groups.kick.reverbSend).toBe(0);
    }

    const trapKick = getGenreDrumMixProfile("trap_dark_rnb").groups.kick.adsr;
    const funkKick = getGenreDrumMixProfile("funk").groups.kick.adsr;
    expect(trapKick.holdMs + trapKick.decayMs + trapKick.releaseMs).toBeGreaterThan(
      funkKick.holdMs + funkKick.decayMs + funkKick.releaseMs,
    );

    const synthwave = getGenreDrumMixProfile("synthwave");
    expect(synthwave.reverb.gated).toBeDefined();
    expect(synthwave.groups.snare.reverbSend).toBeGreaterThan(0.3);

    const reggae = getGenreDrumMixProfile("reggae_dub");
    expect(reggae.dubDelay).toBeDefined();
    expect(reggae.groups.snare.dubSend).toBeGreaterThan(0);
    expect(reggae.groups.kick.dubSend ?? 0).toBe(0);

    // Fallback by fxPreset when genreId is omitted or unknown
    expect(getGenreDrumMixProfile(undefined, "dub_delay").id).toBe("reggae_dub");
    expect(getGenreDrumMixProfile("unknown_genre", "synthwave_room").id).toBe("synthwave");
    expect(getGenreDrumMixProfile("unknown_genre").id).toBe("auto");
  });
});
