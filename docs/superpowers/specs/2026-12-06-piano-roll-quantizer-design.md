# Bar1 — Per-Track Piano Roll & Quantizer (Design)

Date: 2026-12-06
Status: Approved by user
Size: Project (frontend-only MIDI editor + quantizer + audio note auditioning)

## Intent & Why

Generated MIDI parts in Bar1 can land slightly off-grid or need hands-on rhythmic and melodic tweaks. A lightweight per-track Piano Roll solves both getting notes tightly onto the grid (via Quantize and grid snapping) and editing notes directly—dragging, multi-selecting, resizing, adding/deleting, and nudging slightly off-grid for feel—without leaving the loop or re-prompting the AI.

## Goals, Non-Goals & Anti-Goals

- **Goals**:
  - Docked per-track Piano Roll inside `<main>` (**Approach A**), opening **Expanded** by default (full `<main>` height) with a one-click **Split** toggle to show the Channel Rack above it (`~42%` max-height rack / `flex-1` roll) and `×`/`Esc` to close.
  - Multi-note editing: click, Shift+click, marquee box, `Ctrl/Cmd+A` selection; drag in time & pitch preserving relative offsets; right-edge duration resize; double-click empty space to add; `Delete`/`Backspace` or right-click to delete.
  - Grid, Snap & Quantize: grid selector (`1/4`, `1/8`, `1/16`, `1/8T`, `1/16T`, default `1/16`), **Snap** toggle (default ON), hold-`Alt` free off-grid override, keyboard nudging/transposing, and **Quantize** (selected notes, or all notes if none selected).
  - Studio integration: live playhead synced to `currentBeat`, active **Key & Mode** scale-row shading (default ON), SoundFont note auditioning on click/drag/create/piano-key click without stopping playback, multi-step per-track Undo, and seamless sync with live playback, saved arrangements, and `.mid` export.
- **Non-Goals**: No backend API changes, no new endpoints, no new runtime npm dependencies, no velocity/CC lanes, no multi-track ghost-note overlay, no horizontal zoom bar in v1, and no baking of global Swing/Humanize into `track.notes` (global Swing remains non-destructive in `scheduler.ts` and `midi_compiler.py`).
- **Anti-Goals**:
  - Breaking global `Space`-to-play while editing in the Piano Roll.
  - Pushing noisy undo snapshots on every mousemove frame (edits preview locally and commit one undo snapshot on pointer-up).
  - Leaving notes outside `[0, trackBeats)`, durations `< 0.0625`, MIDI outside `[12, 127]`, or duplicate identical `(midi, start_beat)` notes after quantize.
  - Dead or decorative UI controls.

## Constraints

- Existing stack: React 19, TypeScript 5.9, Vite 8, Tailwind CSS v4, `lucide-react`, `smplr`. Zero new runtime deps.
- `NoteEvent` schema (`{ midi, pitch, start_beat, duration_beats, velocity }`) stays unchanged in `TrackData`, `localStorage`, and backend payloads (no persisted note IDs).
- Bounds: `MIN_DURATION_BEATS = 0.0625`, `MIN_TRANSPOSE_MIDI = 12` (C0), `MAX_TRANSPOSE_MIDI = 127` (G9).
- All edits preserve valid `TrackData` / `NoteEvent` invariants for backend Pydantic validation (`0 <= start_beat < trackBeats`, `start_beat + duration_beats <= trackBeats`, `velocity` in `1..127`, `pitch === midiToPitch(midi)`).

## Approaches Considered

1. **Approach A — Docked panel below Channel Rack, Expanded by default *(Chosen)***: Opens full `<main>` height immediately for generous pitch space, with a Split toggle when you want Channel Rack mute/solo/chords visible above while editing.
2. **Approach B — Main-pane view swap only**: Full height, but no way to see or mute/solo other tracks alongside the roll.
3. **Approach C — Modal `<dialog>` overlay**: Zero layout shift, but blocks the Toolbar (BPM/Swing/Drums) and Channel Rack.

## Detailed Design

### 1. Opening, Closing, Layout & Track State
- **Entry points**: Dedicated Piano Roll edit button on each `ChannelRow` (disabled while busy) + double-clicking a track's `NoteStrip`.
- **Expanded vs. Split**: Opens Expanded (`pianoRollExpanded = true`) filling `<main>`; clicking **Split** reveals the scrollable Channel Rack above (`max-h-[42%]`) and Piano Roll below (`flex-1`). Clicking **Close** (`×`) or `Esc` (when no notes are selected) returns to the Channel Rack.
- **Selection & lifecycle**: Opening a track also selects it in the Composer Dock (`selectedTrackId`). A track switcher in the Piano Roll header lets you jump between parts while Expanded. Deleting the edited track, resetting the loop, or loading an arrangement closes the roll; busy states (`refine`/`regenerate`/`extend`) overlay and disable editing for that track.

