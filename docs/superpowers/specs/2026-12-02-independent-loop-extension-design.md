# MIDI_Comp — Independent Per-Track Loop Extension (4 → 8 Bars)

Date: 2026-12-02
Status: Approved

## Intent and why

Let musicians extend any 4-bar track independently to 8 bars with a musical A → A' variation—keeping bars 1–4 verbatim while composing a complementary variation in bars 5–8—while other 4-bar tracks continue looping seamlessly underneath. This mirrors real music-making workflow: lock in a 4-bar groove, then evolve selected layers over 8 bars so the loop stays interesting instead of sounding identically repetitive.

## Goals

- Give every track its own independent bar length (`bars: 4 | 8`).
- Provide a one-click `+4` control on every 4-bar track row to extend it to 8 bars via AI variation, keeping bars 1–4 intact verbatim and generating bars 5–8 in harmonic and rhythmic lock with the rest of the rack.
- Play mixed 4-bar and 8-bar tracks together seamlessly: when any track is 8 bars, playback runs an 8-bar cycle with 4-bar tracks wrapping every 16 beats so they loop twice per cycle.
- Show an aligned 8-bar timeline in the Channel Rack whenever any track (or the session setting) is 8 bars, rendering unextended 4-bar tracks with solid notes in bars 1–4 and a dimmed loop-repeat preview in bars 5–8 under a single unified playhead.
- Keep `Export Full MIDI` faithful to playback (tiling 4-bar tracks across 8 bars when the export includes an 8-bar track) while single-track `.mid` export preserves that track's own length (`4` or `8` bars).
- Support `Undo` to revert an extended 8-bar track back to its original 4-bar state, and ensure `Refine` and `Regenerate` preserve each track's own length (`4` or `8`).

## Non-goals / Anti-goals

- No extending beyond 8 bars (no 12-bar or 16-bar loops; the 32-beat ceiling stays intact).
- No prompted variation popover, variation style selector, or separate trim-to-4-bars button beyond `Undo`.
- No LLM re-emission of bars 1–4 during extend (bars 1–4 must never drift or lose notes).
- No polyrhythmic / odd bar lengths (only 4 and 8 bars).
- No playback/export mismatch or silent truncation when toggling the toolbar `4 Bars / 8 Bars` control.

## Constraints

- Existing stack (React 19 + TypeScript + Tailwind v4 + lucide-react + smplr; FastAPI + Pydantic + mido + OpenRouter backend); no new dependencies.
- Backwards-compatible persistence and API schemas: existing `localStorage` sessions and callers omitting `TrackData.bars` must migrate cleanly without crashing or truncating 8-bar notes.
- Preserve FL Channel Rack visual density, keyboard accessibility (`aria-label`s, `stopPropagation` on row buttons), and all existing tests.

## Approaches considered

1. **Dedicated `POST /api/tracks/extend` endpoint generating only bars 5–8 + verbatim splice (chosen):**
   - Adds `bars: 4 | 8` to `TrackData`, adds `POST /api/tracks/extend`, prompts the LLM for only bars `"5".."8"` given the track's bars 1–4 and tiled 8-bar companion context, and splices those notes directly onto the untouched bars 1–4.
   - **Tradeoffs:** Adds one small backend endpoint/prompt/parser path, in exchange for guaranteed verbatim preservation of bars 1–4, ~half the output tokens and latency, and zero risk of Jev misrouting an extend to `repeat_first_half`.
2. **Reuse `POST /api/tracks/refine` with a synthetic "extend to 8 bars" prompt (rejected):**
   - Avoids a new route, but LLMs routinely drift or alter bars 1–4 when re-emitting all 8 bars, doubles output tokens/latency, and requires bypassing Jev's refine classifier anyway.
3. **Client-side algorithmic variation without an LLM (rejected):**
   - Instant and zero API cost, but rule-based mutations sound mechanical and easily clash harmonically across genres, basslines, chords, and melodies.

## Key design decisions

