# Save & Load Arrangements Library Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add persistent saving, loading, renaming, and deleting of full multi-track arrangements via a backend JSON file library (`backend/saved_arrangements/`) and header **Save** / **Library** controls with unsaved-changes tracking.

**Architecture:** Add Pydantic arrangement schemas and an atomic disk-backed `ArrangementLibrary` class in `backend/src/midi_comp_backend/arrangements.py` (mirroring `references.py`) exposed through `/api/arrangements` CRUD routes in `main.py`. Extend `useLoopStore` with `activeArrangementId`, `activeArrangementName`, and serialized `savedSignature` for automatic `isDirty` tracking across `localStorage` reloads. Add a native `<dialog>` `ArrangementsDialog` component and header `Save`/`Library`/active-name controls in `Toolbar.tsx`, orchestrated by `App.tsx`.

**Tech Stack:** Python 3.12 + FastAPI + Pydantic + pytest (backend); React 19 + TypeScript + Tailwind v4 + lucide-react + Vitest + Testing Library (frontend).

**Spec:** [docs/superpowers/specs/2026-12-02-save-arrangements-design.md](../specs/2026-12-02-save-arrangements-design.md)

## Global Constraints

- No new third-party dependencies on backend or frontend.
- Saved arrangements live as git-ignored atomic JSON files under `backend/saved_arrangements/`.
- All arrangement payloads validate through existing `LoopSettings` and `TrackData` schemas (preserving 4/8-bar lengths and legacy `bars` inference).
- Reject invalid/path-traversal `arrangement_id` values before touching disk.
- Use native `<dialog>` modals and keyboard-accessible controls with explicit `aria-label`s.
- Follow `test-driven-development` (failing test first → minimal implementation → passing test) on every task, and `verification-before-completion` (`uv run scripts/check.py`) before declaring done.

## Review Focus

1. **Path traversal / malformed `arrangement_id` (e.g. `../foo`, `a/b`, spaces):** Must raise `ValueError` / HTTP 400 and never read or delete files outside `storage_dir` (pinned in Task 1 & Task 2).
2. **Corrupt JSON file sitting inside `backend/saved_arrangements/`:** `list_arrangements()` must skip unreadable/invalid JSON files with a warning log and still return valid arrangements sorted newest-first (pinned in Task 1).
3. **External deletion before overwrite `Save`:** If `PUT /api/arrangements/{id}` returns HTTP `404`, `App.tsx` must detach the stale active ID and open the Save As naming prompt pre-filled with the old name rather than leaving the user stuck (pinned in Task 5).
4. **Loading over an active playing / dirty workspace:** Clicking Load when `isDirty` is true must require inline confirmation; confirming stops playback, resets playhead to `0`, clears track selection, restores settings/tracks/metronome, and sets `isDirty === false` (pinned in Task 4 & Task 5).
5. **Deleting the currently open arrangement:** Must remove it from the library and clear the header active-arrangement indicator while keeping the current tracks in the editor intact as an unsaved workspace (pinned in Task 5).

---

## File Structure

