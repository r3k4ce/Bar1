# Bar1 — Phase 2: Role-Aware Genre Blueprints & Multi-Role MIDI RAG

Date: 2026-12-04
Status: Approved

## Intent and why

Today `GenrePack` gives only two generic prose sentences and three few-shot buckets (`arp` and `pad` collapse into `chords`), and `ReferenceLibrary.retrieve_reference_context` matches only on `genre_id` (so a Classic Trance bass prompt receives a 16th lead arp MIDI anchor, and 6 of 13 genres have zero starters). Phase 2 gives all 13 genres rich per-role blueprints with explicit anti-patterns, dedicated `arp`/`pad` few-shots, 52 role-tagged starter MIDIs (13 genres × `chords`/`bass`/`arp`/`melody`), auto-detected role/mode tagging on `.mid` uploads, strict role-safe RAG retrieval, and a genre-grouped Reference dropdown in `ComposerDock.tsx`.

## Goals

### 1. Shared Role & Mode Types (`backend/src/bar1_backend/catalog.py` & `schemas.py`)
- Define `MusicalRole = Literal["chords", "pad", "bass", "arp", "melody", "counter_melody"]` and `ModeFamily = Literal["minor", "major"]` in `catalog.py`, along with `mode_family_for_key_mode(key_mode: KeyMode) -> ModeFamily` mapping `minor`/`dorian`/`phrygian`/`harmonic_minor`/`pentatonic_minor` → `"minor"` and `major`/`lydian`/`mixolydian` → `"major"`.
- Add backwards-compatible optional fields `role: MusicalRole | None = None` and `mode_family: ModeFamily | None = None` to `ReferenceClipMeta` in `schemas.py`.

### 2. Role-Aware Genre Blueprints & Anti-Patterns (`backend/src/bar1_backend/genres.py` & `genre_blueprints.py`)
- Define `RoleRecipe(BaseModel)` with `preferred_instruments: tuple[str, ...]`, `register_hint: str`, `rhythm_recipe: str`, and `voicing_or_contour: str`.
- Extend `GenrePack` with `avoid_rules: str` (explicit negative constraints per genre) and `role_recipes: dict[MusicalRole, RoleRecipe]` covering all 6 roles for every one of the 13 genres.
- Expand `few_shot_c_bars` across all 13 genres to include dedicated 2-bar anchors for `"chords"`, `"pad"`, `"bass"`, `"arp"`, and `"melody"` (`counter_melody` falls back to `"melody"`).
- Extract the per-role recipes and expanded few-shot data into `backend/src/bar1_backend/genre_blueprints.py` imported by `genres.py` so `genres.py` remains focused while preserving all public exports (`GENRES`, `GENRES_BY_ID`, `get_genre`, etc.).
- Add `resolve_musical_role(jev_role, prompt, instrument) -> MusicalRole | None` with priority: valid `jev_role` → prompt keyword match for `arp`/`pad`/`bass`/`counter_melody`/`melody`/`chords` → `infer_role_from_instrument(instrument)`.

### 3. Prompt & Suggestions Conditioning (`backend/src/bar1_backend/prompts.py`, `openrouter.py`, `main.py`)
- Update `_genre_guidance_block` to include `Avoid: {genre.avoid_rules}`, and when `resolved_role` is present, include the active `RoleRecipe` (`Role focus ({role}): preferred instruments, register, rhythm, voicing/contour`) and the exact role-matched `format_few_shot_example(genre, key_root, resolved_role)` (so `arp` gets `arp` and `pad` gets `pad` instead of collapsing into `chords`).
- Resolve role cleanly on `generate_track`, `refine_track`, and `extend_track`, passing `role` and `key_mode` to both prompt formatting and `retrieve_reference_context`.
- Enrich `build_suggestions_user_prompt` when a concrete genre is active with the genre's `description`, missing core roles (`chords`/`bass`/`melody`/`arp`/`pad`), and preferred instruments for those missing roles so Quick Ideas stay authentically on-genre.

