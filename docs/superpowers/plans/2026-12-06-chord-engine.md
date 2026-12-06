# Chord Engine Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade Bar1's chord strip into a genre- & mode-aware harmonic workbench with 78 feeling-labeled progressions (`$0`), FL-inspired Lock / Spice / Per-Bar Alternatives controls, Jev + Dock LLM chord assist, half-bar audio preview, and mid-session Detect & undoable Track Re-sync.

**Architecture:** Add a pure-Python `chord_engine.py` module housing the curated progression catalog, `Auto` genre heuristics, deterministic spice/transforms, locked-bar shuffling, and per-bar harmonic alternatives; wire `jev.py` (Decisions API router) and `openrouter.py` / `prompts.py` (Dock LLM composer with 1-shot repair) behind 7 REST endpoints in `main.py`; upgrade frontend audio preview (`chords.ts`, `engine.ts`), store batch-undo (`useLoopStore.ts`), and build a compact collapsible `ChordDrawer` + `ChordBarAlternatives` popover on `ChannelRack.tsx` wired through `App.tsx`.

**Tech Stack:** Python 3.12, FastAPI, Pydantic v2, `pychord`, `httpx`, `pytest`, `ruff`, `pyright`; React 19, TypeScript, Tailwind CSS, Vitest, Testing Library, Web Audio (`soundfont-player`).

**Spec:** `docs/superpowers/specs/2026-12-06-chord-engine-design.md`

## Global Constraints

- All 13 curated genres (`GENRE_IDS`) must have exactly 6 curated progressions (78 total), each with standalone 4-bar AND full 8-bar forms, `title`, `feeling`, native `mode`, `spice`, and Roman numerals; every chord segment must parse cleanly with `pychord` and transpose across all 12 `KEY_ROOTS`.
- `POST /api/chords/suggest`, `LoopSettings.chords`, `localStorage`, and saved arrangements must stay 100% backward-compatible.
- Locked bar indices (`locked_bars`) are a hard invariant: Shuffle, Preset application, Spice/Transform, and AI Assist/Invent must never modify locked bar slots.
- Channel Rack Chord Drawer stays collapsed by default, and existing accessible button names (`Suggest Chords`, `Shuffle Chords`, `Clear chord chart`) remain preserved.
- Changing chords never auto-overwrites existing tracks; Track Re-sync is strictly opt-in, preserves per-track Undo history, and treats unclassified/legacy tracks (`role is None`) conservatively as AI-refined only (skipped in `backing_only`, LLM-refined in `all`).
- Every task follows TDD (`test-driven-development`: failing test first → minimal implementation → passing test) and passes `ruff`, `pyright`, `pytest` (backend) or `vitest`, `tsc`, `eslint` (frontend), ending with `uv run scripts/check.py` (`verification-before-completion`).

## Review Focus

1. **All bars locked during Shuffle, Re-spice, or AI Assist:** Returning locked bars untouched without crashing, silently unlocking, or burning LLM retries. (Pinned in Tasks 2 & 3)
2. **Stale async responses on rapid genre/key/bar changes:** Opening/changing the Chord Drawer or Per-Bar Alternatives popover rapidly must cancel or ignore stale earlier responses via `AbortController` / request-ID guards. (Pinned in Task 8)
3. **Blank or unparseable bar symbols in Alternatives & Preview:** Typing invalid text (e.g., `"Xyz?"`) or leaving a bar blank must not raise 500 in `/api/chords/alternatives` or break frontend `previewChords` / `previewSingleChord`. (Pinned in Tasks 2 & 5)
4. **Mixed 4-bar / 8-bar tracks and unclassified legacy tracks during Re-sync:** Each track re-syncs at its own `track.bars`; tracks with `role=None` and no prompt role keyword are skipped in `backing_only` and LLM-refined in `all`. (Pinned in Task 4)
5. **Switching 8 → 4 bars with locks in bars 5–8:** Frontend must prune locked indices `>= 4`, and backend endpoints must validate/ignore out-of-range lock indices cleanly instead of raising `IndexError`. (Pinned in Tasks 4 & 8)

---

## File Structure

**Backend (Create / Modify):**
- Create `backend/src/bar1_backend/chord_engine.py` — 78 curated progressions, `Auto` genre heuristic, mode-ranked listing, deterministic spice/transforms, locked-bar shuffle, and per-bar harmonic alternatives.
- Modify `backend/src/bar1_backend/genres.py` — delegate `suggest_chord_progression` to `chord_engine.py` while keeping signature & return tuple intact.
- Modify `backend/src/bar1_backend/jev.py` — add `JevChordDecision` and `JevClient.plan_chord_assist(...)`.
- Modify `backend/src/bar1_backend/prompts.py` — add `CHORD_SYSTEM_PROMPT` and `build_chord_assist_user_prompt(...)`.
- Modify `backend/src/bar1_backend/openrouter.py` — add `ComposedChordsResult` and `OpenRouterClient.compose_chords(...)` with `pychord` validation and 1-shot repair.
- Modify `backend/src/bar1_backend/schemas.py` — add optional `role: MusicalRole | None = None` on `TrackData` and request/response models for all 7 chord/resync endpoints.
- Modify `backend/src/bar1_backend/main.py` — populate `TrackData.role` on track endpoints and add/upgrade the 7 chord & resync endpoints.
- Create `backend/tests/test_chord_engine.py`; modify `backend/tests/test_jev.py`, `backend/tests/test_openrouter.py`, `backend/tests/test_api.py`.

**Frontend (Create / Modify):**
- Modify `frontend/src/types/music.ts` — add chord engine & resync types and optional `TrackData.role`.
- Modify `frontend/src/api/client.ts` — add `fetchChordLibrary`, upgraded `suggestChords`, `transformChords`, `fetchChordAlternatives`, `assistChords`, `detectChords`, `resyncTracks`.
- Modify `frontend/src/state/useLoopStore.ts` — add `replaceTracksWithUndo(updatedTracks: TrackData[])`.
- Modify `frontend/src/music/chords.ts` & `frontend/src/audio/engine.ts` — add `"A | B"` half-bar split preview segments and `previewSingleChord(symbol)`.
- Create `frontend/src/components/ChordBarAlternatives.tsx` — floating per-bar alternatives popover with click-to-audition and apply.
- Create `frontend/src/components/ChordDrawer.tsx` — collapsible genre/mode progression drawer with Spice selector, `Re-spice`, 6 progression cards, and AI Vibe / Reharmonize form.
- Modify `frontend/src/components/ChannelRack.tsx` — compact chord strip upgrades (drawer toggle, `Detect`, active title badge, per-bar Lock `🔒` & Alternatives `▾`, inline adaptive Re-sync banner).
- Modify `frontend/src/App.tsx` — orchestrate drawer library fetching, locks, spice, alternatives, AI assist/invent, detect, and undoable track re-sync.
- Create `frontend/src/components/ChordDrawer.test.tsx`, `frontend/src/components/ChordBarAlternatives.test.tsx`; modify `frontend/src/music/chords.test.ts`, `frontend/src/audio/engine.test.ts`, `frontend/src/api/client.test.ts`, `frontend/src/state/useLoopStore.test.ts`, `frontend/src/components/ChannelRack.test.tsx`, `frontend/src/App.test.tsx`.