- `.gitignore`: ignore `saved_arrangements/`.
- `backend/src/midi_comp_backend/schemas.py`: `SavedArrangementSummary`, `SavedArrangement`, `SaveArrangementRequest`, `RenameArrangementRequest`.
- `backend/src/midi_comp_backend/arrangements.py` (create): `ArrangementLibrary` with atomic JSON read/write/list/update/rename/delete and ID validation.
- `backend/src/midi_comp_backend/main.py`: `_get_arrangement_library()` and `/api/arrangements` GET/POST/GET-by-id/PUT/PATCH/DELETE routes.
- `frontend/src/types/music.ts`: `SavedArrangementSummary`, `SavedArrangement`.
- `frontend/src/api/client.ts`: `ApiError` (with `status: number`), `listArrangements`, `getArrangement`, `createArrangement`, `updateArrangement`, `renameArrangement`, `deleteArrangement`.
- `frontend/src/state/useLoopStore.ts`: `activeArrangementId`, `activeArrangementName`, `savedSignature`, derived `isDirty`, `markArrangementSaved`, `loadArrangement`, `syncActiveArrangementName`, `detachArrangementIfActive`.
- `frontend/src/components/ArrangementsDialog.tsx` (create): `<dialog>` library modal with `Save Current As…`, list rows, inline Load-confirm (when `isDirty`), inline Rename, inline Delete-confirm, and standalone Save-New naming mode.
- `frontend/src/components/Toolbar.tsx`: active arrangement name + `*` dirty indicator next to brand, plus `Save` and `Library` buttons in Tier 1.
- `frontend/src/App.tsx`: load library on mount, orchestrate Save/Save-As/Load/Rename/Delete, stop playback on load, handle 404 fallback on overwrite save.

---

### Task 1: Backend Arrangement Schemas, `ArrangementLibrary` Atomic Disk Storage, and `.gitignore`

**Files:**
- Modify: `.gitignore:36-41`
- Modify: `backend/src/midi_comp_backend/schemas.py:167-210`
- Create: `backend/src/midi_comp_backend/arrangements.py`
- Create: `backend/tests/test_arrangements.py`

**Interfaces:**
- Produces:
  - `SavedArrangementSummary`, `SavedArrangement`, `SaveArrangementRequest`, `RenameArrangementRequest` in `schemas.py`
  - `ArrangementLibrary(storage_dir: Path | None = None)` in `arrangements.py` with methods:
    - `list_arrangements() -> list[SavedArrangementSummary]`
    - `get_arrangement(arrangement_id: str) -> SavedArrangement | None`
    - `create_arrangement(name: str, settings: LoopSettings, tracks: list[TrackData], metronome_enabled: bool = False) -> SavedArrangement`
    - `update_arrangement(arrangement_id: str, name: str, settings: LoopSettings, tracks: list[TrackData], metronome_enabled: bool = False) -> SavedArrangement | None`
    - `rename_arrangement(arrangement_id: str, name: str) -> SavedArrangementSummary | None`
    - `delete_arrangement(arrangement_id: str) -> bool`
  - Raises `ValueError` on invalid `arrangement_id` (`^[a-zA-Z0-9_-]{1,64}$`) or blank `name`.

- [ ] **Step 1: Write failing tests in `backend/tests/test_arrangements.py`**

