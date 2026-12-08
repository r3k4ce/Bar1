# Layer Bar Locking Design

**Date:** 2026-12-07
**Approach:** Prompt-Guided + Deterministic Python Bar Splicing (Approach 1) with Option A UI

## Overview
Add per-bar locking for individual layers and all layers at once so users can lock selected bars and regenerate, refine, or re-sync unlocked bars while keeping locked bars verbatim. Manual edits (Piano Roll editing, octave shift) remain unrestricted.

---

## 1. Data Model & Persistence
- **Backend (`TrackData` in `backend/src/bar1_backend/schemas.py`):**
  - `locked_bars: list[int] = Field(default_factory=list)` (0-indexed bar indices).
  - Normalized via `@field_validator("locked_bars", mode="before")` (`None -> []`) and `@model_validator(mode="after")` (`sorted({b for b in self.locked_bars if 0 <= b < self.bars})`).
- **Frontend (`TrackData` in `frontend/src/types/music.ts`):**
  - `locked_bars?: number[]` persisted in `localStorage` and saved arrangements.
- **Store (`frontend/src/state/useLoopStore.ts`):**
  - Normalize `locked_bars` on load/hydration (deduplicated, sorted integers `< track.bars`).
  - Preserve `locked_bars` in `mergeReplacedTrack` across Regenerate, Refine, Extend, and Re-sync.
  - Clone `locked_bars` in `buildDuplicatedTrack`.
  - Expose `toggleTrackBarLock(trackId, barIndex)`, `toggleAllTracksBarLock(barIndex)` (toggles all eligible tracks where `barIndex < track.bars`), and `clearAllTrackBarLocks()`.

---

## 2. Backend Splicing & Generation Engine
- **Deterministic Splicing (`splice_locked_bars` in `backend/src/bar1_backend/theory.py`):**
  - Partition notes by `bar_index = int(note.start_beat // 4)`.
  - Keep every note from `original_notes` starting in a locked bar verbatim.
  - Keep every note from `generated_notes` starting in an unlocked bar, clamping `duration_beats` so it does not sustain across into an immediately following locked bar (`next_locked * 4 - note.start_beat`, dropping if `< MIN_DURATION_BEATS`).
  - Sort combined notes by `(start_beat, midi, -duration_beats)`.
- **Prompt Guidance & LLM Refine (`prompts.py`, `openrouter.py`):**
  - Inject `LOCKED BARS (DO NOT MODIFY)` and `UNLOCKED BARS (EDIT FREELY)` guidance into `build_refine_user_prompt` when `target_track.locked_bars` is non-empty.
  - Run `splice_locked_bars` after `_complete_with_repair` in `OpenRouterClient.refine_track` as a hard guarantee.
- **Endpoints (`backend/src/bar1_backend/main.py`):**
  - `POST /api/tracks/refine`: reject all-locked tracks with HTTP 400; splice locked bars back after both Jev deterministic transforms and LLM refinement.
  - `POST /api/tracks/extend`: preserve `locked_bars` on extended 8-bar tracks.
  - `POST /api/tracks/resync`: skip fully-locked tracks (`skipped_track_ids`); seed symbolic context with fully-locked symbolic tracks; splice locked bars on symbolic and AI tracks.
  - `POST /api/tracks/regenerate-unlocked`:
    - Supports rack-level regeneration (`target_track_ids=None`) and single-track partial regeneration (`target_track_ids=[id]`).
    - Skips fully-locked tracks (`skipped_track_ids`).
    - Runs symbolic layers first in dependency order with `variation` so unlocked bars generate fresh patterns, then splices locked bars.
    - Runs AI layers in parallel (`asyncio.gather`) using updated backing layers as context (`generate_track` if 0 locked bars, `refine_track` with fresh-unlocked instruction + splicing if partially locked).

---

## 3. Frontend UI (Option A)
- **Per-Track Locks (`NoteStrip.tsx`, `ChannelRow.tsx`):**
  - Locked bars display a warm amber wash + 2px top accent inside `NoteStrip`.
  - Real bars (`0..trackBars-1`) render a compact padlock button in the top-right corner (`Lock/Unlock Bar N of <track>`), always visible when locked and revealed on hover/focus when unlocked; stops click and double-click propagation.
  - Single-track Regenerate disables when all bars are locked, and routes partially-locked tracks through `/api/tracks/regenerate-unlocked`.
- **Aligned `LAYER BARS` Strip (`ChannelRack.tsx`):**
  - Shared left (`212px`) and right (`242px`) column widths with `ChannelRow` keep bar columns aligned directly above every `NoteStrip`.
  - Shows 3-state all-layer bar toggles (`Lock/Unlock Bar N on all layers`: none, mixed, all), **`↻ Regen Unlocked`** (enabled when at least one bar is locked and at least one bar is unlocked), and **`Unlock All`**.
- **Piano Roll Ruler (`PianoRoll.tsx`):**
  - Non-nested sibling padlock toggle alongside each `Play from Bar N` seek button, plus a subtle amber column tint in locked bars of the note grid (manual note editing remains unrestricted).
- **Composer Refine Guardrail (`ComposerDock.tsx`):**
  - Displays a `"Keeping locked bars N, M"` badge or `"All bars locked — unlock a bar to refine"` hint (and disables Refine submission when all bars are locked).