---

### Task 1: Curated Chord Engine Catalog, Mode Ranking & Auto-Genre Inference

**Files:**
- Create: `backend/src/bar1_backend/chord_engine.py`
- Modify: `backend/src/bar1_backend/genres.py:1157-1191`
- Test: `backend/tests/test_chord_engine.py`

**Interfaces:**
- Consumes: `GENRE_IDS`, `KEY_ROOTS`, `KeyMode`, `LoopBars`, `mode_family_for_key_mode` from `bar1_backend.catalog`; `parse_bar_chords`, `root_semitone` from `bar1_backend.theory`.
- Produces:
  - `ChordSpice = Literal["classic", "lush", "adventurous"]`
  - `ModeMatch = Literal["exact", "family", "other"]`
  - `ChordProgressionPreset(BaseModel)` with `id`, `genre_id`, `title`, `feeling`, `mode`, `spice`, `roman_numerals_4`, `roman_numerals_8`, `chords_c_4`, `chords_c_8`
  - `ResolvedProgression(BaseModel)` with `id`, `genre_id`, `title`, `feeling`, `mode`, `spice`, `mode_match`, `chords`, `roman_numerals`
  - `CHORD_PROGRESSIONS: tuple[ChordProgressionPreset, ...]` (78 entries: 13 genres × 6)
  - `CHORD_PROGRESSIONS_BY_ID: dict[str, ChordProgressionPreset]`
  - `transpose_bar_chord(bar_symbol: str, semitones: int) -> str`
  - `validate_chord_bar(bar_symbol: str) -> bool`
  - `infer_genre_from_settings(bpm: int, key_mode: KeyMode) -> str`
  - `list_progressions(genre_id: str, key_root: str, key_mode: KeyMode, bars: LoopBars, bpm: int = 110) -> tuple[list[ResolvedProgression], str, bool]`

- [ ] **Step 1: Write failing tests for the 78-preset catalog, transposition, mode ranking, and Auto-genre heuristic**

In `backend/tests/test_chord_engine.py`:
```python
from bar1_backend.catalog import GENRE_IDS, KEY_MODES, KEY_ROOTS
from bar1_backend.chord_engine import (
    CHORD_PROGRESSIONS,
    infer_genre_from_settings,
    list_progressions,
    transpose_bar_chord,
    validate_chord_bar,
)
from bar1_backend.genres import describe_chord_tones, suggest_chord_progression


def test_catalog_has_six_valid_progressions_per_genre_across_all_keys() -> None:
    assert len(CHORD_PROGRESSIONS) == len(GENRE_IDS) * 6
    ids = [p.id for p in CHORD_PROGRESSIONS]
    assert len(ids) == len(set(ids))

    for genre_id in GENRE_IDS:
        genre_presets = [p for p in CHORD_PROGRESSIONS if p.genre_id == genre_id]
        assert len(genre_presets) == 6
        spices = {p.spice for p in genre_presets}
        assert {"classic", "lush", "adventurous"}.issubset(spices)
        for preset in genre_presets:
            assert 2 <= len(preset.title.split()) <= 5
            assert len(preset.feeling.strip()) >= 8
            assert len(preset.chords_c_4) == 4
            assert len(preset.chords_c_8) == 8
            assert len(preset.roman_numerals_4) == 4
            assert len(preset.roman_numerals_8) == 8
            for bar_symbol in (*preset.chords_c_4, *preset.chords_c_8):
                assert validate_chord_bar(bar_symbol), f"{preset.id}: {bar_symbol}"

    for root in KEY_ROOTS:
        for genre_id in GENRE_IDS:
            items, used, inferred = list_progressions(genre_id, root, "minor", bars=4)
            assert used == genre_id
            assert inferred is False
            assert len(items) == 6
            for item in items:
                assert len(item.chords) == 4
                assert all(validate_chord_bar(ch) for ch in item.chords)
                assert all("(" in desc for desc in describe_chord_tones(item.chords, bars=4))


def test_list_progressions_ranks_exact_then_family_then_other() -> None:
    major_items, _, _ = list_progressions("lofi_neosoul", "G", "major", bars=4)
    assert major_items[0].mode_match == "exact"
    assert major_items[0].mode == "major"
    ranks = [{"exact": 0, "family": 1, "other": 2}[i.mode_match] for i in major_items]
    assert ranks == sorted(ranks)

    pent_items, _, _ = list_progressions("funk", "A", "pentatonic_minor", bars=4)
    assert pent_items[0].mode_match in {"exact", "family"}


def test_transpose_bar_chord_handles_slash_and_half_bar_splits() -> None:
    assert transpose_bar_chord("Dm7 | G7", 2) == "Em7 | A7"
    assert transpose_bar_chord("G/B", 5) == "C/E"


def test_infer_genre_from_settings_and_auto_listing() -> None:
    assert infer_genre_from_settings(138, "minor") == "classic_trance"
    assert infer_genre_from_settings(122, "dorian") == "deep_house"
    assert infer_genre_from_settings(80, "lydian") == "cinematic_ambient"
    for mode in KEY_MODES:
        assert infer_genre_from_settings(100, mode) in GENRE_IDS

    items, used, inferred = list_progressions("auto", "A", "minor", bars=4, bpm=138)
    assert used == "classic_trance"
    assert inferred is True
    assert len(items) == 6


def test_genres_suggest_chord_progression_remains_backward_compatible() -> None:
    chords_4, used = suggest_chord_progression("jazz_swing", "F", "major", variation=0, bars=4)
    assert used == "jazz_swing"
    assert len(chords_4) == 4
    chords_8, _ = suggest_chord_progression("jazz_swing", "F", "major", variation=0, bars=8)
    assert len(chords_8) == 8
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && uv run pytest tests/test_chord_engine.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'bar1_backend.chord_engine'`.