Cover:
- `test_arrangement_library_crud_and_sorting(tmp_path)`: create two arrangements (one with mixed 4+8 bar tracks so summary `bars == 8` even when `settings.bars == 4`), verify `list_arrangements` sorts newest `updated_at` first, verify `get_arrangement` round-trips tracks/settings/metronome, verify `update_arrangement` preserves `created_at` and advances `updated_at`, verify `rename_arrangement` updates only name + `updated_at`, verify `delete_arrangement` removes file and returns `False` on second delete.
- `test_arrangement_library_rejects_invalid_ids_and_blank_names(tmp_path)`: `../escape`, `bad/id`, empty string raise `ValueError`; `SaveArrangementRequest` / `RenameArrangementRequest` reject whitespace-only names.
- `test_arrangement_library_skips_corrupt_json_files(tmp_path)`: write `{bad json` into `corrupt.json` alongside a valid arrangement → `list_arrangements()` returns the valid arrangement without raising.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && uv run pytest tests/test_arrangements.py -v`
Expected: FAIL (`ModuleNotFoundError: No module named 'midi_comp_backend.arrangements'`).

- [ ] **Step 3: Implement `.gitignore` entry, schemas, and `arrangements.py`**

- Add `saved_arrangements/` to `.gitignore`.
- Add `SavedArrangementSummary`, `SavedArrangement`, `SaveArrangementRequest`, `RenameArrangementRequest` to `schemas.py` with a stripped non-empty `name` validator.
- Implement `ArrangementLibrary` in `backend/src/midi_comp_backend/arrangements.py`:
  - Default `storage_dir = Path(__file__).resolve().parents[2] / "saved_arrangements"`.
  - Validate IDs with `_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")`.
  - Compute summary `bars: LoopBars = 8 if (settings.bars == 8 or any(t.bars == 8 for t in tracks)) else 4`.
  - Write JSON atomically using `tempfile.NamedTemporaryFile(dir=..., delete=False)` + `os.replace`.
  - Use UTC ISO-8601 timestamps via `datetime.now(timezone.utc).isoformat()`.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd backend && uv run pytest tests/test_arrangements.py -v`
Expected: PASS

---

### Task 2: Backend `/api/arrangements` CRUD Endpoints

**Files:**
- Modify: `backend/src/midi_comp_backend/main.py:37-80,160-170`
- Test: `backend/tests/test_api.py`

**Interfaces:**
- Consumes: `ArrangementLibrary` and arrangement schemas (Task 1)
- Produces:
  - `GET /api/arrangements` → `list[SavedArrangementSummary]`
  - `GET /api/arrangements/{arrangement_id}` → `SavedArrangement` (404 missing, 400 invalid ID)
  - `POST /api/arrangements` → `SavedArrangement` (200)
  - `PUT /api/arrangements/{arrangement_id}` → `SavedArrangement` (404 missing, 400 invalid ID)
  - `PATCH /api/arrangements/{arrangement_id}` → `SavedArrangementSummary` (404 missing, 400 invalid ID)
  - `DELETE /api/arrangements/{arrangement_id}` → `{"status": "deleted", "id": arrangement_id}` (404 missing, 400 invalid ID)

- [ ] **Step 1: Write failing endpoint tests in `backend/tests/test_api.py`**

Add `test_arrangements_crud_endpoints(monkeypatch, tmp_path)`:
- Monkeypatch `midi_comp_backend.main._get_arrangement_library` to `ArrangementLibrary(storage_dir=tmp_path)`.
- Verify empty `GET /api/arrangements` → `[]`.
- `POST /api/arrangements` → 200 with `id`, `name`, `settings`, `tracks`, `metronome_enabled`.
- `GET /api/arrangements` → 1 summary with `track_count == 1`, `bars == 4`.
- `GET /api/arrangements/{id}` → full arrangement; missing ID → 404; invalid ID (`bad id!`) → 400.
- `PUT /api/arrangements/{id}` updating tracks/name → 200; missing ID → 404.
- `PATCH /api/arrangements/{id}` renaming → 200 summary with new name; blank name → 422; missing ID → 404.
- `DELETE /api/arrangements/{id}` → 200 `{"status": "deleted", "id": ...}`; second delete → 404.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && uv run pytest tests/test_api.py::test_arrangements_crud_endpoints -v`
Expected: FAIL (404 on `/api/arrangements`).

- [ ] **Step 3: Implement `_get_arrangement_library()` and the 6 routes in `backend/src/midi_comp_backend/main.py`**

- Map `ValueError` from `ArrangementLibrary` to `HTTPException(status_code=400, detail=str(exc))` and `None`/`False` to `HTTPException(status_code=404, detail="Saved arrangement not found.")`.

- [ ] **Step 4: Run backend checks to verify green**

Run: `cd backend && uv run ruff format --check . && uv run ruff check . && uv run pyright && uv run pytest -q`
Expected: All backend checks & tests PASS.

---

### Task 3: Frontend Types, API Client (`ApiError` + Arrangement Endpoints), and `useLoopStore` Dirty Tracking

**Files:**
- Modify: `frontend/src/types/music.ts:100-125`
- Modify: `frontend/src/api/client.ts:1-25,170-198`
- Modify: `frontend/src/state/useLoopStore.ts:1-295`
- Test: `frontend/src/api/client.test.ts`, `frontend/src/state/useLoopStore.test.ts`