### 4. 52 Role-Tagged Starter MIDIs & Role-Safe MIDI RAG (`backend/src/bar1_backend/references.py`, `reference_starters.py`, `reference_midis/*.mid`)
- Extract starter definitions into `backend/src/bar1_backend/reference_starters.py` containing **52 curated 2-bar starter specs**: all 13 genres × 4 core roles (`chords`, `bass`, `arp`, `melody`), using IDs `builtin-<genre-slug>-<role>` (e.g. `builtin-classic-trance-bass`, `builtin-classic-trance-arp`), each tagged with `genre_id`, `role`, `mode_family`, GM `program`, and `key_sig`.
- Generate and track all 52 `.mid` files under `backend/src/bar1_backend/reference_midis/`, removing the 7 old un-role-named `.mid` files while maintaining a legacy ID alias map (`"builtin-lofi"` → `"builtin-lofi-chords"`, `"builtin-deep-house"` → `"builtin-deep-house-chords"`, `"builtin-jazz"` → `"builtin-jazz-chords"`, `"builtin-bossa"` → `"builtin-bossa-chords"`, `"builtin-funk"` → `"builtin-funk-bass"`, `"builtin-synthwave"` → `"builtin-synthwave-bass"`, `"builtin-classic-trance"` → `"builtin-classic-trance-arp"`) so saved client references never break.
- Add deterministic `detect_midi_role_and_mode(raw_bytes) -> tuple[MusicalRole, ModeFamily]` used automatically on `save_uploaded_reference` (with optional explicit `role: str | None = Form(None)` override on `POST /api/references/upload`), and gracefully handle legacy `uploads/index.json` entries missing `role`/`mode_family`.
- Update `retrieve_reference_context(genre_id, reference_id, target_key_root, role=None, key_mode=None)`:
  - Explicit `reference_id` (resolved through the legacy alias map) always loads that clip.
  - On `reference_id in (None, "auto")`: filter to `genre_id` + compatible roles (`bass` → `{"bass"}`, `chords` → `{"chords"}`, `pad` → `{"pad", "chords"}`, `arp` → `{"arp"}`, `melody` → `{"melody"}`, `counter_melody` → `{"counter_melody", "melody"}`, `None` → any role preferring `"chords"`). Rank by `(is_upload, exact_role_match, mode_family_match)`. Return `(None, None)` if no compatible-role clip exists (never inject a mismatched role).
- Validate in `pytest` that all 52 built-in starter MIDIs and all 13 × 5 role few-shots (`chords`, `pad`, `bass`, `arp`, `melody`) pass Phase 1's `critique_track` with **0 hard critic violations**.

### 5. Grouped Reference Dropdown UI (`frontend/src/types/music.ts`, `frontend/src/components/ComposerDock.tsx`, `frontend/src/App.tsx`)
- Add optional `role?: string | null` and `mode_family?: "minor" | "major" | null` to `ReferenceClip` in `types/music.ts`.
- Pass optional `genres?: GenreOption[]` from `App.tsx` into `ComposerDock.tsx`.
- Group `references` in the `Reference .mid` `<select>` cleanly: `Auto (genre + role match)`, `None (prompt only)`, an `<optgroup label="Uploaded">` (when uploads exist), and one `<optgroup label="<Genre Label>">` per genre for built-in starters (displaying concise role-clear names). Keep `Upload .mid` one-click with zero new buttons/modals.

## Non-goals / Anti-goals

- No manual role selector control next to `Upload .mid` in the UI (keep uploads one-click via auto-detection).
- No symbolic chord/bass/arp generator engines yet (Phase 3).
- No Best-of-N parallel melody sampling or adaptive reasoning yet (Phase 4).
- Never inject a bass reference MIDI into a melody prompt or an arp reference MIDI into a bass prompt under `Reference = Auto`.

## Constraints

- Pure Python backend using existing dependencies only; minimal React/TS diff limited to `types/music.ts`, `ComposerDock.tsx`, `App.tsx`, and their unit tests.
- All 52 built-in starter MIDIs and all 65 few-shot role anchors (`13 genres × 5 roles`) must pass Phase 1's `critique_track` with 0 hard issues.
- Existing `localStorage` `selectedReferenceId` values (including the 7 legacy `builtin-*` IDs) must continue working seamlessly.
- Full `uv run scripts/check.py` (backend ≥80% coverage, ruff, pyright, frontend vitest/typecheck/lint/build) must pass.

## Approaches considered

1. **52 Role-Specific Starters (13 × 4 roles) + Grouped `<optgroup>` Dropdown + Auto-Detected Upload Role (chosen):** Complete 4-role MIDI RAG across all 13 genres, zero-friction one-click uploads, tidy grouped dropdown.
2. **39 Starters (13 × 3 roles) + Backend-Only (rejected):** Leaves `arp` without starter MIDIs and leaves 39 ungrouped flat `<option>` items in the dropdown.
3. **52 Starters + Grouped Dropdown + Explicit Upload Role Selector (rejected):** Adds extra control clutter to the compact composer dock when auto-detection handles uploads cleanly.

## Left to the builder

- Exact musical note patterns for each of the 52 starter MIDIs and new `arp`/`pad` few-shots (subject to passing `critique_track` with 0 hard issues), exact prompt keyword regexes in `resolve_musical_role`, and internal module decomposition inside `genre_blueprints.py` / `reference_starters.py`.