- [ ] **Step 3: Implement `chord_engine.py` catalog, transposition, mode ranking, and `genres.py` delegation**

In `backend/src/bar1_backend/chord_engine.py`:
- Define `ChordSpice`, `ModeMatch`, `ChordProgressionPreset`, `ResolvedProgression`.
- Author 6 genre-authentic presets per genre across all 13 genres in `CHORD_PROGRESSIONS` (78 total), each with both standalone 4-bar (`chords_c_4`, `roman_numerals_4`) and full 8-bar (`chords_c_8`, `roman_numerals_8`) progressions, spanning `classic`, `lush`, and `adventurous` spice levels and covering both major-family and minor-family/modal flavors relevant to that genre.
- Implement `validate_chord_bar(bar_symbol: str) -> bool` using `parse_bar_chords` + `pychord.Chord` on each segment (also verifying non-empty and compatible with frontend voicing grammar: root `[A-G][#b]?`, optional quality/extensions/modifiers, optional `/bass`).
- Implement `transpose_bar_chord(bar_symbol: str, semitones: int) -> str` splitting on `"|"` and transposing each chord via `pychord.Chord`.
- Implement `infer_genre_from_settings(bpm: int, key_mode: KeyMode) -> str` mapping BPM + mode cleanly across the 13 genres.
- Implement `list_progressions(...)` sorting by `exact` (`preset.mode == key_mode`) → `family` (same `mode_family_for_key_mode`, treating `pentatonic_minor` as minor family) → `other`.
- Update `suggest_chord_progression` in `backend/src/bar1_backend/genres.py` to delegate to `chord_engine.list_progressions` (preserving exact signature & return type `tuple[list[str], str]`).

- [ ] **Step 4: Run backend tests, lint, and typecheck**

Run: `cd backend && uv run pytest tests/test_chord_engine.py tests/test_genres_and_groove.py -v && uv run ruff check src/bar1_backend/chord_engine.py src/bar1_backend/genres.py && uv run pyright`
Expected: PASS (all existing `test_genres_and_groove.py` tests and new `test_chord_engine.py` tests pass).

- [ ] **Step 5: Commit**

```bash
git add backend/src/bar1_backend/chord_engine.py backend/src/bar1_backend/genres.py backend/tests/test_chord_engine.py
git commit -m "feat(chords): add 78 genre/mode chord progressions and auto-genre inference"
```

---

### Task 2: Deterministic Spice Transforms, Locked-Bar Shuffle & Instant Per-Bar Alternatives

**Files:**
- Modify: `backend/src/bar1_backend/chord_engine.py`
- Test: `backend/tests/test_chord_engine.py`

**Interfaces:**
- Consumes: Task 1 exports in `bar1_backend.chord_engine`.
- Produces:
  - `ChordTransform = Literal["simplify_triads", "add_extensions", "make_spicier", "add_turnaround", "darker_color", "brighter_color"]`
  - `ChordAlternativeCategory = Literal["color", "substitute", "borrowed", "leading"]`
  - `ChordAlternative(BaseModel)` with `symbol: str`, `category: ChordAlternativeCategory`, `label: str`
  - `SuggestedProgressionResult(BaseModel)` with `chords: list[str]`, `genre_used: str`, `progression_id: str | None`, `title: str | None`, `feeling: str | None`, `roman_numerals: list[str]`, `spice: ChordSpice`
  - `apply_spice_level(chords: list[str], key_root: str, key_mode: KeyMode, spice: ChordSpice, locked_bars: list[int] | None = None, bars: LoopBars = 4) -> list[str]`
  - `transform_chords(chords: list[str], key_root: str, key_mode: KeyMode, transform: ChordTransform, locked_bars: list[int] | None = None, bars: LoopBars = 4) -> list[str]`
  - `suggest_progression(genre_id: str, key_root: str, key_mode: KeyMode, bars: LoopBars = 4, variation: int = 0, spice: ChordSpice | None = None, current_chords: list[str] | None = None, locked_bars: list[int] | None = None, bpm: int = 110) -> SuggestedProgressionResult`
  - `compute_bar_alternatives(chords: list[str], bar_index: int, key_root: str, key_mode: KeyMode, genre_id: str, spice: ChordSpice = "lush", bars: LoopBars = 4) -> list[ChordAlternative]`

- [ ] **Step 1: Write failing tests for spice transforms, locked-bar invariants, all-bars-locked, and per-bar alternatives**

Append to `backend/tests/test_chord_engine.py`:
```python
from bar1_backend.chord_engine import (
    apply_spice_level,
    compute_bar_alternatives,
    suggest_progression,
    transform_chords,
)


def test_apply_spice_level_respects_locked_bars_and_validates() -> None:
    base = ["Am", "F", "Dm", "E"]
    lush = apply_spice_level(base, "A", "minor", "lush", locked_bars=[0], bars=4)
    assert lush[0] == "Am"
    assert lush != base
    assert all(validate_chord_bar(c) for c in lush)

    classic = apply_spice_level(["Am9", "Fmaj9", "Dm11", "E7#9"], "A", "minor", "classic", locked_bars=[3], bars=4)
    assert classic[3] == "E7#9"
    assert classic[0] in {"Am", "Am7"}
    assert all(validate_chord_bar(c) for c in classic)


def test_transform_chords_all_six_transforms_preserve_locks() -> None:
    start = ["Am9", "Fmaj7", "Dm9", "E7"]
    for tx in ("simplify_triads", "add_extensions", "make_spicier", "add_turnaround", "darker_color", "brighter_color"):
        out = transform_chords(start, "A", "minor", tx, locked_bars=[1], bars=4)
        assert len(out) == 4
        assert out[1] == "Fmaj7"
        assert all(validate_chord_bar(c) for c in out)


def test_suggest_progression_preserves_locked_bars_and_handles_all_locked() -> None:
    current = ["Am9", "Fmaj7", "Dm9", "E7#9"]
    partial = suggest_progression(
        "lofi_neosoul", "A", "minor", bars=4, variation=1,
        current_chords=current, locked_bars=[0, 2],
    )
    assert partial.chords[0] == "Am9"
    assert partial.chords[2] == "Dm9"
    assert all(validate_chord_bar(c) for c in partial.chords)

    # Review Focus #1: all bars locked returns untouched without error
    all_locked = suggest_progression(
        "lofi_neosoul", "A", "minor", bars=4, variation=2,
        current_chords=current, locked_bars=[0, 1, 2, 3, 7],  # out-of-range lock ignored
    )
    assert all_locked.chords == current


def test_compute_bar_alternatives_returns_ranked_valid_unique_swaps() -> None:
    alts = compute_bar_alternatives(
        ["Am9", "Fmaj7", "Dm9", "E7"], bar_index=3,
        key_root="A", key_mode="minor", genre_id="lofi_neosoul", spice="lush", bars=4,
    )
    assert 4 <= len(alts) <= 6
    symbols = [a.symbol for a in alts]
    assert len(symbols) == len(set(symbols))
    assert "E7" not in symbols
    assert all(validate_chord_bar(s) for s in symbols)
    assert any(a.category == "leading" for a in alts)

    # Review Focus #3: blank or unparseable bar still returns valid diatonic/modal alternatives
    for bad in ("", "Xyz?"):
        recovered = compute_bar_alternatives(
            ["Am9", bad, "Dm9", "E7"], bar_index=1,
            key_root="A", key_mode="minor", genre_id="lofi_neosoul", spice="classic", bars=4,
        )
        assert 4 <= len(recovered) <= 6
        assert all(validate_chord_bar(a.symbol) for a in recovered)
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && uv run pytest tests/test_chord_engine.py -v`
Expected: FAIL with `ImportError` for the new functions.