**Interfaces:**
- Consumes: `/api/arrangements` HTTP contract (Task 2)
- Produces:
  - `SavedArrangementSummary`, `SavedArrangement` in `types/music.ts`
  - `ApiError extends Error { readonly status: number }` and `listArrangements`, `getArrangement`, `createArrangement`, `updateArrangement`, `renameArrangement`, `deleteArrangement` in `api/client.ts`
  - `useLoopStore` returns `activeArrangementId: string | null`, `activeArrangementName: string | null`, `isDirty: boolean`, `markArrangementSaved(id: string, name: string)`, `loadArrangement(arrangement: SavedArrangement)`, `syncActiveArrangementName(id: string, name: string)`, `detachArrangementIfActive(id: string)`

- [ ] **Step 1: Write failing tests in `frontend/src/api/client.test.ts` and `frontend/src/state/useLoopStore.test.ts`**

- `client.test.ts`: test all 6 arrangement client helpers (`listArrangements`, `getArrangement`, `createArrangement`, `updateArrangement`, `renameArrangement`, `deleteArrangement`) and verify `updateArrangement` throws `ApiError` with `.status === 404` on HTTP 404.
- `useLoopStore.test.ts`:
  - Test `isDirty` is `false` on empty workspace, becomes `true` after `addTrack`, becomes `false` after `markArrangementSaved("arr-1", "My Loop")`, flips back to `true` after `updateSettings({ bpm: 120 })` or `toggleMute`, and reverts to `false` if changed back or saved again.
  - Test `loadArrangement` replaces `settings`, `tracks`, `metronomeEnabled`, clears `undoByTrackId`, sets `activeArrangementId`/`activeArrangementName`, and starts with `isDirty === false`.
  - Test `syncActiveArrangementName` updates only when ID matches; `detachArrangementIfActive` clears active metadata while keeping tracks intact (`isDirty` becomes `true` because tracks remain); `resetLoop` clears active metadata.
  - Test `localStorage` persistence round-trips `activeArrangementId`, `activeArrangementName`, and `savedSignature`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd frontend && npx vitest run src/api/client.test.ts src/state/useLoopStore.test.ts`
Expected: FAIL (missing client functions, `ApiError`, and store actions).

- [ ] **Step 3: Implement types, API client, and `useLoopStore` updates**

- `frontend/src/types/music.ts`: add `SavedArrangementSummary` and `SavedArrangement`.
- `frontend/src/api/client.ts`: add `ApiError` class with `status: number`, throw `new ApiError(detail, response.status)` in arrangement helpers, and export the 6 CRUD helpers.
- `frontend/src/state/useLoopStore.ts`:
  - Add `computeArrangementSignature(settings, tracks, metronomeEnabled): string` (`JSON.stringify({ settings, tracks, metronomeEnabled })`).
  - Add `activeArrangementId`, `activeArrangementName`, `savedSignature` to `PersistedLoopState` (migrated safely to `null` when missing in `localStorage`).
  - Derive `isDirty = state.activeArrangementId !== null ? currentSignature !== state.savedSignature : state.tracks.length > 0`.
  - Implement `markArrangementSaved`, `loadArrangement`, `syncActiveArrangementName`, `detachArrangementIfActive`, and update `resetLoop`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd frontend && npx vitest run src/api/client.test.ts src/state/useLoopStore.test.ts`
Expected: PASS

---

### Task 4: `ArrangementsDialog` Modal & `Toolbar` Save/Library Controls

**Files:**
- Create: `frontend/src/components/ArrangementsDialog.tsx`
- Modify: `frontend/src/components/Toolbar.tsx:25-60,155-260,315-345`
- Create: `frontend/src/components/ArrangementsDialog.test.tsx`
- Modify: `frontend/src/components/Toolbar.test.tsx`

