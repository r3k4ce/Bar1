# Genuine Drum Mixing, ADSR, & Real Samples Design

## Intent
Make Bar1's drum playback sound like a genuinely mixed, genre-authentic kit—real hardware/acoustic recordings shaped with per-voice ADSR envelopes, damped/gated stereo reverbs, and per-genre EQ/level balance, all working automatically under the hood with zero UI clutter.

## Goals & Non-Goals
- **Goals:**
  - Replace synthesized `tr808`, `tr909`, and `jazz_brush` brush WAVs with real CC0/public-domain hardware and acoustic recordings while staying under the 5 MB total WAV budget (44.1 kHz, 16-bit mono PCM).
  - Add per-hit ADSR envelope shaping (`attackMs`, `holdMs`, `decayMs`, `sustainLevel`, `releaseMs`) tailored per genre and voice, with velocity-responsive attack/decay and brightness so soft ghost notes sound genuinely softer and darker.
  - Route each genre through 4 voice-group sub-buses (`kick`, `snare`, `hats`, `perc`) with per-genre EQ, gain trim, and independent reverb/delay sends—keeping kicks dry and punchy where stylistically appropriate.
  - Upgrade reverb impulse responses from unfiltered white noise to high-passed, frequency-damped stereo IRs (plus a gated-decay room for Synthwave).
- **Non-Goals:**
  - No new user-facing drum mixer or ADSR UI controls.
  - No breaking changes to the 6 kit IDs or voice names.

## Approaches Considered
1. **Real CC0/PD Samples + Live Web Audio Per-Genre Mix & ADSR Engine (Chosen):** Combines real hardware/acoustic recordings with live per-hit ADSR, velocity-to-LPF tone shaping, micro-pitch variation on non-tonal rapid hits, 4-group sub-bus EQ/sends, and bus glue compression while keeping assets lean (~3 MB).
2. **Offline-Baked Per-Genre Kits (13 Pre-Mixed WAV Folders):** Rejected because it exceeds the 5 MB asset cap and loses dynamic velocity-responsive ADSR/LPF articulation on ghost notes.
3. **Real Samples + Bus-Level FX Cleanup Only:** Rejected because kicks/snares/hats would still share identical raw decay envelopes across genres.

## Architecture
- **Real Samples (`scripts/build_drum_kits.py`):**
  - `tr808`: `tidalcycles/sounds-tr808-fischer` (CC0 1.0) hardware 808 captures.
  - `tr909`: `oramics/sampled` `DM/TR-909` hardware 909 captures.
  - `jazz_brush` (`brush_tap`, `brush_swish`): `sfzinstruments/karoryfer.swirly-drums` (CC0 1.0) real brushed snare captures.
  - `world_cinematic/log_drum` remains deterministic FM synthesis (canonically an FM synth bass/percussion sound).
- **Mix Profiles (`frontend/src/audio/drums/mixProfiles.ts`):**
  - Maps all 13 genres + `"auto"` to `GenreDrumMixProfile` covering `kick`, `snare`, `hats`, `perc` sub-buses, optional `voiceAdsrOverrides` for long cymbals/swells/booms, stereo damped/gated reverb spec, optional tempo-synced dub delay, and master drum bus compression/saturation/trim.
- **DrumEngine (`frontend/src/audio/drums/drumEngine.ts`):**
  - `computeVoiceAdsrSchedule` and per-hit velocity-to-LPF + anti-machine-gun micro-pitch (`NON_JITTER_VOICES` excluded).
  - `buildDampedStereoImpulseResponse` with pre-delay, time-varying high-frequency damping, and optional gated decay plateau.
  - Smooth ADSR cancellation in `chokeVoices` and safe degradation on minimal `AudioContext` implementations.