- [ ] **Step 3: Implement deterministic transforms, locked-bar shuffle, and per-bar alternatives in `chord_engine.py`**

In `backend/src/bar1_backend/chord_engine.py`:
- Normalize `locked_bars` to `{i for i in (locked_bars or []) if 0 <= i < bars}` everywhere so out-of-bounds indices never fail.
- Implement `apply_spice_level` and `transform_chords`: parse each unlocked bar (handling `A | B` splits cleanly), strip/add quality extensions, apply modal borrowing (`darker_color` / `brighter_color`), or build cadential turnarounds (`add_turnaround` using `ii | V` or altered `V7#9` on the final bar when unlocked), validating every transformed symbol via `validate_chord_bar`.
- Implement `suggest_progression`: if `locked_bars` is empty, select the `variation`-th mode-ranked preset (applying `spice` if explicitly provided); if all bars `0..bars-1` are locked, return `current_chords[:bars]` verbatim; if partially locked, pin locked bars from `current_chords` and fill unlocked slots from the candidate preset while avoiding unintended adjacent duplicates when an unlocked diatonic neighbor exists.
- Implement `compute_bar_alternatives`: build candidates across `color` (same root quality/extension variants), `substitute` (relative major/minor, IV↔ii7, tritone sub on dominants), `borrowed` (modal interchange for `key_mode`), and `leading` (secondary dominant `V7` or half-bar `ii | V` into next bar `(bar_index + 1) % bars`). Gracefully fall back to scale degree candidates when the current bar is empty or unparseable. Deduplicate, exclude exact current symbol, filter by `validate_chord_bar`, and return 4–6 items prioritized by `spice`.

- [ ] **Step 4: Run backend tests, lint, and typecheck**

Run: `cd backend && uv run pytest tests/test_chord_engine.py -v && uv run ruff check src/bar1_backend/chord_engine.py && uv run pyright`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/bar1_backend/chord_engine.py backend/tests/test_chord_engine.py
git commit -m "feat(chords): add spice transforms, locked-bar shuffle, and per-bar alternatives"
```

---

### Task 3: Jev Chord Router (`jev.py`) & Dock LLM Chord Composer (`prompts.py`, `openrouter.py`)

**Files:**
- Modify: `backend/src/bar1_backend/jev.py`
- Modify: `backend/src/bar1_backend/prompts.py`
- Modify: `backend/src/bar1_backend/openrouter.py`
- Test: `backend/tests/test_jev.py`, `backend/tests/test_openrouter.py`

**Interfaces:**
- Consumes: `ChordProgressionPreset`, `ChordSpice`, `ChordTransform`, `validate_chord_bar` from `bar1_backend.chord_engine`; `GenrePack`, `GENRES`, `GENRES_BY_ID` from `bar1_backend.genres`.
- Produces:
  - In `bar1_backend.jev`:
    - `CHORD_CURATED_CONFIDENCE_THRESHOLD = 0.70`
    - `CHORD_TRANSFORM_CONFIDENCE_THRESHOLD = 0.75`
    - `JevChordDecision(dataclass, frozen=True)` with `route: Literal["pick_curated", "deterministic_transform", "llm_compose"]`, `genre_id: str | None`, `preset_id: str | None`, `transform: ChordTransform | None`, `route_confidence: float`, `prompt_tokens: int`, `cost_usd: float | None`
    - `JevClient.plan_chord_assist(settings: LoopSettings, prompt: str, spice: ChordSpice, locked_bars: list[int], existing_tracks: list[TrackData], candidate_presets: list[ChordProgressionPreset] | None = None) -> JevChordDecision | None`
    - `JevClient.pick_chord_preset(settings: LoopSettings, prompt: str, spice: ChordSpice, candidate_presets: list[ChordProgressionPreset]) -> tuple[str | None, float, int, float | None]` (used for the 2nd Decisions call when `settings.genre == "auto"` and `route == "pick_curated"`)
  - In `bar1_backend.prompts`:
    - `CHORD_SYSTEM_PROMPT: str`
    - `build_chord_assist_user_prompt(settings: LoopSettings, prompt: str, spice: ChordSpice, locked_bars: list[int], existing_tracks: list[TrackData], genre: GenrePack | None = None) -> str`
  - In `bar1_backend.openrouter`:
    - `ComposedChordsResult(BaseModel)` with `title: str`, `feeling: str`, `chords: list[str]`, `roman_numerals: list[str]`
    - `OpenRouterClient.compose_chords(settings: LoopSettings, prompt: str, spice: ChordSpice, locked_bars: list[int], existing_tracks: list[TrackData], model: str | None = None, genre: GenrePack | None = None) -> tuple[ComposedChordsResult, UsageStats]`

- [ ] **Step 1: Write failing tests for Jev chord routing and OpenRouter chord composition + 1-shot repair**

Append to `backend/tests/test_jev.py`:
```python
from bar1_backend.chord_engine import CHORD_PROGRESSIONS