### 1. Data model and backwards compatibility
- **Backend (`schemas.py`):** Add `bars: LoopBars = DEFAULT_LOOP_BARS` to `TrackData`. When `bars` is omitted in incoming JSON/dict input, infer `8` if any note has `start_beat >= 16.0`, else `4` (my call: keeps legacy payloads and existing tests safe without breaking explicit `bars=4` or `bars=8`).
- **Frontend (`types/music.ts`, `useLoopStore.ts`):** Add `bars: LoopBars` to `TrackData`. On `loadInitialState()`, normalize any stored track (and `undoByTrackId` snapshot) missing `bars` by inferring `8` if `notes.some(n => n.start_beat >= 16)`, else `mergedSettings.bars`.

### 2. Master timeline vs. new-track default
- `settings.bars` (`4` or `8`, controlled by the Toolbar `4 Bars | 8 Bars` toggle) remains the length used for **newly generated** tracks.
- Compute `masterBars: LoopBars = settings.bars === 8 || tracks.some(t => t.bars === 8) ? 8 : 4` (my call: toggling the toolbar back to `4 Bars` never chops or hides an existing 8-bar track, while setting the toolbar to `8 Bars` still exposes an 8-bar chord chart ahead of generating an 8-bar part).
- `ChannelRack` heading (`CHANNEL RACK — {masterBars} BARS`), chord bar row (`masterBars` cells; `Suggest Chords` requests `masterBars`; `updateChordBar` grows the chord array to `Math.max(settings.bars, barIndex + 1)`), transport LCD (`formatBarBeat`), and `LoopAudioEngine` cycle length all follow `masterBars`.

### 3. Audio scheduler and playback (`scheduler.ts`, `engine.ts`)
- `LoopAudioEngine` computes `masterBeats = barsToBeats(masterBars)` (16 or 32 beats) from `state.bars` and `state.tracks`.
- `collectEventsInWindow` schedules each track independently against its own `trackBeats = barsToBeats(track.bars)`:
  - Notes with `start_beat >= trackBeats` are ignored.
  - Swing is applied to `note.start_beat`, and the onset wraps modulo `trackBeats` against `wrapBeat(windowStartBeat, trackBeats)`.
  - Because `masterBeats` (16 or 32) is always an integer multiple of every track's `trackBeats` (16 or 32), anchor-beat normalization by multiples of `masterBeats` preserves phase for all tracks.
  - Extending a track mid-playback smoothly expands `masterBeats` from 16 to 32 without stopping or restarting audio.

### 4. Backend extend endpoint (`POST /api/tracks/extend`)
- **Request (`ExtendTrackRequest`):** `settings: LoopSettings`, `target_track: TrackData`, `other_tracks: list[TrackData] = []`, `model: str | None = None`, `reference_id: str | None = None`.
  - Reject with HTTP `400` if `target_track.bars != 4`.
- **Response:** `TrackGenerationResponse` (`{ track: TrackData, usage: UsageStats }`).
- **Context preparation:**
  - Chord chart: build an 8-bar chart from `settings.chords`; if bars 5–8 are empty while bars 1–4 contain chords, mirror bars 1–4 into bars 5–8 so the LLM sees the repeating progression (my call).
  - Companion tracks: expand any 4-bar track in `other_tracks` across bars 1–8 in compact JSON context (mirroring bars 1–4 into bars 5–8 and noting `"bars": 4` / looping) so the LLM locks to what actually plays during bars 5–8.
  - Genre pack & reference MIDI anchor: resolve using `settings.genre` (if not `"auto"`) and `reference_id`, matching `refine_track`. Skip Jev routing (my call: extend is always creative, saving a network round-trip).
- **LLM contract & repair:**
  - Dedicated system/user prompt instructing the LLM to return JSON containing `"musical_summary"` and `"bars"` with **only keys `"5"`, `"6"`, `"7"`, `"8"`** (4/4 beats `[0.0, 4.0)`), keeping the track's instrument, range, groove, and motif recognizable while introducing a tasteful A' variation and bar-8 turnaround back into bar 1.
  - Reuse the 1-shot repair retry if bars 5–8 fail JSON validation or yield zero valid notes.
