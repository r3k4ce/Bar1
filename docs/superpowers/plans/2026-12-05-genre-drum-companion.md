# Authentic Genre Drum Backing Companion — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace Bar1's basic Metronome click with an authentic, genre-matched backing drum companion featuring 6 bundled CC0/permissive one-shot kits (<= 5 MB total), 13 genres + `auto` × 2 four-bar patterns (`A` / `B`), WebAudio mix polish + hi-hat choke, and an inline Toolbar control group (`[ ● Drums ] [ A | B ] [ VolumeKnob ]`).

**Architecture:** Pure frontend WebAudio drum engine (`frontend/src/audio/drums/`) integrated into `LoopAudioEngine` and `scheduler.ts`, driven by locally bundled 44.1 kHz 16-bit mono trimmed `.wav` one-shots in `frontend/public/drums/`. Replaces `metronomeEnabled` in `useLoopStore` and adds `drums_enabled`/`drum_variation`/`drum_volume` to backend saved arrangements while preserving backwards-compatible reads of legacy `metronome_enabled` JSON files.

**Tech Stack:** TypeScript 5.9, React 19, Web Audio API, Vitest (80% coverage threshold across stmts/branches/funcs/lines), Python 3.12 / FastAPI / Pydantic v2, `ffmpeg`.

**Spec:** `docs/superpowers/specs/2026-12-05-genre-drum-companion-design.md`

## Global Constraints
- **Audio asset budget & format:** 44.1 kHz, 16-bit signed PCM mono `.wav` files in `frontend/public/drums/<kitId>/<voice>.wav`, leading silence trimmed to <1ms transient attack, smooth fade-out (no clicks), peak-normalized by voice role, total `frontend/public/drums/` size **<= 5 MB**.
- **Licensing:** Every bundled sample must come from a verified CC0 / Public Domain / MIT / CC-BY source (primary repos: `sfzinstruments/virtuosity_drums` [CC0], `sgossner/VCSL` [CC0], `tidalcycles/Clean-Samples` [CC0], `oramics/sampled` [public domain/CC0]) OR deterministic offline Python DSP synthesis (numpy/scipy/stdlib wave) documented honestly in `frontend/public/drums/LICENSES.md` for electronic voices (TR-909, TR-808, LinnDrum, Amapiano log drum) if a verified CC0 raw recording isn't available. Never bundle unverified/proprietary samples.
- **No double-swing:** Patterns are authored on a straight grid (`0 <= beat < 16`) and passed through `applySwingToBeat(beat, swing, swingGrid)` once; `offsetMs` micro-timing is added at WebAudio schedule time.
- **Zero MIDI/Rack scope:** Drums do NOT appear in `ChannelRack`, `NoteStrip`, or MIDI export.
- **Coverage floor:** `frontend/vite.config.ts` enforces >= 80% statements, branches, functions, and lines across all frontend source files.

## Review Focus
1. Legacy `localStorage` and legacy saved arrangement JSON files with `metronome_enabled: true` and no `drums_*` fields must hydrate cleanly with `drumsEnabled: false`, `drumVariation: "A"`, `drumVolume: 0.75` without crashing. (Tasks 4 & 5)
2. Solo-drums auditioning with 0 MIDI tracks: when `tracks.length === 0 && drumsEnabled === true`, both Toolbar Play button and Spacebar start playback; when both are false/empty, both stay disabled/blocked. (Tasks 3 & 5)
3. Sample fetch or `decodeAudioData` failure during `preloadKit` must not throw unhandled rejections, wedge `loadingCount` > 0, or break melodic track playback. (Task 3)
4. Live switching while playing: toggling `drumsEnabled` off immediately silences active drum voices; changing `genre` preloads the new kit seamlessly; changing `bpm` updates Reggae dub delay timing. (Task 3)
5. Triplet integrity + asset integrity: triplet hi-hat rolls (e.g., Trap `1/6`-beat increments) are unaffected by 8th/16th swing, and every `kitId`/`voice` used by all 13 genres + `auto` resolves to a valid non-empty `.wav` under `frontend/public/drums/` with total folder size <= 5 MB. (Tasks 1 & 2)

---

### Task 1: Curated CC0/Permissive Drum Sample Kits (`frontend/public/drums/`)

**Files:**
- Create: `scripts/build_drum_kits.py`
- Create: `frontend/public/drums/<kitId>/<voice>.wav` (54 WAV files across 6 kits)
- Create: `frontend/public/drums/LICENSES.md`
- Create: `frontend/src/audio/drums/types.ts`
- Create: `frontend/src/audio/drums/kits.ts`
- Test: `frontend/src/audio/drums/kits.test.ts`

- [ ] **Step 1:** Create `frontend/src/audio/drums/types.ts` and `frontend/src/audio/drums/kits.ts` with all 6 kit definitions, pan defaults, choke targets, and `getDrumSampleUrl`.
- [ ] **Step 2:** Write failing test `frontend/src/audio/drums/kits.test.ts` verifying kit catalog, `.wav` file existence, RIFF/WAVE header + energy, <= 5 MB total cap, and `LICENSES.md`.
- [ ] **Step 3:** Run `npm --prefix frontend run test -- src/audio/drums/kits.test.ts` — verify FAIL.
- [ ] **Step 4:** Build and run `scripts/build_drum_kits.py` using CC0 sources (`sfzinstruments/virtuosity_drums`, `sgossner/VCSL`, `tidalcycles/Clean-Samples`, `oramics/sampled`) + deterministic Python DSP synthesis for electronic voices, processed cleanly with `ffmpeg`.
- [ ] **Step 5:** Run `npm --prefix frontend run test -- src/audio/drums/kits.test.ts` — verify PASS.
- [ ] **Step 6:** Commit on `feat/genre-drum-companion`.

