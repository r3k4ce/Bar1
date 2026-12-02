# MIDI_Comp — Per-Part Octave Shift & Regenerate

Date: 2026-12-02
Status: Approved

## Intent and why

Give users two fast per-part studio controls directly in the Channel Rack: shifting any part's MIDI up or down by octaves (to fix register clashes or audition ranges live) and regenerating a part from scratch in place without deleting and retyping its prompt.

## Goals

- Shift any part's notes ±12 semitones in one click, updating playback, MIDI export, and future AI context immediately.
- Show each part's current pitch range (`C3–G4`, or `C4` for a single pitch) alongside `−` / `+` buttons so register changes are immediately visible despite `NoteStrip` auto-scaling.
- Regenerate any part in place via a fresh take from its original prompt, locked instrument, current loop settings (key, mode, BPM, bars, genre, chords), and the other tracks as context—preserving its slot, `id`, `volume`, `muted`, `solo`, and saving the previous take in `Undo`.
- Preserve `track.prompt` across refinements so regenerating after a refine still uses the original generation prompt.

## Non-goals / Anti-goals

- No semitone transposition, no per-note piano-roll editing, no separate regenerate-variation prompt mode.
- No silent no-op clicks (disable `−` / `+` at bounds; disable mutating row buttons while that row is busy).
- No dead controls or playback/export pitch mismatch.

## Constraints

- Existing stack (React 19 + TS + Tailwind v4 + lucide-react; FastAPI + Pydantic backend); no new dependencies.
- Keep FL Channel Rack density, accessibility (`aria-label`s, keyboard reachable, `stopPropagation` so row buttons don't toggle selection), and all existing tests passing.

## Approaches considered

1. **Client-side note transposition + reuse `/api/tracks/generate` (chosen):** Mutate `track.notes` (`midi` and `pitch`) in the store within MIDI `12..127` (`C0..G9`), reuse `POST /api/tracks/generate` for fresh-take regeneration, and stop backend refine from overwriting `track.prompt`. Smallest surface area, zero schema/persistence migration, and playback/export/AI context never drift.
2. **Non-destructive `octave_offset` field + dedicated `POST /api/tracks/regenerate` endpoint (rejected):** Adds explicit relative offset tracking, but requires syncing 4+ consumers across Python and TypeScript, migrating `localStorage`, and diverging from how AI `"drop an octave"` already updates `track.notes`.

## Key details

- **Row layout:** `[●] [S] (vol)  Name · Instrument  [ ▓▓ NoteStrip ▓▓ ]  [− C3–G4 +]  [↻] [↶] [↓] [🗑]`
  - Always-visible compact octave stepper (`−`, mono pitch-range readout, `+`) before the always-visible action cluster (`Regenerate`, `Undo`, `Download .mid`, `Delete`).
- **Octave bounds & undo:** Disable `−` when `minMidi - 12 < 12` (`C0`) and `+` when `maxMidi + 12 > 127` (`G9`), or when notes are empty / row is busy. Octave shifts do **not** overwrite the single-slot `Undo` snapshot (since they are 1-click reversible), keeping `Undo` for AI Refine/Regenerate.
- **Regenerate behavior:** Calls `generateTrack` with `prompt: track.prompt.trim() || track.musical_summary.trim() || track.name`, `instrument_id: track.instrument_id`, `existing_tracks: otherTracks`, current `settings`, `effectiveModel`, and `selectedReferenceId`. Uses the per-row busy overlay (`Regenerating <name>`) and disables `−`/`+`/`↻`/`↶`/`🗑` (plus dock Refine if selected) while in flight. On completion, replaces the track in place while preserving the *latest* `id`, `muted`, `solo`, `volume` (and ignores the result cleanly if the track was deleted while in flight), records the old take in `Undo`, and updates usage stats.
- **Backend prompt preservation:** In `openrouter.py` (`refine_track`) and `theory.py` (`apply_deterministic_transform`), keep `target_track.prompt` when non-empty instead of overwriting it with `refinement_prompt`.

## Left to the builder

- Exact helper module naming (`frontend/src/music/pitch.ts`), Tailwind micro-spacing, and test organization (TDD across backend + frontend unit/component/integration tests).
