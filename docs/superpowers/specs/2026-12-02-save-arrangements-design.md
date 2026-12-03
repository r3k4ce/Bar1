# MIDI_Comp — Save & Load Arrangements Library

Date: 2026-12-02
Status: Approved

## Intent and why

Let musicians save full multi-track arrangements (tracks, 4/8-bar lengths, notes, prompts, mixer state, key/mode, BPM, genre, groove, chords, and metronome setting) into a persistent studio library and reload them anytime—so hitting **New Loop** or experimenting with new ideas no longer overwrites previous work.

## Goals

- Persist named arrangements on the backend as validated JSON files under `backend/saved_arrangements/` (git-ignored), mirroring the existing disk-backed reference library pattern in `references.py`.
- Provide **Save** and **Library** controls right in Tier 1 of the studio header alongside `Export Full MIDI` and `New Loop`, plus an active-arrangement name indicator with an unsaved-changes marker (`*`).
- Support one-click overwrite **Save** for an already-named arrangement, a **Save / Save Current As…** naming flow for new arrangements or copies, and a **Library** modal to **Load**, **Rename**, and **Delete** saved arrangements.
- Protect against accidental work loss: confirm before loading over an unsaved workspace, and stop audio playback cleanly on load.
- Keep `localStorage` auto-save working for the active workspace across page reloads (including remembering which arrangement is open and whether it has unsaved edits).

## Non-goals / Anti-goals

- No cloud sync, user accounts, database server, or SQLite dependency.
- No `.json` file download/import UI (users can already access raw JSON files in `backend/saved_arrangements/` directly; keeping the UI focused on in-app Save & Library).
- No arrangement tags, folders, search bar, or version history/snapshots beyond **Save Current As…**.
- No overwriting or deleting without user intent (confirm before replacing unsaved changes on Load, and inline confirm on Delete).

## Constraints