---

### Task 2: 13 Genre + Auto Patterns & Drum Scheduler

**Files:**
- Create: `frontend/src/audio/drums/patterns.ts`
- Modify: `frontend/src/audio/scheduler.ts`
- Create: `frontend/src/audio/drums/patterns.test.ts`
- Modify: `frontend/src/audio/scheduler.test.ts`

- [ ] **Step 1:** Write failing tests in `frontend/src/audio/drums/patterns.test.ts` and `frontend/src/audio/scheduler.test.ts`.
- [ ] **Step 2:** Run Vitest on both files — verify FAIL.
- [ ] **Step 3:** Implement `frontend/src/audio/drums/patterns.ts` (all 13 genres + `auto` × `A` and `B` 4-bar grooves) and replace `collectMetronomeBeatsInWindow` with `collectDrumHitsInWindow` in `scheduler.ts`.
- [ ] **Step 4:** Run `npm --prefix frontend run test -- src/audio/drums/patterns.test.ts src/audio/scheduler.test.ts` — verify PASS.
- [ ] **Step 5:** Commit on `feat/genre-drum-companion`.

---

### Task 3: WebAudio DrumEngine & LoopAudioEngine Integration

**Files:**
- Create: `frontend/src/audio/drums/drumEngine.ts`
- Modify: `frontend/src/audio/engine.ts`
- Create: `frontend/src/audio/drums/drumEngine.test.ts`
- Modify: `frontend/src/audio/engine.test.ts`

- [ ] **Step 1:** Write failing tests in `frontend/src/audio/drums/drumEngine.test.ts` and `frontend/src/audio/engine.test.ts`.
- [ ] **Step 2:** Run Vitest on both files — verify FAIL.
- [ ] **Step 3:** Implement `DrumEngine` (lazy buffer caching, choke, panning, all 6 FX presets including tempo-synced dub delay, smooth volume, clean stop/dispose) and integrate into `LoopAudioEngine`.
- [ ] **Step 4:** Run `npm --prefix frontend run test -- src/audio/drums/drumEngine.test.ts src/audio/engine.test.ts` — verify PASS.
- [ ] **Step 5:** Commit on `feat/genre-drum-companion`.

---

### Task 4: Backend Saved Arrangements Schema & Legacy Compatibility

**Files:**
- Modify: `backend/src/bar1_backend/schemas.py`
- Modify: `backend/src/bar1_backend/arrangements.py`
- Modify: `backend/src/bar1_backend/main.py`
- Modify: `backend/tests/test_arrangements.py`
- Modify: `backend/tests/test_api.py`

- [ ] **Step 1:** Write failing tests for `drums_enabled`, `drum_variation`, `drum_volume` persistence/validation and legacy `metronome_enabled` JSON reading.
- [ ] **Step 2:** Run `uv run --directory backend pytest tests/test_arrangements.py tests/test_api.py -v` — verify FAIL.
- [ ] **Step 3:** Update `schemas.py`, `arrangements.py`, `main.py`.
- [ ] **Step 4:** Run `uv run --directory backend pytest tests/test_arrangements.py tests/test_api.py -v` — verify PASS.
- [ ] **Step 5:** Commit on `feat/genre-drum-companion`.

---

### Task 5: Frontend Store, API Client, Toolbar UI, & App Wiring

**Files:**
- Modify: `frontend/src/types/music.ts`
- Modify: `frontend/src/api/client.ts`
- Modify: `frontend/src/state/useLoopStore.ts`
- Modify: `frontend/src/components/Toolbar.tsx`
- Modify: `frontend/src/App.tsx`
- Modify: `frontend/src/api/client.test.ts`
- Modify: `frontend/src/state/useLoopStore.test.ts`
- Modify: `frontend/src/components/Toolbar.test.tsx`
- Modify: `frontend/src/App.test.tsx`

- [ ] **Step 1:** Update tests in `client.test.ts`, `useLoopStore.test.ts`, `Toolbar.test.tsx`, `App.test.tsx`.
- [ ] **Step 2:** Run Vitest on those 4 files — verify FAIL.
- [ ] **Step 3:** Implement store, types, client, Toolbar inline Drums cluster, and App Play/Spacebar wiring.
- [ ] **Step 4:** Run Vitest on those 4 files — verify PASS.
- [ ] **Step 5:** Commit on `feat/genre-drum-companion`.

---

### Task 6: Whole-Branch Code Review & Full Verification

- [ ] **Step 1:** Run `uv run scripts/check.py` (all checks green, 80%+ coverage, build succeeds with `frontend/dist/drums/`).
- [ ] **Step 2:** Dispatch fresh `research` subagent to review `git diff main..HEAD`.
- [ ] **Step 3:** Fix any Critical/Important review findings with TDD, commit, and re-run `uv run scripts/check.py`.
- [ ] **Step 4:** Report results and stop on `feat/genre-drum-companion` for user auditioning.
