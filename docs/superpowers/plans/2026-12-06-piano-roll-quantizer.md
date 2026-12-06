# Bar1 Per-Track Piano Roll & Quantizer — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a frontend-only, FL-styled per-track Piano Roll & Quantizer to Bar1 that opens Expanded by default inside `<main>` (with a one-click Split toggle to show the Channel Rack above it), supports multi-select, drag move, duration resize, add/delete, grid snap + off-grid free movement (`Snap` toggle and `Alt` bypass), `1/4`–`1/16T` quantization, active Key & Mode scale-row shading, live playhead, SoundFont note auditioning without stopping playback, and multi-step per-track Undo.

**Architecture:** Pure music/editing logic lives in three focused modules under `frontend/src/music/` (`scales.ts`, `quantize.ts`, `pianoRollOps.ts`) with zero runtime dependencies. `useLoopStore.ts` upgrades per-track undo to a 20-step in-memory stack while preserving backwards-compatible `undoByTrackId` persistence, and `LoopAudioEngine` adds `previewNote()` for non-interrupting pitch auditioning. `PianoRoll.tsx` renders the sticky keyboard + ruler + interactive note grid using pointer events and local draft preview state (committing one undoable update on pointer-up), wired into `ChannelRow.tsx`, `ChannelRack.tsx`, and `App.tsx`.

**Tech Stack:** React 19, TypeScript 5.9, Vite 8, Tailwind CSS v4, `lucide-react`, `smplr`, Vitest (80% coverage threshold across statements/branches/functions/lines) + Testing Library + JSDOM.

**Spec:** `docs/superpowers/specs/2026-12-06-piano-roll-quantizer-design.md`

## Global Constraints
- Zero backend changes, zero new endpoints, zero new npm dependencies.
- `NoteEvent` shape (`{ midi, pitch, start_beat, duration_beats, velocity }`) stays unchanged in `TrackData`, `localStorage`, and backend payloads (no persisted note IDs).
- Bounds: `MIN_DURATION_BEATS = 0.0625`, `MIN_TRANSPOSE_MIDI = 12` (C0), `MAX_TRANSPOSE_MIDI = 127` (G9), `0 <= start_beat < trackBeats`, `start_beat + duration_beats <= trackBeats`, `velocity` in `1..127`, `pitch === midiToPitch(midi)`.
- Global `Space`-to-play shortcut in `App.tsx` MUST keep working while the Piano Roll is open.
- `npm --prefix frontend run test` enforces 80% coverage on statements, branches, functions, and lines.

## Review Focus
1. **Loop-end quantize boundary:** A note at beat `15.95` in a 4-bar (`16`-beat) loop quantized to `1/16` snaps to `15.75` (never `16.0`), preserving `start_beat < trackBeats`. (Task 1)
2. **Triplet precision & collision dedup:** Two notes at `0.31` and `0.35` on the same pitch quantized to `1/8T` (`1/3`) both land on `0.3333` and deduplicate to a single note keeping the longer (tie-break louder) note. (Task 1)
3. **Multi-note group clamping:** Dragging `[C4@0.0, G4@1.0]` left by `-0.5` beats clamps the shared `deltaBeat` to `0` so relative offsets stay intact; same for MIDI bounds `[12, 127]`. (Task 2)
4. **Non-interrupting & stale-safe note auditioning:** `previewNote()` while playing does NOT call `stop()`; rapid `previewNote()` calls during first-time SoundFont preload only play the most recent pitch once loaded. (Task 4)
5. **Shortcut & lifecycle safety:** Piano Roll keyboard shortcuts (`Delete`, `Q`, `Escape`, arrows, `Ctrl/Cmd+A`, `Ctrl/Cmd+Z`) are ignored when `ArrangementsDialog` is open, track is busy, or focus is inside an `INPUT`/`TEXTAREA`/`SELECT`; deleting the edited track, resetting the loop, or loading an arrangement closes the Piano Roll cleanly. (Tasks 5 & 7)

---

### Task 1: Scale Pitch Helpers & Quantizer Engine (`scales.ts`, `quantize.ts`)
**Files:**
- Create: `frontend/src/music/scales.ts`
- Create: `frontend/src/music/scales.test.ts`
- Create: `frontend/src/music/quantize.ts`
- Create: `frontend/src/music/quantize.test.ts`