- **Verbatim splicing:**
  - Keep original bars 1–4 notes (`start_beat < 16.0`, clamping duration to `<= 16.0 - start_beat` only if a note overhung beat 16).
  - Append parsed bars 5–8 notes (`start_beat` in `[16.0, 32.0)`, clamped to `32.0 - start_beat`), sorted by `(start_beat, midi)`.
  - Preserve `id`, `name`, `instrument_id`, `prompt`, `muted`, `solo`, `volume`; set `bars = 8`; update `musical_summary` (falling back to the existing summary if empty).

### 5. Interaction with Generate, Refine, Regenerate, and MIDI export
- **Generate (`POST /api/tracks/generate`):** Sets returned `track.bars = settings.bars`. When `settings.bars == 8`, expands any 4-bar tracks in `existing_tracks` across bars 1–8 in LLM context so the new 8-bar track aligns with looping 4-bar layers.
- **Refine (`POST /api/tracks/refine`):** Uses `target_track.bars` (not `settings.bars`) for prompt bar count, compact serialization, LLM normalization, and Jev deterministic transforms (`apply_deterministic_transform`), returning `bars = target_track.bars`. Also expands 4-bar companion tracks to 8 bars in context when refining an 8-bar track.
- **Regenerate (frontend):** Calls `generateTrack` with `settings: { ...store.settings, bars: track.bars }` so regenerating an 8-bar track keeps it 8 bars even if the toolbar is set to `4 Bars`.
- **MIDI export (`midi_compiler.py`):**
  - `compile_loop_midi`: `export_bars = max(track.bars for track in selected)`. Tracks with `track.bars < export_bars` have their grooved 4-bar notes tiled across `export_bars // track.bars` cycles (offset by `+16.0` beats) so DAW export matches live playback.
  - `compile_track_midi`: compiles at `track.bars` (4 bars for a 4-bar track, 8 bars for an 8-bar track), ignoring other tracks and toolbar default.

### 6. Channel Rack & Row UI
- **`NoteStrip`:** Accepts `trackBars: LoopBars` and `displayBars: LoopBars` (the rack's `masterBars`).
  - When `trackBars === displayBars`: renders normally across `displayBars` with the unified playhead.
  - When `trackBars === 4` and `displayBars === 8`: renders real notes in bars 1–4, a vertical dashed repeat divider at bar 5, and a subtly shaded ghosted repeat of bars 1–4 in bars 5–8 (dimmed note opacity and repeat bar indicators) under the same 8-bar playhead.
- **`ChannelRow`:**
  - Compact length/extend slot placed alongside the octave stepper and action cluster:
    - On 4-bar tracks: one-click `+4` button (`aria-label="Extend <name> to 8 bars"`, `title="Extend to 8 bars with AI variation"`), disabled while that row is busy.
    - On 8-bar tracks: compact static `8B` badge of matching width so row columns stay aligned (my call).
  - Row busy state tracks `extendingTrackIds` alongside `refiningTrackIds` / `regeneratingTrackIds`, showing `Extending <name>` on the spinner overlay and disabling mutating controls (`+4`, `−`/`+`, `↻`, `↶`, `🗑`, and ComposerDock Refine if selected).
  - Completing extend replaces the track in place via `replaceTrackContentWithUndo` (preserving latest `id`, `muted`, `solo`, `volume`; saving the 4-bar version in `Undo`; no-op if deleted while in flight) and updates `lastUsage`.
- **`ComposerDock`:** When a track is selected for Refine, display its bar count (`4 bars` / `8 bars`) in the metadata strip and base the refine placeholder on `selectedTrack.bars`.

## Left to the builder

- Exact helper names and module boundaries (e.g., tiling helpers in `theory.py` / `midi_compiler.py`, `normalize_extend_bars` helper in `theory.py`).
- Exact Tailwind styling, opacity values, and SVG details for the ghosted bars 5–8 repeat region in `NoteStrip` and the `+4` / `8B` slot in `ChannelRow`.
- Chord bar placeholder treatment for empty bars 5–8 when bars 1–4 are populated (e.g., showing the mirrored chord as a dimmed placeholder vs. `—`).
- Test organization (TDD across backend unit/API/MIDI-compiler tests and frontend scheduler/engine/store/component/App integration tests).