### 2. Header Controls
Single FL-styled control bar:
- **Left**: Track accent dot, track switcher (`name · instrument`), and `4B`/`8B` badge.
- **Center**: Grid select (`1/4`, `1/8`, `1/16`, `1/8T`, `1/16T`), **Snap** toggle (`aria-pressed`), **Quantize** button (`Quantize` or `Quantize (N)`), **Scale** shading toggle (`aria-pressed`), and **Undo** button.
- **Right**: **Split / Expand** toggle and **Close** (`×`).

### 3. Grid, Pitch Range & Visuals
- **Pitch range**: `C1–C7` (MIDI `24–96`) by default, auto-expanding up to `C0–G9` (`12–127`) if the track contains notes outside that range; auto-scrolls on open/switch to center on the track's median pitch (or C4 if empty).
- **Left piano keyboard gutter** (sticky): white/black key styling, `C` octave labels, clickable keys to audition pitches.
- **Top bar/beat ruler** (sticky): bar numbers (`1..track.bars`), beat ticks, subdivision grid lines matching the active Grid.
- **Scale shading** (default ON): subtle row tint for in-scale pitches of `settings.key_root` + `settings.key_mode`, with a subtle root marker on the gutter.
- **Notes & playhead**: Track accent color matching `ChannelRow`, selected highlight border, right-edge resize handle, and live green playhead (`wrapBeat(currentBeat, trackBeats)`).

### 4. Editing, Quantize & Shortcuts
- **Select**: Click note, Shift+click toggle, drag empty grid for marquee box (Shift+marquee adds), `Ctrl/Cmd+A` select all, click empty grid to clear.
- **Drag move**: Moves all selected notes together. With Snap ON (and `Alt` not held), the grabbed anchor note snaps to the nearest grid line and all selected notes move by that same delta (preserving chord/groove offsets). With Snap OFF or `Alt` held, moves freely off-grid. Group-clamped to `[0, trackBeats)` and MIDI `[12, 127]`. Auditions pitch when the anchor's MIDI note changes. Commits one undo step on pointer-up.
- **Resize**: Right-edge drag adjusts duration (applied across multi-selection, snapped to grid unless Snap OFF / `Alt` held, clamped to `[0.0625, trackBeats - start_beat]`). Commits on pointer-up.
- **Add / Delete**: Double-click empty cell adds a note (`duration = grid step`, `velocity = 92`) and auditions it. `Delete`/`Backspace` or right-click deletes and commits.
- **Quantize (`Q`)**: Snaps target notes' `start_beat` to the nearest multiple of the active grid (`1/4=1`, `1/8=0.5`, `1/16=0.25`, `1/8T=1/3`, `1/16T=1/6`), clamped to the last grid line `< trackBeats`. Preserves durations (clamped to loop end), deduplicates identical `(midi, start_beat)` collisions (keeping the longer note, tie-break louder), and skips undo if nothing changed.
- **Keyboard shortcuts** (inactive in text inputs and when `ArrangementsDialog` is open or track is busy): `Delete`/`Backspace`, `Ctrl/Cmd+A`, `Ctrl/Cmd+Z`, `←`/`→` nudge (`±step` when Snap ON, `±0.0625` beat fine step when Snap OFF or `Alt` held), `↑`/`↓` transpose `±1` semitone (`Shift` = `±1` octave), `Q` quantize, `Esc` deselect → close. `Space` keeps toggling Play/Stop globally.

### 5. Store & Audio Integration
- **`useLoopStore`**: Keeps `NoteEvent` unchanged; adds a bounded in-memory per-track undo stack (20 steps) while keeping persisted `undoByTrackId` top-of-stack backwards-compatible, plus `updateTrackNotesWithUndo(trackId, notes)`.
- **`LoopAudioEngine`**: Adds `previewNote(instrumentId, midi, velocity, durationSec)` to audition notes on the track's SoundFont without stopping active loop playback.

## Calls Made on the User's Behalf
- **Grid options**: `1/4`, `1/8`, `1/16` (default), `1/8T`, `1/16T`.
- **Off-grid workflow**: Snap toggle (default ON) + hold `Alt` during drag/resize/add to bypass snap + `←`/`→` fine `1/64`-beat nudging when Snap is OFF or `Alt` is held.
- **Quantize**: snaps note start times only (preserving durations), targets selected notes or all notes if none selected, and deduplicates overlapping collisions.
- **Add/delete gestures**: double-click empty cell to add (velocity `92`, length = active grid step), right-click or `Delete`/`Backspace` to delete.
- **Undo**: upgraded to a 20-step per-track in-memory stack so multiple piano roll edits can be undone sequentially.
