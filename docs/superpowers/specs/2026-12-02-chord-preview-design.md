# MIDI_Comp — Chord Progression Audio Preview

Date: 2026-12-02
Status: Approved (Option A — One-shot Play/Stop preview on CHORDS row)

## Intent and Why

Allow users to audition the shared `CHORDS` row (`Bar 1`–`Bar 4`/`8`) directly through the Soundfont engine before generating MIDI tracks, so they can hear and refine the progression before spending LLM calls.

## Goals, Non-Goals, and Anti-Goals

- **Goals:**
  - Add a compact `Play`/`Stop` toggle button inside the `CHORDS` label cell in `ChannelRack.tsx` (`aria-label="Preview chord progression"` / `"Stop chord preview"`), disabled when no visible bar has a chord symbol.
  - Parse standard chord symbols locally in TypeScript (`frontend/src/music/chords.ts`) — supporting major/minor triads, 6ths, 7ths, maj7, m7, m7b5, 9ths, 11ths, 13ths, `sus2`/`sus4`, `add9`, `dim`, `aug`, altered dominants (`7#9`, `7b9`, `7alt`), and slash bass (`G/B`) — with automatic 8-bar mirroring of bars 1–4 into blank bars 5–8 to match the UI placeholders and backend prompt builder.
  - Play one full pass of the progression at the session `BPM` and `displayBars` using `electric_piano_1` through `LoopAudioEngine`, highlighting the currently sounding bar cell and automatically resetting back to stopped state when the pass finishes.
  - Keep chord preview and main loop playback mutually exclusive (starting chord preview stops main playback; starting main playback or resetting/loading an arrangement stops chord preview).
- **Non-Goals:** No backend chord-preview endpoint; no separate chord volume/instrument picker; no persistent audio track added to the rack.
- **Anti-Goals:** Do not block audio start behind a network round-trip; do not leave orphan timers or lingering Soundfont voices when stopped early or unmounted; do not fail silently on unrecognizable chord symbols without disabling/guarding cleanly.

## Approaches

- **Option A — Dedicated one-shot Play/Stop preview on `CHORDS` row (Chosen):** Local TS chord-to-MIDI voicing + one-pass scheduled playback via `LoopAudioEngine` with active bar highlight. Instant response, zero backend latency, and isolated from track solo/mute/playhead state.
- **Option B — Continuous loop / backing track mode (Rejected):** Loops indefinitely and competes with track solo/mute and main transport state.

## Design Details & Calls Made

- **Chord Parser & Voicing (`frontend/src/music/chords.ts`):**
  - `expandChordChart(chords, bars)` mirrors bars 1–4 into blank bars 5–8 when `bars === 8`, matching `genres.py`.
  - `parseChordToMidiVoicing(symbol)` parses root + quality/extensions + optional `/bass` into MIDI notes (bass root/slash note in octave 3, upper voicing clustered smoothly in octaves 4–5). Returns `[]` for blank or unrecognized symbols.
- **Audio Engine (`frontend/src/audio/engine.ts`):**
  - Add `previewChords(chords, { bars, bpm, onBarChange, onComplete })` and `stopPreview()` (also invoked by `start()`, `stop()`, and `dispose()`).
  - Schedules `electric_piano_1` chord notes per non-empty bar (`duration = 3.85` beats, gentle rolled onset `+0.015s` per voice) and cleans up scheduled timeouts on stop/dispose.
  - Guard against a stale `startPreview` resuming after `stopPreview()` was clicked while `electric_piano_1` soundfonts were still loading (generation counter token).
- **UI & Wiring (`App.tsx`, `ChannelRack.tsx`):**
  - Add `isPreviewingChords`, `previewChordBarIndex`, and `onToggleChordPreview` props to `ChannelRack`.
  - Clicking the preview button when stopped starts the one-shot pass (and stops main playback if active); clicking again stops immediately.
  - Highlight the active `Bar N` cell with an orange ring/border while `previewChordBarIndex === idx`.