@pytest.mark.anyio
async def test_jev_plan_chord_assist_routes_curated_transform_and_llm() -> None:
    lofi_presets = [p for p in CHORD_PROGRESSIONS if p.genre_id == "lofi_neosoul"]

    def handler_curated(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "answers": {
                    "route": {"type": "choice", "choice": "pick_curated", "confidence": 0.88},
                    "transform": {"type": "choice", "choice": "none", "confidence": 0.90},
                    "preset_id": {"type": "choice", "choice": lofi_presets[0].id, "confidence": 0.85},
                },
                "usage": {"prompt_tokens": 140, "cost": 0.000006},
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler_curated)) as client:
        jev = JevClient(config=JevConfig(api_key="sk-test"), http_client=client)
        decision = await jev.plan_chord_assist(
            settings=LoopSettings(genre="lofi_neosoul", key_root="A", key_mode="minor"),
            prompt="warm bittersweet late night lo-fi",
            spice="lush",
            locked_bars=[],
            existing_tracks=[],
            candidate_presets=lofi_presets,
        )
    assert decision is not None
    assert decision.route == "pick_curated"
    assert decision.preset_id == lofi_presets[0].id

    # Locked bars disallow pick_curated -> escalates to llm_compose
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler_curated)) as client:
        jev = JevClient(config=JevConfig(api_key="sk-test"), http_client=client)
        locked = await jev.plan_chord_assist(
            settings=LoopSettings(genre="lofi_neosoul", chords=["Am9", "Fmaj7", "Dm9", "E7"]),
            prompt="warm bittersweet late night lo-fi",
            spice="lush",
            locked_bars=[0],
            existing_tracks=[],
            candidate_presets=lofi_presets,
        )
    assert locked is not None
    assert locked.route == "llm_compose"