- Existing stack (React 19 + TypeScript + Tailwind v4 + lucide-react; FastAPI + Pydantic backend); no new dependencies.
- Reuse native `<dialog>` modals (consistent with `Toolbar.tsx`'s reset dialog) and keyboard-accessible controls with explicit `aria-label`s.
- Validate all saved/loaded arrangements with existing `LoopSettings` and `TrackData` schemas (including legacy `TrackData.bars` inference).
- Guard file paths against path traversal and write arrangement JSON files atomically so crashes never leave corrupt files.

## Approaches considered

1. **Backend JSON file library under `backend/saved_arrangements/` (chosen):**
   - Adds `arrangements.py` with atomic JSON persistence and CRUD endpoints under `/api/arrangements`, while keeping browser `localStorage` for instant active-workspace auto-save.
   - **Tradeoffs:** Adds one small backend module and REST endpoints, in exchange for durable, browser-independent, human-readable JSON files validated by Pydantic.
2. **Browser `localStorage` only (rejected):**
   - Zero backend code, but wiped on browser cache clear, locked to one browser profile/port, capped at ~5 MB, and leaves no files on disk.
3. **Backend SQLite database (rejected):**
   - Overkill for dozens of personal loops, less transparent for manual backup/inspection than JSON files, and diverges from `references.py`'s file-library pattern.

## Key design decisions

### 1. Backend storage & schemas (`arrangements.py`, `schemas.py`, `main.py`)
- **Storage directory:** `backend/saved_arrangements/` (added to `.gitignore` as `saved_arrangements/`). `ArrangementLibrary(storage_dir: Path | None = None)` mirrors `ReferenceLibrary` and is resolved through a `_get_arrangement_library()` helper in `main.py` for `tmp_path` test isolation.
- **ID & path safety:** Generated IDs use `arr-{uuid4().hex[:12]}`. All `{arrangement_id}` lookups validate against `^[a-zA-Z0-9_-]{1,64}$` before touching the filesystem, raising HTTP `400` on invalid format and HTTP `404` when absent.
- **Atomic writes & resilient reads:** Writes go to a temporary file in the same directory followed by `os.replace(...)`. Listing scans `*.json`, skips corrupt/unparseable files with a warning log instead of failing the whole list, and sorts newest `updated_at` first.
- **Schemas (`schemas.py`):**
  - `SavedArrangementSummary`: `id`, `name`, `created_at`, `updated_at`, `key_root`, `key_mode`, `bpm`, `bars` (`max(settings.bars, *[t.bars for t in tracks])`), `genre`, `track_count`.
  - `SavedArrangement`: `id`, `name`, `created_at`, `updated_at`, `settings: LoopSettings`, `tracks: list[TrackData]`, `metronome_enabled: bool = False`.
  - `SaveArrangementRequest`: `name` (trimmed, 1..120 chars, non-blank), `settings`, `tracks`, `metronome_enabled: bool = False`.
  - `RenameArrangementRequest`: `name` (trimmed, 1..120 chars, non-blank).
- **Endpoints (`main.py`):**
  - `GET /api/arrangements` → `list[SavedArrangementSummary]`
  - `GET /api/arrangements/{arrangement_id}` → `SavedArrangement`
  - `POST /api/arrangements` → `SavedArrangement` (creates a new saved arrangement; duplicate names are allowed since each has a unique `id`)
  - `PUT /api/arrangements/{arrangement_id}` → `SavedArrangement` (updates `name`, `settings`, `tracks`, `metronome_enabled`, and `updated_at`; preserves `created_at`)
  - `PATCH /api/arrangements/{arrangement_id}` → `SavedArrangementSummary` (updates `name` and `updated_at`; preserves `created_at`)
  - `DELETE /api/arrangements/{arrangement_id}` → `{"status": "deleted", "id": arrangement_id}`

### 2. Frontend persistence & dirty tracking (`useLoopStore.ts`, `types/music.ts`)
- Extend `PersistedLoopState` (backwards-compatibly, defaulting missing fields to `null`):
  - `activeArrangementId: string | null`
  - `activeArrangementName: string | null`
  - `savedSignature: string | null` — deterministic JSON snapshot of `{ settings, tracks, metronomeEnabled }` recorded on Save or Load (my call: comparing serialized musical state means editing BPM, chords, notes, mute/solo/volume, octave, or extending a track automatically flags unsaved changes without manual dirty calls on every action).
- Derived `isDirty`:
  - When `activeArrangementId !== null`: `currentSignature !== savedSignature`.
  - When `activeArrangementId === null`: `tracks.length > 0`.
- Store actions:
  - `markArrangementSaved(id, name)`: stores `activeArrangementId`, `activeArrangementName`, and current `savedSignature`.
  - `loadArrangement(arrangement)`: replaces `settings`, `tracks`, `metronomeEnabled`, clears `undoByTrackId`, sets `activeArrangementId`/`activeArrangementName`, and sets `savedSignature` to the loaded state's signature (`isDirty` starts `false`).
  - `syncActiveArrangementName(id, name)`: updates `activeArrangementName` if `activeArrangementId === id`.
  - `detachArrangementIfActive(id)`: clears `activeArrangementId`/`activeArrangementName`/`savedSignature` if `activeArrangementId === id`, leaving the current tracks in the editor untouched as an unsaved workspace.
  - `resetLoop()`: clears `activeArrangementId`, `activeArrangementName`, and `savedSignature` alongside tracks/settings.

### 3. Studio header & modals (`Toolbar.tsx`, `ArrangementsDialog.tsx`, `App.tsx`)
- **Header brand area (`Toolbar.tsx`):** When `activeArrangementName` is set, display a compact truncated label next to `MIDI_COMP` (e.g. `Late Night Rhodes`) with a subtle orange unsaved indicator (`*` / dot with `aria-label="Unsaved changes"`) whenever `isDirty` is true.
- **Header action cluster (`Toolbar.tsx`):** `[ Save ] [ Library ] [ Export Full MIDI ] [ New Loop ]`:
  - **Save:** Disabled when `tracks.length === 0` or `isSaving`.
    - If `activeArrangementId` is set: immediately calls `PUT /api/arrangements/{id}`, updates the library list and `savedSignature`. If the server returns `404` (deleted externally), detaches the stale ID and opens the Save As name modal pre-filled with the previous name (my call).
    - If `activeArrangementId` is `null`: opens the Save Name dialog pre-filled with `"{key_root} {modeLabel} · {bpm} BPM"`, and submits via `POST /api/arrangements`.
  - **Library:** Shows saved count when non-zero (e.g. `Library (3)`), opens `ArrangementsDialog`.
- **`ArrangementsDialog.tsx` (`<dialog>`):**
  - Header with title `Saved Arrangements`, `Save Current As…` button (disabled when `tracks.length === 0`; reveals an inline name input + Save button at top of the modal), and Close button.
  - List of saved arrangements sorted newest-first, each showing name (with an `Active` badge when matching `activeArrangementId`), metadata (`{key_root} {modeLabel} · {bpm} BPM · {track_count} tracks · {bars}B`), and updated date.
  - Per-row actions:
    - **Load:** If `isDirty`, shows an inline confirmation bar (`Replace unsaved changes?` → `Cancel` / `Load`) before loading; otherwise loads immediately. Loading stops playback, resets playhead to `0`, clears selected track, loads state into store, and closes the dialog.
    - **Rename:** Inline input with `Save` / `Cancel` calling `PATCH /api/arrangements/{id}` and syncing the header name if active.
    - **Delete:** Inline confirmation (`Delete?` → `Cancel` / `Confirm`) calling `DELETE /api/arrangements/{id}` and detaching if active.
- **Startup (`App.tsx`):** Fetch `GET /api/arrangements` on mount in parallel with `fetchConfig()`; if the library list request fails, fail softly (empty list + error banner only if user opens Library or saves).

## Left to the builder

- Exact timestamp display formatting in `ArrangementsDialog` (e.g., short locale date/time helper).
- Exact Tailwind spacing/classes for the header name badge, `Save`/`Library` buttons, and inline Save/Rename/Delete/Load-confirm strips inside `ArrangementsDialog`.
- Exact error/busy loading states per modal action and TDD test organization across backend and frontend.