**Interfaces:**
- Consumes: `KeyMode`, `NoteEvent` from `../types/music`.
- Produces (`scales.ts`): `rootToPitchClass(keyRoot: string): number`, `getScalePitchClasses(keyRoot: string, keyMode: KeyMode): ReadonlySet<number>`, `isPitchInScale(midi: number, keyRoot: string, keyMode: KeyMode): boolean`, `isBlackKey(midi: number): boolean`.
- Produces (`quantize.ts`): `QuantizeGrid`, `QuantizeGridOption`, `QUANTIZE_GRIDS`, `MIN_DURATION_BEATS`, `FINE_NUDGE_BEATS`, `getGridStepBeats`, `roundBeat`, `snapBeatToGrid`, `floorBeatToGrid`, `deduplicateAndSortNotes`, `quantizeNotes`.

- [ ] **Step 1:** Write failing tests in `frontend/src/music/scales.test.ts` and `frontend/src/music/quantize.test.ts` (including Review Focus #1 and #2).
- [ ] **Step 2:** Run `npm --prefix frontend exec vitest run src/music/scales.test.ts src/music/quantize.test.ts` and verify FAIL.
- [ ] **Step 3:** Implement `frontend/src/music/scales.ts` and `frontend/src/music/quantize.ts`.
- [ ] **Step 4:** Run `npm --prefix frontend exec vitest run src/music/scales.test.ts src/music/quantize.test.ts` and verify PASS.
- [ ] **Step 5:** Commit `feat(music): add scale helpers and rhythmic quantizer engine`.

---

### Task 2: Pure Piano Roll Edit Operations (`pianoRollOps.ts`)
**Files:**
- Create: `frontend/src/music/pianoRollOps.ts`
- Create: `frontend/src/music/pianoRollOps.test.ts`

**Interfaces:**
- Consumes: `NoteEvent`, `MIN_TRANSPOSE_MIDI`, `MAX_TRANSPOSE_MIDI`, `midiToPitch`, `MIN_DURATION_BEATS`, `deduplicateAndSortNotes`, `floorBeatToGrid`, `roundBeat`, `snapBeatToGrid`.
- Produces: `DEFAULT_NOTE_VELOCITY`, `DEFAULT_MIN_MIDI`, `DEFAULT_MAX_MIDI`, `PitchRange`, `computePitchRange`, `notesEqual`, `moveSelectedNotes`, `resizeSelectedNotes`, `nudgeSelectedNotes`, `transposeSelectedNotes`, `addNoteAt`, `deleteSelectedNotes`, `findNotesInMarquee`, `finalizeEditedNotes`.

- [ ] **Step 1:** Write failing tests in `frontend/src/music/pianoRollOps.test.ts` (including Review Focus #3).
- [ ] **Step 2:** Run `npm --prefix frontend exec vitest run src/music/pianoRollOps.test.ts` and verify FAIL.
- [ ] **Step 3:** Implement `frontend/src/music/pianoRollOps.ts`.
- [ ] **Step 4:** Run `npm --prefix frontend exec vitest run src/music/pianoRollOps.test.ts` and verify PASS.
- [ ] **Step 5:** Commit `feat(music): add pure piano roll note editing operations`.

---

### Task 3: Multi-Step Per-Track Undo & `updateTrackNotesWithUndo` in `useLoopStore.ts`
**Files:**
- Modify: `frontend/src/state/useLoopStore.ts`
- Modify: `frontend/src/state/useLoopStore.test.ts`

- [ ] **Step 1:** Write failing tests in `frontend/src/state/useLoopStore.test.ts` for `updateTrackNotesWithUndo`, 20-step stack, no-op filtering, stack clearing, and `localStorage` backwards compatibility.
- [ ] **Step 2:** Run `npm --prefix frontend exec vitest run src/state/useLoopStore.test.ts` and verify FAIL.
- [ ] **Step 3:** Implement multi-step undo stack + `updateTrackNotesWithUndo` in `frontend/src/state/useLoopStore.ts`.
- [ ] **Step 4:** Run `npm --prefix frontend exec vitest run src/state/useLoopStore.test.ts` and verify PASS.
- [ ] **Step 5:** Commit `feat(store): add multi-step per-track undo and note commit action`.

---

### Task 4: Non-Interrupting SoundFont Note Auditioning in `LoopAudioEngine`
**Files:**
- Modify: `frontend/src/audio/engine.ts`
- Modify: `frontend/src/audio/engine.test.ts`

- [ ] **Step 1:** Write failing tests in `frontend/src/audio/engine.test.ts` for `previewNote` (Review Focus #4).
- [ ] **Step 2:** Run `npm --prefix frontend exec vitest run src/audio/engine.test.ts` and verify FAIL.
- [ ] **Step 3:** Implement `previewNote` in `frontend/src/audio/engine.ts`.
- [ ] **Step 4:** Run `npm --prefix frontend exec vitest run src/audio/engine.test.ts` and verify PASS.
- [ ] **Step 5:** Commit `feat(audio): add non-interrupting previewNote auditioning to LoopAudioEngine`.

---

### Task 5: `PianoRoll` Component & Full Interaction Tests
**Files:**
- Create: `frontend/src/components/PianoRoll.tsx`
- Create: `frontend/src/components/PianoRoll.test.tsx`
- Modify: `frontend/src/components/ChannelRow.tsx` (export `ACCENT_PALETTE`)

- [ ] **Step 1:** Write failing tests in `frontend/src/components/PianoRoll.test.tsx` (including Review Focus #5).
- [ ] **Step 2:** Run `npm --prefix frontend exec vitest run src/components/PianoRoll.test.tsx` and verify FAIL.
- [ ] **Step 3:** Export `ACCENT_PALETTE` in `ChannelRow.tsx` and implement `frontend/src/components/PianoRoll.tsx`.
- [ ] **Step 4:** Run `npm --prefix frontend exec vitest run src/components/PianoRoll.test.tsx` and verify PASS.
- [ ] **Step 5:** Commit `feat(ui): add interactive PianoRoll component with quantizer and shortcuts`.

---

### Task 6: Wire Entry Points into `ChannelRow` and `ChannelRack`
**Files:**
- Modify: `frontend/src/components/ChannelRow.tsx`
- Modify: `frontend/src/components/ChannelRow.test.tsx`
- Modify: `frontend/src/components/ChannelRack.tsx`
- Modify: `frontend/src/components/ChannelRack.test.tsx`

- [ ] **Step 1:** Write failing tests in `ChannelRow.test.tsx` and `ChannelRack.test.tsx`.
- [ ] **Step 2:** Run `npm --prefix frontend exec vitest run src/components/ChannelRow.test.tsx src/components/ChannelRack.test.tsx` and verify FAIL.
- [ ] **Step 3:** Implement `isEditingNotes` and `onEditNotes` in `ChannelRow.tsx` and `ChannelRack.tsx`.
- [ ] **Step 4:** Run tests and verify PASS.
- [ ] **Step 5:** Commit `feat(ui): add piano roll entry button and double-click trigger on channel rows`.

---

### Task 7: Integrate Piano Roll (Expanded Default + Split Mode) in `App.tsx`
**Files:**
- Modify: `frontend/src/App.tsx`
- Modify: `frontend/src/App.test.tsx`

- [ ] **Step 1:** Add `previewNote` mock and integration tests in `frontend/src/App.test.tsx` (Expanded default, Split/Expand/Close, Quantize + Undo, `previewNote`, `Space` shortcut, track delete/reset lifecycle).
- [ ] **Step 2:** Run `npm --prefix frontend exec vitest run src/App.test.tsx` and verify FAIL.
- [ ] **Step 3:** Implement Piano Roll integration in `frontend/src/App.tsx`.
- [ ] **Step 4:** Run `npm --prefix frontend exec vitest run src/App.test.tsx` and verify PASS.
- [ ] **Step 5:** Commit `feat(app): integrate docked PianoRoll with expanded default and split toggle`.

---

### Task 8: Full Verification & Final Review
- [ ] **Step 1:** Run `uv run scripts/check.py` and verify 100% pass (backend ruff/pyright/pytest + frontend vitest coverage >= 80%, tsc, eslint, vite build).
- [ ] **Step 2:** Review `git log` and `git diff` against spec and Review Focus items.