**Interfaces:**
- Consumes: `SavedArrangementSummary`, `KeyMode` (Task 3)
- Produces:
  - `ArrangementsDialogProps`:
    - `openMode: "closed" | "library" | "save-new"`
    - `arrangements: SavedArrangementSummary[]`
    - `activeArrangementId: string | null`
    - `hasTracks: boolean`
    - `isDirty: boolean`
    - `defaultSaveName: string`
    - `modeLabels: Record<KeyMode, string>`
    - `isBusy: boolean`
    - `errorMessage: string | null`
    - `onClose(): void`
    - `onSaveNew(name: string): Promise<boolean>`
    - `onLoad(id: string): Promise<boolean>`
    - `onRename(id: string, name: string): Promise<boolean>`
    - `onDelete(id: string): Promise<boolean>`
  - `ToolbarProps` optional additions (backwards-compatible defaults so existing tests stay clean):
    - `activeArrangementName?: string | null`
    - `isDirty?: boolean`
    - `savedCount?: number`
    - `isSaving?: boolean`
    - `onSave?(): void`
    - `onOpenLibrary?(): void`

- [ ] **Step 1: Write failing tests in `ArrangementsDialog.test.tsx` and `Toolbar.test.tsx`**

- `ArrangementsDialog.test.tsx`:
  - `save-new` mode opens pre-filled with `defaultSaveName`, submits trimmed name via `onSaveNew`, blocks blank submission.
  - `library` mode renders empty state when `arrangements` is `[]`, or lists items with name, `Active` badge on active ID, key/BPM/track count/bars metadata.
  - Clicking `Load` when `isDirty={false}` calls `onLoad(id)` immediately; when `isDirty={true}` shows inline `"Replace unsaved changes?"` confirm step and calls `onLoad(id)` only after confirming.
  - Clicking `Rename` edits inline and calls `onRename(id, newName)`.
  - Clicking `Delete` shows inline confirm and calls `onDelete(id)` on confirm.
  - Clicking `Save Current As…` reveals inline save-as form and calls `onSaveNew(name)`.
- `Toolbar.test.tsx`:
  - Renders active arrangement name + `Unsaved changes` marker when `activeArrangementName` and `isDirty` are set.
  - Renders `Save` (disabled when `!hasTracks` or `isSaving`) and `Library` (showing count `Library (2)` when `savedCount={2}`), calling `onSave` and `onOpenLibrary`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd frontend && npx vitest run src/components/ArrangementsDialog.test.tsx src/components/Toolbar.test.tsx`
Expected: FAIL (`ArrangementsDialog` missing, `Save`/`Library` controls missing).

- [ ] **Step 3: Implement `ArrangementsDialog.tsx` and update `Toolbar.tsx`**

- `ArrangementsDialog.tsx`: native `<dialog>` controlled by `openMode !== "closed"` (calling `showModal()`/`close()` safely when supported, with `onCancel` calling `onClose`), clean studio dark theme matching `Toolbar.tsx`'s reset modal, inline states for `saveAsOpen`, `confirmLoadId`, `renamingId`, and `confirmDeleteId`.
- `Toolbar.tsx`: show active arrangement name pill + orange `*` dot (`aria-label="Unsaved changes"`) beside `MIDI_COMP`, and `Save` + `Library` buttons before `Export Full MIDI` / `New Loop`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd frontend && npx vitest run src/components/ArrangementsDialog.test.tsx src/components/Toolbar.test.tsx`
Expected: PASS

---

### Task 5: `App.tsx` Orchestration, Integration Tests, and Full Check Suite

**Files:**
- Modify: `frontend/src/App.tsx`
- Test: `frontend/src/App.test.tsx`

**Interfaces:**
- Consumes: `listArrangements`, `getArrangement`, `createArrangement`, `updateArrangement`, `renameArrangement`, `deleteArrangement`, `ApiError` (Task 3); `ArrangementsDialog`, `Toolbar` props (Task 4)
- Produces: End-to-end Save, Overwrite Save (with 404 fallback), Save As, Load (with stop playback & dirty confirm), Rename, and Delete flows in `App.tsx`.