```

Append to `backend/tests/test_openrouter.py`:
```python
@pytest.mark.anyio
async def test_compose_chords_validates_locks_and_repairs_bad_symbols() -> None:
    calls = 0

    def handler(_request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        if calls == 1:
            # First attempt violates locked bar 0 and emits an invalid chord symbol
            content = '{"title":"Bad","feeling":"broken","chords":["Cm9","NotAChord","Dm9","E7"],"roman_numerals":["i","?","iv","V"]}'
        else:
            content = '{"title":"Midnight Sway","feeling":"Smoky neo-soul lift","chords":["Am9","Fmaj9","Dm9","Bm7b5 | E7b9"],"roman_numerals":["i9","VImaj9","iv9","iiø | V7b9"]}'
        return httpx.Response(
            200,
            json={
                "choices": [{"message": {"content": content}}],
                "usage": {"prompt_tokens": 200, "completion_tokens": 60, "total_tokens": 260},
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        or_client = OpenRouterClient(
            config=OpenRouterConfig(api_key="sk-test"),
            http_client=client,
        )
        result, usage = await or_client.compose_chords(
            settings=LoopSettings(key_root="A", key_mode="minor", bars=4, chords=["Am9", "F", "Dm", "E7"]),
            prompt="smoky turnaround bridging bar 1",
            spice="adventurous",
            locked_bars=[0],
            existing_tracks=[],
        )

    assert calls == 2
    assert result.title == "Midnight Sway"
    assert result.chords[0] == "Am9"
    assert result.chords[3] == "Bm7b5 | E7b9"
    assert usage.routed_via == "llm"
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && uv run pytest tests/test_jev.py tests/test_openrouter.py -k "chord" -v`
Expected: FAIL with `AttributeError` (`plan_chord_assist` / `compose_chords` missing).

- [ ] **Step 3: Implement Jev chord routing, chord prompts, and OpenRouter `compose_chords`**

- In `backend/src/bar1_backend/jev.py`: add `_CHORD_TRANSFORMS`, `JevChordDecision`, `plan_chord_assist`, and `pick_chord_preset`. Enforce confidence gates (`>= 0.70` for `pick_curated` with `locked_bars` empty; `>= 0.75` for `deterministic_transform` with non-empty `current_chords`), downgrading ineligible routes to `"llm_compose"`.
- In `backend/src/bar1_backend/prompts.py`: add `CHORD_SYSTEM_PROMPT` (strict JSON schema `{"title","feeling","chords","roman_numerals"}`, `pychord`-parseable standard symbols or `"A | B"` half-bar splits) and `build_chord_assist_user_prompt` (key, mode, BPM, bars, genre harmonic rules, `spice`, current chords, explicit locked-bar constraints, existing track summaries, user prompt).
- In `backend/src/bar1_backend/openrouter.py`: add `ComposedChordsResult` and `compose_chords(...)`. Validate exact bar count (`settings.bars`), verbatim preservation of every index in `locked_bars` (if all bars are locked, return current chords directly without wasting an LLM call), and `validate_chord_bar` on every bar; run 1-shot repair retry with exact violation feedback if validation fails, raising `GenerationParseError` if the repair also fails.

- [ ] **Step 4: Run tests, lint, and typecheck**

Run: `cd backend && uv run pytest tests/test_jev.py tests/test_openrouter.py -v && uv run ruff check src/bar1_backend/jev.py src/bar1_backend/prompts.py src/bar1_backend/openrouter.py && uv run pyright`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/bar1_backend/jev.py backend/src/bar1_backend/prompts.py backend/src/bar1_backend/openrouter.py backend/tests/test_jev.py backend/tests/test_openrouter.py
git commit -m "feat(chords): add Jev chord assist router and OpenRouter chord composer"
```

---

### Task 4: Track Role Persistence, All 7 Chord Endpoints & Safe Track Re-sync

**Files:**
- Modify: `backend/src/bar1_backend/schemas.py`
- Modify: `backend/src/bar1_backend/main.py`
- Test: `backend/tests/test_api.py`

**Interfaces:**
- Consumes: `chord_engine` (Tasks 1–2), `jev.plan_chord_assist` / `pick_chord_preset`, `openrouter.compose_chords` (Task 3), `infer_chords_from_tracks` (`theory.py`), `compose_symbolic_track` (`symbolic.py`).
- Produces:
  - `TrackData.role: MusicalRole | None = None` (populated on `/api/tracks/generate`, `/api/tracks/refine`, `/api/tracks/extend`, `/api/tracks/compose`, `/api/tracks/resync`).
  - `GET /api/chords/library` → `ChordLibraryResponse(genre_used, genre_inferred, progressions)`
  - `POST /api/chords/suggest` (backward-compatible) → `SuggestChordsResponse(chords, chord_tones, genre_used, progression_id, title, feeling, roman_numerals, spice)`
  - `POST /api/chords/transform` → `TransformChordsResponse(chords, chord_tones, genre_used, transform_applied)`
  - `POST /api/chords/alternatives` → `ChordAlternativesResponse(bar_index, current_symbol, alternatives)`
  - `POST /api/chords/assist` → `ChordAssistResponse(chords, chord_tones, genre_used, title, feeling, roman_numerals, progression_id, usage)`
  - `POST /api/chords/detect` → `DetectChordsResponse(chords, chord_tones, detected_count)`
  - `POST /api/tracks/resync` → `ResyncTracksResponse(tracks, synced_track_ids, skipped_track_ids, failed_track_ids, warnings, usage)`

- [ ] **Step 1: Write failing API tests for all new/upgraded endpoints and Re-sync edge cases**

Append to `backend/tests/test_api.py`:
- `test_chord_library_transform_alternatives_and_detect_endpoints`: verifies `GET /api/chords/library` (known genre + `auto`), `POST /api/chords/suggest` with `locked_bars` + out-of-range lock indices (Review Focus #5), `POST /api/chords/transform` with `spice="adventurous"` preserving locked bars, `POST /api/chords/alternatives` returning 4–6 valid options, and `POST /api/chords/detect` inferring chords from sample tracks.
- `test_chord_assist_endpoint_jev_curated_transform_and_force_llm`: mocks `JevClient` and `OpenRouterClient.compose_chords` to verify (a) Jev `pick_curated` returns `$0` LLM tokens (`routed_via="jev_deterministic"`), (b) Jev `deterministic_transform` applies transform in place, (c) `force_llm=True` bypasses curated/transform and invokes `compose_chords` (`routed_via="jev_assisted_llm"` or `"llm"`).
- `test_resync_tracks_backing_only_unclassified_and_partial_failure` (Review Focus #4):
  - Tests mixed arrangement: 4-bar `chords` (`role="chords"`), 8-bar `bass` (`role="bass"`), 4-bar legacy unclassified `pizzicato_strings` (`role=None`, prompt `"bouncy ostinato"`), and 4-bar `melody` (`role="melody"`).
  - `mode="backing_only"`: syncs `chords` (stays 4 bars) and `bass` (stays 8 bars) deterministically (`cost_usd == 0.0`); skips `pizzicato_strings` and `melody` into `skipped_track_ids`.
  - `mode="all"` with missing `OPENROUTER_API_KEY`: returns HTTP 503 up front.
  - `mode="all"` where 1 melodic `refine_track` succeeds and 1 raises `OpenRouterRequestError`: returns HTTP 200 with updated symbolic + successful melodic track, failed ID in `failed_track_ids`, non-empty `warnings`, and original notes preserved for the failed track.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && uv run pytest tests/test_api.py -k "chord or resync" -v`
Expected: FAIL with 404 / missing schema fields.

- [ ] **Step 3: Implement schemas and endpoints in `schemas.py` and `main.py`**

- Add optional `role: MusicalRole | None = None` to `TrackData` in `schemas.py` and set it via `model_copy(update={"role": resolved_role})` in `generate_track`, `refine_track`, `extend_track`, and `compose_track` in `main.py`.
- Add all chord & resync Pydantic schemas in `schemas.py`.
- Implement the 7 endpoints in `main.py`:
  - In `/api/chords/assist`: if `settings.genre == "auto"`, use Jev's `genre_id` (falling back to `infer_genre_from_settings(settings.bpm, settings.key_mode)`). If `not request.force_llm` and Jev routes to `pick_curated` (doing the 2nd `pick_chord_preset` call if `genre == "auto"`), return that preset with `routed_via="jev_deterministic"`. If `not request.force_llm` and Jev routes to `deterministic_transform`, run `transform_chords` with `routed_via="jev_deterministic"`. Otherwise call `OpenRouterClient.compose_chords`, combining Jev + LLM token/cost telemetry.
  - In `/api/tracks/resync`: classify each track via `track.role or resolve_musical_role(None, track.prompt, instrument)`. Symbolic roles (`chords`, `pad`, `bass`, `arp`) re-compose in dependency order (`chords`/`pad` → `bass` → `arp`) at each track's own `track.bars` with critic clamp, preserving `id`, `name`, `instrument_id`, `bars`, `muted`, `solo`, `volume`, and `role`. Unclassified (`None`) + `melody` + `counter_melody` are skipped in `backing_only` and refined concurrently via `asyncio.gather(..., return_exceptions=True)` in `all` mode (checking API key up front for HTTP 503 when AI tracks exist; returning HTTP 502/422 only if every attempted track failed).

- [ ] **Step 4: Run full backend test suite, lint, and typecheck**

Run: `cd backend && uv run pytest && uv run ruff format --check . && uv run ruff check . && uv run pyright`
Expected: PASS with zero errors.

- [ ] **Step 5: Commit**

```bash
git add backend/src/bar1_backend/schemas.py backend/src/bar1_backend/main.py backend/tests/test_api.py
git commit -m "feat(api): add chord engine endpoints, track role persistence, and safe track resync"
```

---

### Task 5: Frontend Types, API Client, Store Batch-Undo & Half-Bar / Single-Chord Audio Preview

**Files:**
- Modify: `frontend/src/types/music.ts`
- Modify: `frontend/src/api/client.ts`
- Modify: `frontend/src/state/useLoopStore.ts`
- Modify: `frontend/src/music/chords.ts`
- Modify: `frontend/src/audio/engine.ts`
- Test: `frontend/src/music/chords.test.ts`, `frontend/src/audio/engine.test.ts`, `frontend/src/api/client.test.ts`, `frontend/src/state/useLoopStore.test.ts`

**Interfaces:**
- Consumes: Task 4 REST contracts.
- Produces:
  - `frontend/src/types/music.ts`: `MusicalRole`, optional `TrackData.role`, `ChordSpice`, `ChordTransform`, `ChordAlternativeCategory`, `ChordAlternative`, `ChordProgressionItem`, `ChordLibraryResponse`, `SuggestChordsResponse`, `TransformChordsResponse`, `ChordAlternativesResponse`, `ChordAssistResponse`, `DetectChordsResponse`, `ResyncMode`, `ResyncTracksResponse`, `ActiveChordMeta`.
  - `frontend/src/api/client.ts`: `fetchChordLibrary`, `suggestChords`, `transformChords`, `fetchChordAlternatives`, `assistChords`, `detectChords`, `resyncTracks` (each accepting optional `AbortSignal` on read/browse helpers).
  - `frontend/src/state/useLoopStore.ts`: `replaceTracksWithUndo(updatedTracks: TrackData[]): void`.
  - `frontend/src/music/chords.ts`: `ChordPreviewSegment { barIndex, startBeatInBar, durationBeats, symbol, midiNotes }`, `buildChordPreviewSegments(chords, bars)` (splitting `"A | B"` into `[0, 2)` and `[2, 4)`), keeping `buildChordPreviewNotes` backward-compatible.
  - `frontend/src/audio/engine.ts`: half-bar segment scheduling inside `previewChords(...)` and new `previewSingleChord(symbol: string): Promise<boolean>`.

- [ ] **Step 1: Write failing unit tests for half-bar preview, single-chord audition, batch undo, and new API client methods**

- In `frontend/src/music/chords.test.ts`: test `buildChordPreviewSegments(["Am9", "Bm7b5 | E7b9", "", "Xyz?"], 4)` splits bar 1 into two 2-beat segments (`startBeatInBar: 0` & `2`) and ignores blank/invalid bars without throwing (Review Focus #3).
- In `frontend/src/audio/engine.test.ts`: test `previewChords` schedules both halves of `"Dm7 | G7"` at beat offsets `0` and `2`, and `previewSingleChord("Am9")` plays rolled notes while `previewSingleChord("Xyz?")` returns `false`.
- In `frontend/src/state/useLoopStore.test.ts`: test `replaceTracksWithUndo([updatedA, updatedB])` updates both tracks, preserves each track's `muted`/`solo`/`volume`, and allows independent `undoTrack(a.id)` and `undoTrack(b.id)`.
- In `frontend/src/api/client.test.ts`: test `fetchChordLibrary`, `transformChords`, `fetchChordAlternatives`, `assistChords`, `detectChords`, and `resyncTracks` payloads and error handling.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd frontend && npm run test -- src/music/chords.test.ts src/audio/engine.test.ts src/state/useLoopStore.test.ts src/api/client.test.ts`
Expected: FAIL on missing exports/methods.

- [ ] **Step 3: Implement frontend types, client methods, batch-undo helper, and audio preview upgrades**

- Update `frontend/src/types/music.ts` and `frontend/src/api/client.ts` matching Task 4's exact JSON shapes.
- Add `replaceTracksWithUndo` in `frontend/src/state/useLoopStore.ts` reusing `pushTrackUndo`.
- Update `frontend/src/music/chords.ts` with `buildChordPreviewSegments` and update `frontend/src/audio/engine.ts` to schedule per-segment offsets/durations in `previewChords` and implement `previewSingleChord`.

- [ ] **Step 4: Run tests, typecheck, and lint**

Run: `cd frontend && npm run test -- src/music/chords.test.ts src/audio/engine.test.ts src/state/useLoopStore.test.ts src/api/client.test.ts && npm run typecheck && npm run lint`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/types/music.ts frontend/src/api/client.ts frontend/src/state/useLoopStore.ts frontend/src/music/chords.ts frontend/src/audio/engine.ts frontend/src/music/chords.test.ts frontend/src/audio/engine.test.ts frontend/src/state/useLoopStore.test.ts frontend/src/api/client.test.ts
git commit -m "feat(frontend): add chord engine types, API client, batch undo, and half-bar audio preview"
```

---

### Task 6: `ChordBarAlternatives` Popover & `ChordDrawer` Components

**Files:**
- Create: `frontend/src/components/ChordBarAlternatives.tsx`
- Create: `frontend/src/components/ChordDrawer.tsx`
- Test: `frontend/src/components/ChordBarAlternatives.test.tsx`, `frontend/src/components/ChordDrawer.test.tsx`

**Interfaces:**
- Consumes: `ChordAlternative`, `ChordProgressionItem`, `ChordSpice` from `../types/music`.
- Produces:
  - `ChordBarAlternatives(props: { barIndex, currentSymbol, nextSymbol, alternatives, isLoading, onPreviewChord(symbol), onSelectAlternative(symbol), onClose() })`
  - `ChordDrawer(props: { genreLabel, genreInferred, keyLabel, spice, hasChords, hasLockedBars, progressions, activeProgressionId, isLoadingLibrary, isTransforming, isAssisting, apiKeyConfigured, onChangeSpice(spice), onRespice(), onPreviewProgression(chords), onApplyProgression(item), onAssist(prompt, forceLlm) })`

- [ ] **Step 1: Write failing component tests for `ChordBarAlternatives` and `ChordDrawer`**

- In `frontend/src/components/ChordBarAlternatives.test.tsx`: renders category badge, chord symbol, rationale label; clicking preview fires `onPreviewChord(symbol)` without closing; clicking an alternative fires `onSelectAlternative(symbol)`; Escape key fires `onClose`.
- In `frontend/src/components/ChordDrawer.test.tsx`: renders genre/key readout + `(Auto)` badge when `genreInferred`, Spice segmented buttons (`Classic`, `Lush`, `Adventurous`), `Re-spice` button (only enabled when `hasChords`), progression cards with title + feeling + chords + Roman numerals + preview/apply callbacks, and AI Vibe form submitting `onAssist(prompt, false)` on Apply and `onAssist(prompt, true)` on AI Invent (disabled when `!apiKeyConfigured`).

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd frontend && npm run test -- src/components/ChordBarAlternatives.test.tsx src/components/ChordDrawer.test.tsx`
Expected: FAIL with missing module errors.

- [ ] **Step 3: Implement `ChordBarAlternatives.tsx` and `ChordDrawer.tsx`**

Match Bar1's compact studio dark palette (`--mc-panel`, `--mc-lane`, `--mc-orange`, `--mc-green`, `mc-mono` chord typography). Keep progression cards crisp (responsive 2–3 column compact grid) and popover accessible (`role="dialog"`, Escape & outside-click close).

- [ ] **Step 4: Run tests, typecheck, and lint**

Run: `cd frontend && npm run test -- src/components/ChordBarAlternatives.test.tsx src/components/ChordDrawer.test.tsx && npm run typecheck && npm run lint`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/components/ChordBarAlternatives.tsx frontend/src/components/ChordDrawer.tsx frontend/src/components/ChordBarAlternatives.test.tsx frontend/src/components/ChordDrawer.test.tsx
git commit -m "feat(ui): add ChordDrawer and ChordBarAlternatives components"
```

---

### Task 7: Channel Rack Chord Strip Upgrade & Adaptive Re-sync Banner (`ChannelRack.tsx`)

**Files:**
- Modify: `frontend/src/components/ChannelRack.tsx`
- Test: `frontend/src/components/ChannelRack.test.tsx`

**Interfaces:**
- Consumes: `ChordDrawer`, `ChordBarAlternatives` (Task 6); `ActiveChordMeta`, `ChordAlternative`, `ChordProgressionItem`, `ChordSpice`, `ResyncMode` (Task 5).
- Produces: Extended `ChannelRackProps` (all new chord-engine props optional with safe defaults so existing callers/tests stay green) adding drawer toggle, `Detect`, active title badge, per-bar Lock (`🔒`) & Alternatives (`▾`), drawer mount, and adaptive Re-sync banner (`Re-sync Tracks ($0)` / `Sync Melodies (AI)` / `Sync Backing ($0)` + `Sync All (+ AI Melodies)`).

- [ ] **Step 1: Write failing tests in `ChannelRack.test.tsx` for locks, alternatives trigger, drawer toggle, detect button, and adaptive Re-sync banner**

Append to `frontend/src/components/ChannelRack.test.tsx`:
- Existing tests remain unchanged and passing (`Suggest Chords`, `Shuffle Chords`, `Clear chord chart`).
- Verify per-bar `Lock bar 1` toggle calls `onToggleChordLock(0)` and shows locked styling.
- Verify `Alternatives for bar 1` button calls `onOpenBarAlternatives(0)` and renders `ChordBarAlternatives` when `activeAlternativesBarIndex === 0`.
- Verify `Chords` drawer toggle opens `ChordDrawer` when `chordDrawerOpen === true` and `Detect` button appears when `tracks.length > 0`.
- Verify adaptive Re-sync banner:
  - Backing-only tracks → shows `Re-sync Tracks ($0)` button only.
  - Melody-only tracks → shows `Sync Melodies (AI)` button only.
  - Mixed tracks → shows both `Sync Backing ($0)` and `Sync All (+ AI Melodies)` buttons plus Dismiss.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd frontend && npm run test -- src/components/ChannelRack.test.tsx`
Expected: FAIL on new tests.

- [ ] **Step 3: Update `ChannelRack.tsx`**

- Keep collapsed vertical footprint compact.
- Add `Chords` toggle button (`aria-expanded={chordDrawerOpen}`), `Detect` button (when `tracks.length > 0 && onDetectChords`), keeping `Suggest Chords` / `Shuffle Chords` and `Clear chord chart` accessible names intact.
- Display `activeChordMeta?.title` (with `title={activeChordMeta.feeling}`) inside the `CHORDS` label well when present.
- Add compact hover/active Lock (`🔒`) and Alternatives (`▾`) micro-buttons on each bar cell, mounting `ChordBarAlternatives` on the active bar.
- Mount `ChordDrawer` below the chord row when `chordDrawerOpen` is true.
- Mount the slim inline Re-sync banner when `showResyncBanner && tracks.length > 0`, adapting buttons based on symbolic vs. AI-refined track counts (using `track.role` with fallback matching `Bass` / `pad_2_warm` / `lead_2_sawtooth`).

- [ ] **Step 4: Run tests, typecheck, and lint**

Run: `cd frontend && npm run test -- src/components/ChannelRack.test.tsx && npm run typecheck && npm run lint`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/components/ChannelRack.tsx frontend/src/components/ChannelRack.test.tsx
git commit -m "feat(ui): upgrade ChannelRack chord strip with locks, alternatives, drawer, and resync banner"
```

---

### Task 8: Full Studio Wiring in `App.tsx` & End-to-End Verification

**Files:**
- Modify: `frontend/src/App.tsx`
- Test: `frontend/src/App.test.tsx`

**Interfaces:**
- Consumes: All Task 5 client/store/audio APIs and Task 7 `ChannelRack` props.
- Produces: Complete end-to-end Chord Engine studio workflow in `App.tsx`.

- [ ] **Step 1: Write failing integration tests in `App.test.tsx`**

Append tests to `frontend/src/App.test.tsx`:
- Opening the Chord Drawer fetches `/api/chords/library`, renders progression cards, and applying a card updates chords + syncs Spice + preserves locked bars.
- Rapid genre/key changes while drawer is open ignore stale earlier `/api/chords/library` responses (Review Focus #2).
- Switching `8 Bars` → `4 Bars` prunes locked bar indices `>= 4` before calling `/api/chords/suggest` (Review Focus #5).
- Submitting AI Vibe prompt calls `/api/chords/assist`, sets chords + title + updates `lastUsage` in Composer Dock.
- Clicking `Detect` calls `/api/chords/detect` and populates the chord strip.
- Editing/applying chords when tracks exist reveals the Re-sync banner; clicking Re-sync calls `/api/tracks/resync`, updates tracks via `replaceTracksWithUndo` (allowing per-track Undo), updates `lastUsage`, and surfaces any `warnings`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd frontend && npm run test -- src/App.test.tsx`
Expected: FAIL on new integration tests.

- [ ] **Step 3: Wire chord engine state and handlers in `App.tsx`**

- Add state: `chordDrawerOpen`, `chordSpice` (default `"lush"`), `lockedChordBars: ReadonlySet<number>`, `activeChordMeta: ActiveChordMeta | null`, `chordLibrary` (`genreUsed`, `genreInferred`, `progressions`), `isLoadingChordLibrary`, `isTransformingChords`, `isAssistingChords`, `isDetectingChords`, `isResyncingTracks`, `chordsDirtyForSync`, `alternativesBarIndex`, `barAlternatives`, `isLoadingAlternatives`.
- Use `AbortController` + monotonically increasing request-ID refs for `/api/chords/library` and `/api/chords/alternatives` so stale responses are always discarded.
- Wire `handleSuggestChords` (pass `spice`, `current_chords`, `locked_bars`, `bpm`; update `activeChordMeta`), `handleApplyProgression` (preserve locked bars, sync `chordSpice` to `item.spice`), `handleRespice` (`transformChords`), `handleAssistChords` (`assistChords` + `store.setLastUsage`), `handleDetectChords` (`detectChords`), `handleOpenBarAlternatives` (`fetchChordAlternatives`), `handlePreviewSingleChord` (`getEngine().previewSingleChord`), `handlePreviewProgression` (`getEngine().previewChords`), and `handleResyncTracks` (`resyncTracks` → `store.replaceTracksWithUndo` + `store.setLastUsage` + surface any `warnings`).
- Mark `chordsDirtyForSync = true` whenever chords change to a non-empty progression while `store.tracks.length > 0` (except immediately after `Detect` from those same tracks).
- Prune `lockedChordBars` `>= 4` when `masterBars` transitions to `4`; reset chord UI state on `Clear Chords`, `New Loop`, and `Load Arrangement`.

- [ ] **Step 4: Run full repo verification suite (`verification-before-completion`)**

Run: `uv run scripts/check.py`
Expected: All 8 checks (`ruff format --check`, `ruff check`, `pyright`, `pytest`, `vitest`, `tsc`, `eslint`, `vite build`) exit 0 with zero errors.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/App.tsx frontend/src/App.test.tsx
git commit -m "feat(app): wire genre/mode chord engine, Jev+LLM assist, and undoable track resync"
```
