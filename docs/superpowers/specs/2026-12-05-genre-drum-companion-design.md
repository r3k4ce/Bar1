# Authentic Genre Drum Backing Companion Design (Replaces Metronome)

**Date:** 2026-12-05
**Status:** Approved

## Intent & Why
Replace Bar1's basic oscillator Metronome click with a genre-matched backing drum companion that plays in lockstep with the user's loop (BPM, 4/8 bars, Swing). Users can audition a genre's authentic pocket and build MIDI parts over it without adding drum clutter to the Channel Rack or MIDI export. Because the drum companion supersedes the metronome, the old Metronome button and click oscillator are completely removed.

## Goals
- Authentic representative drum groove for all 13 Bar1 genres (`lofi_neosoul`, `deep_house`, `synthwave`, `jazz_swing`, `funk`, `bossa_nova`, `trap_dark_rnb`, `uk_garage`, `reggae_dub`, `afrobeat`, `cinematic_ambient`, `techno_acid`, `classic_trance`) plus a clean neutral acoustic fallback when `genre === "auto"`.
- Two distinct 4-bar variations per genre: `A` (main pocket groove with light bar-4 turnaround) and `B` (higher-energy/busier variation with bar-4 fill). Both loop seamlessly across 4-bar and 8-bar master loops.
- Bundled, locally served drum one-shot samples in `frontend/public/drums/` (~2–4 MB total, hard cap <= 5 MB) from verified permissive/CC0/public-domain sources (with deterministic offline Python DSP synthesis as a documented fallback for pure synthesized electronic/log-drum voices where needed), documented in `frontend/public/drums/LICENSES.md`.
- Per-kit WebAudio realism: hi-hat choke (`closed_hat`/`pedal_hat` chokes `open_hat` with 15ms fade), stereo panning, subtle per-genre bus FX (room/hall reverb, lo-fi low-pass/warmth, tempo-synced dub rimshot delay, club bus glue), and smooth master drum volume (`0.0..1.0`, default `0.75`).
- Clean Toolbar replacement of `Metronome` with inline `[ ● Drums ]`, `[ A | B ]` variation toggle, and compact `VolumeKnob`.
- Allow pressing Play / Spacebar when `hasTracks || drumsEnabled` so users can audition drum grooves before adding any MIDI tracks.
- Seamless live switching (toggling drums, changing A/B, volume, genre, BPM, swing) without losing sync or crashing.
- Backwards-compatible persistence across `localStorage` and backend saved arrangements (`saved_arrangements/*.json`).

## Non-Goals
- No drum track in Channel Rack, NoteStrip, or MIDI export.
- No user-editable drum step sequencer or custom sample uploads.
- No legacy metronome click mode kept alongside drums.

## Anti-Goals
- Do not use 80s electronic drum machines for acoustic genres (`jazz_swing`, `bossa_nova`, `funk`, `reggae_dub`, `cinematic_ambient`).
- Do not double-swing grooves: patterns live on a straight grid and pass through `applySwingToBeat`, plus optional deterministic `offsetMs` micro-timing.
- Do not depend on third-party CDNs at runtime for drum samples.
- Do not bundle samples with unclear/proprietary licenses.

## Approaches Considered
1. **Approach 1 — Bundled real one-shot CC0/permissive kits in `frontend/public/drums/` + light WebAudio mix polish (Selected):** Best authenticity across all 13 genres (real acoustic/brushed kits + classic 909/808/LinnDrum), instant local loading, works offline, zero CDN flakiness. Trade-off: ~2–4 MB static assets in repo and upfront sample curation/normalization.
2. **Approach 2 — Hybrid (`smplr` CDN `DrumAbuse` for electronic + bundled acoustic):** Smaller local footprint, but two sample pipelines and noticeable CDN load delay on genre switches.
3. **Approach 3 — Pure `smplr` `DrumAbuse` / `DrumMachine`:** Zero bundled audio files, but forces acoustic genres onto 80s drum machines, defeating authenticity.

## Technical Design