- [ ] **Step 1: Write failing integration tests in `frontend/src/App.test.tsx`**

Update `beforeEach` in `App.test.tsx` to mock `listArrangements` returning `[]` by default, and add integration tests covering:
1. **Save new arrangement → edit → overwrite Save → Rename → Load over dirty workspace:**
   - Generate a track → `Save` opens `save-new` modal pre-filled with `"A Minor · 110 BPM"` → submit `"Midnight Rhodes"` → `POST /api/arrangements` called, header shows `"Midnight Rhodes"`, `Library (1)`.
   - Edit BPM → header shows `Unsaved changes` (`*`) → click `Save` → `PUT /api/arrangements/{id}` called immediately without modal, dirty marker clears.
   - Open `Library` → rename `"Midnight Rhodes"` to `"Midnight Rhodes v2"` → header updates to `"Midnight Rhodes v2"`.
   - Create/edit track (dirty) + start playback → open `Library` → click `Load` on another saved arrangement → confirm `"Replace unsaved changes?"` → playback stops, loaded tracks & settings appear, header shows loaded name without `*`.
2. **External 404 fallback on overwrite Save & deleting active arrangement (Review Focus #3 & #5):**
   - With an active saved arrangement loaded, mock `updateArrangement` rejecting with `new ApiError("Saved arrangement not found.", 404)` → clicking `Save` detaches stale active ID and opens `save-new` modal pre-filled with the old name; submitting calls `createArrangement` cleanly.
   - Open `Library`, delete the active arrangement → removed from list, header clears active name, tracks remain intact in the Channel Rack.

- [ ] **Step 2: Run `App.test.tsx` to verify tests fail**

Run: `cd frontend && npx vitest run src/App.test.tsx`
Expected: FAIL (`Save`/`Library` not wired in `App.tsx`).

- [ ] **Step 3: Wire arrangement state & handlers in `frontend/src/App.tsx`**

- Fetch `listArrangements()` on mount (soft-fail silently to `[]` if unavailable on startup).
- State: `arrangements: SavedArrangementSummary[]`, `dialogMode: "closed" | "library" | "save-new"`, `saveDefaultName: string`, `isSavingArrangement: boolean`, `arrangementBusy: boolean`, `dialogError: string | null`.
- `handleToolbarSave`: if `store.activeArrangementId` and `store.activeArrangementName`: call `updateArrangement`; on `ApiError` with `status === 404`, call `store.detachArrangementIfActive(id)`, remove from `arrangements`, set `saveDefaultName = oldName`, and open `"save-new"`. Otherwise set `saveDefaultName = "${key_root} ${modeLabel} · ${bpm} BPM"` and open `"save-new"`.
- `handleSaveNewArrangement(name)`: call `createArrangement`, prepend summary to `arrangements`, call `store.markArrangementSaved(saved.id, saved.name)`, close dialog.
- `handleLoadArrangement(id)`: call `getArrangement(id)`, stop audio (`engineRef.current?.stop()`), `setIsPlaying(false)`, `setCurrentBeat(0)`, `setSelectedTrackId(null)`, call `store.loadArrangement(loaded)`, close dialog.
- `handleRenameArrangement(id, name)`: call `renameArrangement(id, name)`, update summary in `arrangements` (re-sorted newest first), call `store.syncActiveArrangementName(id, summary.name)`.
- `handleDeleteArrangement(id)`: call `deleteArrangement(id)`, filter out of `arrangements`, call `store.detachArrangementIfActive(id)`.

- [ ] **Step 4: Run full repository verification suite**

Run: `uv run scripts/check.py`
Expected: All 8 checks PASS (`ruff format --check`, `ruff check`, `pyright`, `pytest`, `npm run test`, `npm run typecheck`, `npm run lint`, `npm run build`).
