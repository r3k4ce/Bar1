# Phase 2: Role-Aware Genre Blueprints & Multi-Role MIDI RAG Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade all 13 Bar1 genres with per-role musical blueprints, explicit anti-patterns, dedicated `arp`/`pad` few-shots, 52 critic-calibrated starter MIDIs (`13 × 4` roles), auto-tagged uploads, role-safe MIDI RAG retrieval, and a genre-grouped Reference dropdown.

**Architecture:** Shared `MusicalRole` and `ModeFamily` types in `catalog.py` feed per-genre blueprints in `genre_blueprints.py` (wrapped by `genres.py`) and 52 role-tagged starter specs in `reference_starters.py` (managed by `references.py`). Prompts and OpenRouter/API handlers resolve the track's musical role (`jev_role` → prompt keywords → instrument), inject the matching `RoleRecipe`, `avoid_rules`, and role-safe MIDI anchor, and pass `role`/`mode_family` metadata to a grouped `<optgroup>` `<select>` in `ComposerDock.tsx`.

**Tech Stack:** Python 3.12, FastAPI, Pydantic, `mido`, `pychord`, pytest, ruff, pyright; React 19, TypeScript, Tailwind CSS v4, Vitest.

**Spec:** [2026-12-04-phase2-role-genre-rag-design.md](file:///home/adrian/Development/BarOne/docs/superpowers/specs/2026-12-04-phase2-role-genre-rag-design.md)

## Global Constraints

- Pure Python backend (existing deps only); minimal React/TS diff limited to `types/music.ts`, `ComposerDock.tsx`, `App.tsx`, and their unit tests (no manual upload role selector UI).
- All 52 built-in starter MIDIs (`13 genres × 4 roles`) and all 65 role few-shots (`13 genres × 5 roles`) must pass Phase 1's `critique_track` with **0 hard issues**.
- Under `Reference = Auto`, never inject a mismatched role (e.g. `arp` for `bass` or `chords` for `melody`); return `(None, None)` if no compatible clip exists.
- Legacy 7 `builtin-*` IDs (`builtin-lofi`, `builtin-deep-house`, `builtin-jazz`, `builtin-bossa`, `builtin-funk`, `builtin-synthwave`, `builtin-classic-trance`) must continue resolving in both backend retrieval and frontend selection.
- Full `uv run scripts/check.py` (ruff, pyright, pytest ≥80% coverage, vitest, typecheck, lint, build) must exit `0`.

## Review Focus

- Circular import between `genres.py` and `critic.py` via `infer_role_from_instrument` — kept clean by housing `infer_role_from_instrument` in `catalog.py` (re-exported by `critic.py`), pinned in Task 1.
- `Reference = Auto` leaking a mismatched role (e.g. `arp` starter for `bass`, or uploaded `chords` clip for `melody`) — pinned in Task 2 and Task 3.
- Saved client/API requests referencing any of the 7 legacy `builtin-*` starter IDs — pinned in Task 2 (`LEGACY_STARTER_ALIASES`) and Task 4 (`ComposerDock.tsx` legacy display mapping).
- Any of the 52 new starter MIDIs or 65 role few-shots failing `critique_track` with hard errors — pinned in Task 1 and Task 2 calibration tests.
- Pre-existing `reference_midis/uploads/index.json` entries missing `role` or `mode_family` breaking `list_references` or `retrieve_reference_context` — pinned in Task 2.

---

### Task 1: Shared Role/Mode Types, Genre Blueprints & `resolve_musical_role`

**Files:**
- Modify: `backend/src/bar1_backend/catalog.py`
- Modify: `backend/src/bar1_backend/critic.py` (re-export `infer_role_from_instrument` from `catalog.py`)
- Modify: `backend/src/bar1_backend/schemas.py:214-224` (`ReferenceClipMeta` adds `role` and `mode_family`)
- Create: `backend/src/bar1_backend/genre_blueprints.py`
- Modify: `backend/src/bar1_backend/genres.py`
- Test: `backend/tests/test_genres_and_groove.py`

**Interfaces:**
- Consumes: `KeyMode`, `InstrumentSpec`, `INSTRUMENTS_BY_ID` (`bar1_backend/catalog.py`); `critique_track` (`bar1_backend/critic.py`, in tests).
- Produces:
  - `MusicalRole = Literal["chords", "pad", "bass", "arp", "melody", "counter_melody"]`, `MUSICAL_ROLES: tuple[MusicalRole, ...]`, `ModeFamily = Literal["minor", "major"]`, `mode_family_for_key_mode(key_mode: KeyMode) -> ModeFamily`, `infer_role_from_instrument(instrument: InstrumentSpec) -> MusicalRole | None` in `catalog.py`.
  - `ReferenceClipMeta` optional fields `role: MusicalRole | None = None`, `mode_family: ModeFamily | None = None` in `schemas.py`.
  - `RoleRecipe(BaseModel)` (`preferred_instruments: tuple[str, ...]`, `register_hint: str`, `rhythm_recipe: str`, `voicing_or_contour: str`), `GenrePack.avoid_rules: str`, `GenrePack.role_recipes: dict[MusicalRole, RoleRecipe]`, expanded `few_shot_c_bars` (`chords`, `pad`, `bass`, `arp`, `melody`), updated `format_few_shot_example(genre, target_key_root, role)`, and `resolve_musical_role(jev_role: str | None, prompt: str, instrument: InstrumentSpec | None) -> MusicalRole | None` in `genres.py` (backed by `genre_blueprints.py`).

- [ ] **Step 1: Write the failing tests in `backend/tests/test_genres_and_groove.py`**

Add tests asserting:
1. `mode_family_for_key_mode` maps all 5 minor-family modes to `"minor"` and all 3 major-family modes to `"major"`.
2. Every genre in `GENRES` (all 13) defines non-empty `avoid_rules`, all 6 keys in `role_recipes` (`MUSICAL_ROLES`) with valid `INSTRUMENTS_BY_ID` entries in `preferred_instruments` and non-empty recipe strings, and all 5 keys (`chords`, `pad`, `bass`, `arp`, `melody`) in `few_shot_c_bars`.
3. `format_few_shot_example(pack, "C", "arp")` differs from `"chords"` and `"pad"`, and `"counter_melody"` falls back to `"melody"`.
4. `resolve_musical_role`: honors valid `jev_role`, infers `"arp"`/`"pad"`/`"bass"`/`"counter_melody"`/`"melody"`/`"chords"` from prompt keywords when `jev_role` is `None`, and falls back to `infer_role_from_instrument(instrument)`.
5. Calibration test: iterate all 13 `GENRES` × all 5 `few_shot_c_bars` buckets (`chords`, `pad`, `bass`, `arp`, `melody`) — convert each 2-bar fixture into a `TrackData`, evaluate with `critique_track` in `C` using the genre's `recommended_modes` and matching instrument from `role_recipes[role].preferred_instruments[0]`, and assert **0 hard issues** for all 65 anchors.

- [ ] **Step 2: Run test to verify it fails**

Run: `uv run --directory backend pytest tests/test_genres_and_groove.py -v`
Expected: FAIL (`ImportError` / missing `avoid_rules`, `role_recipes`, `resolve_musical_role`).

- [ ] **Step 3: Implement shared role/mode types, `genre_blueprints.py`, `genres.py`, `schemas.py`, and `critic.py` re-export**

- In `catalog.py`: add `MusicalRole`, `MUSICAL_ROLES`, `ModeFamily`, `mode_family_for_key_mode`, and `infer_role_from_instrument`.
- In `critic.py`: import and re-export `infer_role_from_instrument` from `catalog.py` (no breaking signature changes).
- In `schemas.py`: add `role: MusicalRole | None = None` and `mode_family: ModeFamily | None = None` to `ReferenceClipMeta`.
- In `genre_blueprints.py`: author genre-authentic `avoid_rules`, 6 `RoleRecipe` dicts, and 2-bar `arp` & `pad` C-rooted few-shots for all 13 genres (keeping every pattern cleanly within instrument ranges, mode/chord harmony, and genre rhythm rules).
- In `genres.py`: define `RoleRecipe`, add `avoid_rules` and `role_recipes` to `GenrePack`, merge `genre_blueprints.py` data into `GENRES`, update `format_few_shot_example` (`"arp"` → `"arp"`, `"pad"` → `"pad"`), and implement `resolve_musical_role`.

- [ ] **Step 4: Run test to verify it passes**

Run: `uv run --directory backend pytest tests/test_genres_and_groove.py tests/test_critic.py -v`
Expected: PASS (all 65 few-shots report 0 hard issues).

- [ ] **Step 5: Commit**

```bash
git add backend/src/bar1_backend/catalog.py backend/src/bar1_backend/critic.py backend/src/bar1_backend/schemas.py backend/src/bar1_backend/genre_blueprints.py backend/src/bar1_backend/genres.py backend/tests/test_genres_and_groove.py
git commit -m "feat: add role-aware genre blueprints, avoid rules, and role resolution"
```

---

### Task 2: 52 Role-Tagged Starter MIDIs & Role-Safe MIDI RAG

**Files:**
- Create: `backend/src/bar1_backend/reference_starters.py`
- Modify: `backend/src/bar1_backend/references.py`
- Create: 52 `.mid` files `backend/src/bar1_backend/reference_midis/builtin-<slug>-<role>.mid`
- Delete: 7 legacy un-role-named `.mid` files (`builtin-lofi.mid`, `builtin-deep-house.mid`, `builtin-jazz.mid`, `builtin-bossa.mid`, `builtin-funk.mid`, `builtin-synthwave.mid`, `builtin-classic-trance.mid`)
- Test: `backend/tests/test_references.py`
- Test: `backend/tests/test_health.py`

**Interfaces:**
- Consumes: `MusicalRole`, `ModeFamily`, `INSTRUMENTS_BY_ID`, `KeyMode`, `mode_family_for_key_mode` (`bar1_backend/catalog.py`); `ReferenceClipMeta` (`bar1_backend/schemas.py`); `GENRES_BY_ID` (`bar1_backend/genres.py`); `critique_track` (`bar1_backend/critic.py`, in tests).
- Produces:
  - `StarterSpec`, `STARTER_SPECS` (52 entries: 13 genres × `chords`/`bass`/`arp`/`melody`), `LEGACY_STARTER_ALIASES: dict[str, str]` in `reference_starters.py`.
  - `detect_midi_role_and_mode(raw_bytes: bytes) -> tuple[MusicalRole, ModeFamily]` in `references.py`.
  - `ReferenceLibrary.save_uploaded_reference(filename, raw_bytes, genre_id=None, custom_name=None, role=None) -> ReferenceClipMeta`
  - `ReferenceLibrary.retrieve_reference_context(genre_id, reference_id, target_key_root, role=None, key_mode=None) -> tuple[str | None, str | None]`

- [ ] **Step 1: Write the failing tests in `backend/tests/test_references.py` and `backend/tests/test_health.py`**

In `backend/tests/test_references.py`:
1. Assert `len(starters) == 52` with all 13 genres × `{"chords", "bass", "arp", "melody"}` covered and `delete_uploaded_reference("builtin-lofi-chords") is False`.
2. Assert all 7 `LEGACY_STARTER_ALIASES` retrieve valid transposed context on explicit `reference_id`.
3. `test_detect_midi_role_and_mode`: test synthetic MIDIs for bass (low register, monophonic), chords (simultaneous multi-note hits), pad (long sustained polyphony >= 2.0 beats), arp (dense short single-note 16th/8th patterns), melody (medium/high monophonic contour), plus minor (`Eb`/`Ab`) vs major (`E`/`A`) mode detection.
4. `test_upload_auto_tags_role_and_honors_override_and_legacy_index`: verify upload auto-detects `role`/`mode_family`, explicit `role="arp"` overrides auto-detection, and pre-existing `uploads/index.json` entries without `role`/`mode_family` still load cleanly.
5. `test_role_safe_auto_retrieval_never_leaks_mismatched_role`:
   - `classic_trance` + `role="bass"` retrieves `builtin-classic-trance-bass` (never `arp`).
   - `classic_trance` + `role="arp"` retrieves `builtin-classic-trance-arp`.
   - Uploading a `chords` clip for `classic_trance` does NOT override `builtin-classic-trance-bass` when `role="bass"`, and DOES outrank `builtin-classic-trance-chords` when `role="chords"`.
   - Requesting `role="pad"` falls back cleanly to `"chords"` when no `"pad"` clip exists; requesting an unsupported `genre_id` or impossible compatible role returns `(None, None)`.
6. Calibration test: load every one of the 52 checked-in `.mid` files from `ReferenceLibrary()`, convert its parsed notes to a `TrackData`, run `critique_track` in the clip's key/mode/genre/role, and assert **0 hard issues** for all 52 files.

In `backend/tests/test_health.py`: update `assert len(data["references"]) >= 52`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `uv run --directory backend pytest tests/test_references.py tests/test_health.py -v`
Expected: FAIL (`assert 7 == 52`, `ImportError: detect_midi_role_and_mode`).

- [ ] **Step 3: Implement `reference_starters.py` & `references.py`, generate 52 `.mid` files, and remove the 7 legacy `.mid` files**

- Create `reference_starters.py` with `StarterSpec`, `LEGACY_STARTER_ALIASES`, and all 52 `STARTER_SPECS` (13 genres × `chords`, `bass`, `arp`, `melody`), each passing `critique_track` with 0 hard issues.
- Update `references.py`:
  - Implement `detect_midi_role_and_mode(raw_bytes)` using pitch register, polyphony ratio, note duration, and minor/major 3rd/6th/7th interval counts relative to root.
  - Populate `role` and `mode_family` in `list_references()` and `save_uploaded_reference(..., role: MusicalRole | None = None)`.
  - Update `retrieve_reference_context(..., role: MusicalRole | None = None, key_mode: KeyMode | None = None)` with legacy alias resolution for explicit IDs and strict role-compatible ranking `(source == "upload", clip.role == role, clip.mode_family == target_mode_family)` on `Auto`/`None`.
- Instantiate `ReferenceLibrary()` to generate the 52 `.mid` files in `backend/src/bar1_backend/reference_midis/`, and delete the 7 legacy `.mid` files.

- [ ] **Step 4: Run tests to verify they pass**

Run: `uv run --directory backend pytest tests/test_references.py tests/test_health.py -v`
Expected: PASS (52 starters, 0 hard critic issues across all 52 `.mid` files).

- [ ] **Step 5: Commit**

```bash
git add -A backend/src/bar1_backend/reference_midis backend/src/bar1_backend/reference_starters.py backend/src/bar1_backend/references.py backend/tests/test_references.py backend/tests/test_health.py
git commit -m "feat: add 52 role-tagged starter MIDIs and role-safe MIDI RAG"
```

---

### Task 3: Wire Role Recipes, Anti-Patterns, Role-Safe RAG & Genre-Aware Suggestions

**Files:**
- Modify: `backend/src/bar1_backend/prompts.py`
- Modify: `backend/src/bar1_backend/openrouter.py`
- Modify: `backend/src/bar1_backend/main.py`
- Test: `backend/tests/test_openrouter.py`
- Test: `backend/tests/test_api.py`

**Interfaces:**
- Consumes: `MusicalRole`, `INSTRUMENTS_BY_ID` (`bar1_backend/catalog.py`); `GenrePack`, `resolve_musical_role`, `format_few_shot_example` (`bar1_backend/genres.py`); `ReferenceLibrary.retrieve_reference_context(..., role=..., key_mode=...)` (`bar1_backend/references.py`).
- Produces:
  - Updated `_genre_guidance_block`, `build_generate_user_prompt`, `build_refine_user_prompt`, `build_extend_user_prompt`, `build_suggestions_user_prompt` in `prompts.py`.
  - Updated `OpenRouterClient.generate_track`, `refine_track`, `extend_track` in `openrouter.py` resolving and passing `MusicalRole`.
  - Updated `main.py` (`upload_reference` optional `role` form param; `generate_track`/`refine_track`/`extend_track` passing resolved `role` and `key_mode` into `retrieve_reference_context`).

- [ ] **Step 1: Write the failing tests in `backend/tests/test_openrouter.py` and `backend/tests/test_api.py`**

In `backend/tests/test_openrouter.py`:
1. Assert `generate_track` with `genre=get_genre("classic_trance")` and `prompt="Driving 16th arp"` (with `jev_role=None`) resolves `"arp"`, injects `Avoid:`, `Role focus (arp):`, and the `arp` few-shot (not `chords`).
2. Assert `refine_track` and `extend_track` resolve role and inject `Avoid:` + `Role focus (...)` into their user prompts.
3. Assert `suggest_next_ideas` with `genre="classic_trance"` and an existing bass track injects `genre.description`, missing roles (`chords`, `melody`, `arp`, `pad`), and preferred genre instruments for those missing roles into the user prompt.

In `backend/tests/test_api.py`:
1. Update/add `/api/tracks/generate` and `/api/tracks/refine` tests verifying `retrieve_reference_context` receives resolved `role` (`"bass"` / `"arp"` / `"chords"`) and `key_mode` so `classic_trance` bass gets `Starter: Classic Trance Rolling Bass` (`builtin-classic-trance-bass`), not `arp`.
2. Verify `POST /api/references/upload` returns auto-detected `role`/`mode_family` and respects optional `role` form field (rejecting invalid role cleanly with 400).

- [ ] **Step 2: Run tests to verify they fail**

Run: `uv run --directory backend pytest tests/test_openrouter.py tests/test_api.py -v`
Expected: FAIL (`Avoid:` / `Role focus` missing from prompts, `upload_reference` ignores `role` form param).

- [ ] **Step 3: Implement prompt, OpenRouter, and API integration**

- In `prompts.py`:
  - Update `_genre_guidance_block(genre, key_root, resolved_role)` to emit `- Avoid: {genre.avoid_rules}`, optional `- Role focus ({resolved_role}): preferred instruments [...]; register ...; rhythm ...; contour/voicing ...`, and `format_few_shot_example(genre, target_key_root=key_root, role=resolved_role)`.
  - Add `resolved_role: MusicalRole | None = None` to `build_refine_user_prompt` and `build_extend_user_prompt`.
  - Update `build_suggestions_user_prompt` when `genre_pack is not None` to include `Genre feel: {genre_pack.description}` and missing core roles (`chords`, `bass`, `melody`, `arp`, `pad`) paired with preferred instruments from `genre_pack.role_recipes`.
- In `openrouter.py`: resolve `role = resolve_musical_role(jev_role, prompt, instrument)` on `generate_track`, `resolve_musical_role(None, refinement_prompt, instrument)` on `refine_track`, and `resolve_musical_role(None, target_track.prompt, instrument)` on `extend_track`, passing `resolved_role` into prompt builders and critic.
- In `main.py`: pass resolved `role` and `key_mode=request.settings.key_mode` to `retrieve_reference_context` in `generate_track`, `refine_track`, and `extend_track`, and accept optional `role: Annotated[str | None, Form()] = None` (validated against `MUSICAL_ROLES`) on `POST /api/references/upload`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `uv run --directory backend pytest -v`
Expected: PASS (full backend suite green).

- [ ] **Step 5: Commit**

```bash
git add backend/src/bar1_backend/prompts.py backend/src/bar1_backend/openrouter.py backend/src/bar1_backend/main.py backend/tests/test_openrouter.py backend/tests/test_api.py
git commit -m "feat: wire role recipes, avoid rules, and role-safe MIDI RAG into prompts and API"
```

---

### Task 4: Grouped Reference Dropdown UI & Full Verification

**Files:**
- Modify: `frontend/src/types/music.ts:45-52`
- Modify: `frontend/src/components/ComposerDock.tsx:16-41,420-440`
- Modify: `frontend/src/App.tsx:1035-1055`
- Test: `frontend/src/components/ComposerDock.test.tsx`
- Test: `frontend/src/App.test.tsx`

**Interfaces:**
- Consumes: `ReferenceClipMeta` (`role`, `mode_family`) and `GenreSummary[]` from `/api/config`.
- Produces:
  - `ReferenceClip` with optional `role?: string | null` and `mode_family?: "minor" | "major" | null`.
  - `ComposerDockProps` optional `genres?: GenreOption[]`, grouped `<select id="dock-reference">` (`Auto (genre + role match)`, `None (prompt only)`, `<optgroup label="Uploaded">`, and genre-labeled `<optgroup>`s for builtins), plus display-only legacy `builtin-*` alias mapping so saved `localStorage` selections highlight the matching starter.
  - `App.tsx` passing `genres={config.genres}` to `<ComposerDock>`.

- [ ] **Step 1: Write the failing tests in `frontend/src/components/ComposerDock.test.tsx` and `frontend/src/App.test.tsx`**

In `frontend/src/components/ComposerDock.test.tsx`:
- Assert `<select id="dock-reference">` displays `"Auto (genre + role match)"`, renders `<optgroup label="Uploaded">` for uploaded clips, renders `<optgroup label="Classic Trance (Dutch)">` (from `genres` prop, falling back to `genre_id` if omitted) for built-in clips, and maps legacy `selectedReferenceId="builtin-classic-trance"` to display `"builtin-classic-trance-arp"` as selected.

In `frontend/src/App.test.tsx`:
- Assert `ComposerDock` receives `config.genres` and renders grouped `<optgroup>`s for built-in reference clips returned by `/api/config`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm --prefix frontend run test`
Expected: FAIL (`Auto (genre + role match)` and `<optgroup>` elements missing).

- [ ] **Step 3: Implement grouped Reference dropdown across `types/music.ts`, `ComposerDock.tsx`, and `App.tsx`**

- `types/music.ts`: add optional `role?: string | null` and `mode_family?: "minor" | "major" | null` to `ReferenceClip`.
- `ComposerDock.tsx`: add optional `genres?: GenreOption[]`, legacy `builtin-*` display-value normalization map matching backend `LEGACY_STARTER_ALIASES`, change option label to `"Auto (genre + role match)"`, group `source === "upload"` under `<optgroup label="Uploaded">`, and group built-in clips by `genre_id` under `<optgroup label={genreLabel}>` (ordered by `genres` when provided).
- `App.tsx`: pass `genres={config.genres}` to `<ComposerDock>`.

- [ ] **Step 4: Run full project check suite**

Run: `uv run scripts/check.py` (from repo root)
Expected: Exit code `0` across all backend (`ruff format --check`, `ruff check`, `pyright`, `pytest` ≥80% coverage) and frontend (`vitest`, `tsc --noEmit`, `eslint .`, `vite build`) stages.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/types/music.ts frontend/src/components/ComposerDock.tsx frontend/src/App.tsx frontend/src/components/ComposerDock.test.tsx frontend/src/App.test.tsx
git commit -m "feat: group reference MIDI dropdown by uploaded and genre"
```