### 1. Six Shared Kits (`frontend/public/drums/<kitId>/<voice>.wav`)
- `tr909` (`kick`, `snare`, `clap`, `closed_hat`, `open_hat`, `ride`, `crash`, `rim`) → `classic_trance`, `techno_acid`, `deep_house`
- `tr808` (`kick`, `snare`, `clap`, `closed_hat`, `open_hat`, `rim`, `cowbell`, `perc`) → `trap_dark_rnb`, `uk_garage`
- `linndrum` (`kick`, `snare`, `clap`, `closed_hat`, `open_hat`, `tom_hi`, `tom_lo`, `crash`, `tambourine`) → `synthwave`
- `acoustic_studio` (`kick`, `snare`, `rim`, `closed_hat`, `open_hat`, `pedal_hat`, `ride`, `crash`, `tom_hi`, `tom_lo`) → `funk`, `lofi_neosoul`, `reggae_dub`, `"auto"`
- `jazz_brush` (`kick`, `snare`, `brush_tap`, `brush_swish`, `rim`, `ride`, `ride_bell`, `pedal_hat`, `closed_hat`) → `jazz_swing`, `bossa_nova`
- `world_cinematic` (`kick`, `snare`, `rim`, `shaker`, `conga_hi`, `conga_lo`, `log_drum`, `closed_hat`, `orch_boom`, `cymbal_swell`) → `afrobeat`, `cinematic_ambient`

Constraints:
- Every sample verified CC0 / Public Domain / MIT / CC-BY (or original deterministic CC0 Python DSP synthesis for electronic voices), documented with source URL & license in `frontend/public/drums/LICENSES.md`.
- Samples trimmed to <1ms leading silence, peak-normalized by voice role, 44.1 kHz 16-bit signed PCM mono `.wav`, total size <= 5 MB.

### 2. Pattern & Scheduler Model (`frontend/src/audio/drums/patterns.ts`, `scheduler.ts`)
- Each of the 13 genres + `"auto"` defines `{ kitId, fxPreset, patterns: { A, B } }`.
- Each pattern is 16 beats (4 bars) of `DrumHit`: `{ voice, beat, velocity, offsetMs?, pan?, rate? }`.
- In `scheduler.ts`, replace `collectMetronomeBeatsInWindow` with `collectDrumHitsInWindow(pattern, windowStartBeat, windowEndBeat, swing, swingGrid, defaultPan)`.
- Straight-grid beats pass through `applySwingToBeat(hit.beat, swing, swingGrid)` (triplet positions fall outside swing tolerances and stay crisp triplets); `offsetMs` is added at WebAudio scheduling time (`hitTime = windowStartTime + beatsToSeconds(offsetBeats, bpm) + offsetMs / 1000`, clamped >= `context.currentTime`).

### 3. WebAudio Drum Engine (`frontend/src/audio/drums/drumEngine.ts`, `engine.ts`)
- `DrumEngine` (injectable via `EngineOptions.createDrumEngine`):
  - Lazy-loads & caches kit `AudioBuffer`s per `kitId`, invoking `onLoadingDelta` while loading.
  - Plays hits via `AudioBufferSourceNode -> GainNode (velocity) -> StereoPannerNode (optional fallback) -> kit bus -> master drum GainNode -> context.destination`.
  - Hi-hat choke: `closed_hat` or `pedal_hat` fades out (15ms) and stops active `open_hat` voices at trigger time.
  - Per-genre bus FX: `club_glue`, `synthwave_room`, `lofi_warm`, `acoustic_room`, `dub_delay` (tempo-synced dotted-eighth delay on `rim`/`snare`), `cinematic_hall`.
  - Master `setVolume(volume)` ramps smoothly.
  - `stopAll()` immediately stops active drum sources and resets choke tracking.
  - Failed fetches degrade gracefully without breaking melodic playback.
- `LoopAudioEngine`:
  - `EngineState` removes `metronomeEnabled` and adds `genre`, `drumsEnabled`, `drumVariation`, `drumVolume`.

### 4. Toolbar UI & App Wiring (`Toolbar.tsx`, `App.tsx`)
- Replace `Metronome` button with inline Drums cluster after `4/4`: `[ ● Drums ]`, `[ A | B ]`, and `VolumeKnob`.
- Play button and Spacebar enabled whenever `isPlaying || hasTracks || drumsEnabled`.
- Save/Export remain gated on `hasTracks`.

### 5. Persistence & Backend Compatibility (`useLoopStore.ts`, `types/music.ts`, `schemas.py`, `arrangements.py`, `main.py`, `client.ts`)
- `PersistedLoopState`: replace `metronomeEnabled` with `drumsEnabled` (default `false`), `drumVariation` (`"A"`), `drumVolume` (`0.75`).
- Backend `SavedArrangement` & `SaveArrangementRequest`: add `drums_enabled`, `drum_variation`, `drum_volume`, keeping optional `metronome_enabled` on read for legacy JSON files.
- Old saved arrangements with `metronome_enabled: true` open with `drums_enabled = false`.
