# Phase 1: Music-Theory Critic, Implied Chord Detection & Auto-Repair Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add deterministic music-theory verification, automatic implied chord inference from existing tracks, targeted single-pass LLM repair, and a deterministic pitch/range/monophony safety clamp to Bar1's generation, refinement, and extension pipelines.

**Architecture:** Pure-Python theory helpers in `theory.py` supply mode pitch classes, instrument range parsing, extended chord-symbol parsing (handling `7alt`/`Maj7` alongside `pychord`), and per-bar implied chord scoring. Machine-checkable genre rules in `genres.py` feed a stateless `critic.py` scorer and safety clamp, which `OpenRouterClient` invokes after JSON parsing within a shared 1-repair budget per request.

**Tech Stack:** Python 3.12, FastAPI, Pydantic, `pychord`, pytest, ruff, pyright (no new dependencies, no frontend UI changes).

**Spec:** [2026-12-04-phase1-music-critic-design.md](file:///home/adrian/Development/BarOne/docs/superpowers/specs/2026-12-04-phase1-music-critic-design.md)

## Global Constraints

- Pure Python using existing dependencies (`pychord`, Pydantic, stdlib); zero new packages and zero frontend UI changes.
- Shared 1-repair LLM budget per request across JSON parse repair and musical critic repair; musical repair triggers strictly on `bool(report.hard_issues)` and never lets a repair worsen `CriticReport.score`.
- During `extend_track`, bars `1..4` (`start_beat < 16.0`) must remain strictly verbatim in both `critique_track` (`check_bar_range=(5, 8)`) and `clamp_track_violations`.
- All existing and new checks (`uv run scripts/check.py`, including `ruff`, `pyright`, ≥80% backend coverage, and frontend checks) must pass.

## Review Focus

- Sparse tracks (1–2 notes in a 4-bar or 8-bar loop, including existing `test_openrouter.py` mocks) falsely triggering musical LLM repairs — pinned in Task 3 and Task 4.
- `extend_track` flagging or modifying bars `1..4` instead of strictly bars `5..8` — pinned in Task 3 (`check_bar_range=(5, 8)`) and Task 4.
- Combined JSON-parse failure + musical violation exceeding the shared 1-repair LLM budget (>2 calls) — pinned in Task 4 (`len(calls) == 2` + deterministic clamp).
- Musical repair returning a worse-scoring take or unparseable JSON — pinned in Task 4 (higher score wins; unparseable musical repair fails open to clamping original take).
- Built-in `genres.py` chord symbols (`G7alt`, `A7alt`, `EbMaj7`) or `genres.py` few-shots (`reggae_dub` bar-2 `Eb2`, `classic_trance` rolling bass) triggering false hard errors — pinned in Task 1 and Task 3 (calibration over all 13 `GENRES`).

---

### Task 1: Scale, Chord-Symbol, Octave-Range & Implied Chord Inference

**Files:**
- Modify: `backend/src/bar1_backend/theory.py`
- Test: `backend/tests/test_theory.py`

**Interfaces:**
- Consumes: `KeyMode`, `KEY_MODES` (`bar1_backend/catalog.py`), `TrackData` (`bar1_backend/schemas.py`), `Chord` (`pychord`), `tile_notes_to_bars` (`bar1_backend/theory.py`).
- Produces:
  - `scale_pitch_classes(key_root: str, key_mode: KeyMode) -> set[int]`
  - `parse_octave_range(octave_range: str) -> tuple[int, int]`
  - `chord_pitch_classes(symbol: str) -> tuple[int | None, int | None, set[int]]`
  - `infer_chords_from_tracks(tracks: list[TrackData], key_root: str, key_mode: KeyMode, loop_bars: int = 4) -> list[str]`

- [ ] **Step 1: Write the failing tests in `backend/tests/test_theory.py`**

Add tests verifying:
1. `scale_pitch_classes` for all 8 `KeyMode`s in `C` and transposed roots (e.g. `("C", "dorian")` → `{0, 2, 3, 5, 7, 9, 10}`, `("C", "pentatonic_minor")` → `{0, 3, 5, 7, 10}`).
2. `parse_octave_range` across every `inst.octave_range` in `INSTRUMENTS` (e.g. `"E1-G3"` → `(28, 55)`) plus `ValueError` on `"invalid"`.
3. `chord_pitch_classes` on `"Cm9"` (`(0, None, {0, 2, 3, 7, 10})`), `"EbMaj7"` (`(3, None, {2, 3, 7, 10})`), `"G7alt"` (`(7, None, {7, 11, 5, 8, 10, 3})` — root + M3 + b7 + b9 + #9 + b13), `"A7alt"`, `"Bb/D"` (`(10, 2, {2, 5, 10})`), `"Cxyz"` fallback (`(0, None, {0})`), and `""` (`(None, None, set())`).
4. `infer_chords_from_tracks`:
   - 4-bar C-minor track (`Cm`, `Ab`, `Eb`, empty bar 4) returns `["Cm", "Ab", "Eb", ""]` (or matching diatonic symbol with correct root per non-empty bar and `""` on empty bar 4).
   - 4-bar track inferred at `loop_bars=8` tiles bars `1..4` across `5..8`.
   - `pentatonic_minor` infers `"Cm"`/`"Cm7"` when strictly pentatonic, and infers `"Fm"`/`"Fm7"` only when `Ab` is present in the bar.

- [ ] **Step 2: Run test to verify it fails**

Run: `uv run --directory backend pytest tests/test_theory.py -v`
Expected: FAIL with `ImportError` (`cannot import name 'scale_pitch_classes'`).

- [ ] **Step 3: Implement the four theory helpers in `backend/src/bar1_backend/theory.py`**

- `scale_pitch_classes(key_root: str, key_mode: KeyMode) -> set[int]`: map all 8 `KeyMode` intervals relative to `root_semitone(key_root) % 12`.
- `parse_octave_range(octave_range: str) -> tuple[int, int]`: split `"LOW-HIGH"` and convert with `pitch_to_midi`; raise `ValueError` if malformed or `low > high`.
- `chord_pitch_classes(symbol: str) -> tuple[int | None, int | None, set[int]]`: handle blank input, extract optional `/Bass`, parse root PC, handle `7alt` (matching `chords.ts`: `{0, 4, 10, 13, 15, 20}` transposed by root), normalize `Maj` → `maj`, resolve via `pychord.Chord`, and fall back to `{root_pc}` (plus `slash_bass_pc` if present) if `pychord` raises `ValueError`.
- `infer_chords_from_tracks(tracks: list[TrackData], key_root: str, key_mode: KeyMode, loop_bars: int = 4) -> list[str]`: tile shorter tracks with `tile_notes_to_bars`; per bar, build weighted pitch-class histogram (duration × strong-beat weight × bass weight for notes `< 52` or lowest pitch in bar); score diatonic triads & 7ths built from `(key_root, key_mode)` (for `pentatonic_minor`, natural-minor `{i, III, iv, v, VII}` candidates with a penalty for candidate tones absent from the bar's notes); return `""` for empty bars.

- [ ] **Step 4: Run test to verify it passes**

Run: `uv run --directory backend pytest tests/test_theory.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/bar1_backend/theory.py backend/tests/test_theory.py
git commit -m "feat: add scale, chord-tone, range, and implied chord theory helpers"
```

---

### Task 2: Machine-Checkable Genre Critic Metadata

**Files:**
- Modify: `backend/src/bar1_backend/genres.py:13-752`
- Test: `backend/tests/test_genres_and_groove.py`

**Interfaces:**
- Consumes: `GenrePack`, `GENRES`, `get_genre` (`bar1_backend/genres.py`).
- Produces: `ChromaticTolerance = Literal["strict", "moderate", "chromatic"]` and `GenrePack` fields `chromatic_tolerance`, `bass_avoid_downbeat`, `offbeat_chords_only`.

- [ ] **Step 1: Write the failing test in `backend/tests/test_genres_and_groove.py`**

Add `test_genre_packs_critic_metadata`:
- Assert every genre in `GENRES` has `chromatic_tolerance in {"strict", "moderate", "chromatic"}`.
- Assert exact mappings:
  - `"strict"`: `{"classic_trance", "techno_acid", "synthwave", "reggae_dub", "cinematic_ambient", "afrobeat", "trap_dark_rnb"}`
  - `"moderate"`: `{"deep_house", "uk_garage", "funk"}`
  - `"chromatic"`: `{"jazz_swing", "lofi_neosoul", "bossa_nova"}`
- Assert `{g.id for g in GENRES if g.bass_avoid_downbeat} == {"classic_trance", "deep_house"}`.
- Assert `{g.id for g in GENRES if g.offbeat_chords_only} == {"reggae_dub"}`.

- [ ] **Step 2: Run test to verify it fails**

Run: `uv run --directory backend pytest tests/test_genres_and_groove.py -v`
Expected: FAIL with `AttributeError: 'GenrePack' object has no attribute 'chromatic_tolerance'`.

- [ ] **Step 3: Add critic metadata fields to `GenrePack` and `GENRES` in `backend/src/bar1_backend/genres.py`**

Define `ChromaticTolerance = Literal["strict", "moderate", "chromatic"]`, add `chromatic_tolerance: ChromaticTolerance = "moderate"`, `bass_avoid_downbeat: bool = False`, and `offbeat_chords_only: bool = False` to `GenrePack`, and set the exact values across the 13 `GENRES` entries.

- [ ] **Step 4: Run test to verify it passes**

Run: `uv run --directory backend pytest tests/test_genres_and_groove.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/bar1_backend/genres.py backend/tests/test_genres_and_groove.py
git commit -m "feat: add machine-checkable critic metadata to genre packs"
```

---

### Task 3: Pure-Python Music-Theory Critic & Deterministic Safety Clamp

**Files:**
- Create: `backend/src/bar1_backend/critic.py`
- Create: `backend/tests/test_critic.py`

**Interfaces:**
- Consumes: `scale_pitch_classes`, `parse_octave_range`, `chord_pitch_classes`, `midi_to_pitch`, `tile_notes_to_bars` (`bar1_backend/theory.py`); `GenrePack`, `GENRES`, `expand_chords_for_bars` (`bar1_backend/genres.py`); `InstrumentSpec`, `INSTRUMENTS_BY_ID` (`bar1_backend/catalog.py`); `LoopSettings`, `NoteEvent`, `TrackData` (`bar1_backend/schemas.py`).
- Produces:
  - `CriticIssue`, `CriticReport`
  - `CLAMPABLE_CATEGORIES = frozenset({"octave_range", "bass_polyphony", "scale_clash", "chord_clash"})`
  - `infer_role_from_instrument(instrument: InstrumentSpec) -> str | None`
  - `critique_track(track: TrackData, settings: LoopSettings, instrument: InstrumentSpec, existing_tracks: list[TrackData], genre: GenrePack | None = None, role: str | None = None, effective_chords: list[str] | None = None, check_bar_range: tuple[int, int] | None = None) -> CriticReport`
  - `clamp_track_violations(track: TrackData, settings: LoopSettings, instrument: InstrumentSpec, genre: GenrePack | None = None, role: str | None = None, effective_chords: list[str] | None = None, check_bar_range: tuple[int, int] | None = None) -> tuple[TrackData, int]`

- [ ] **Step 1: Write the failing tests in `backend/tests/test_critic.py`**

Cover each rule and edge case explicitly:
1. `octave_range`: bass note `E4` on `electric_bass_finger` (`E1-G3`) triggers HARD `octave_range`; clamping shifts by `-12` octaves into `[28, 55]` preserving pitch class.
2. `chord_clash` on bass `[0.0, 1.5)`: non-chord tone `D2` over `Cm` triggers HARD `chord_clash` and clamps to `C2`; chord-tone 3rd `Eb2` over `Cm` (e.g. `reggae_dub` bar 2) passes with 0 hard issues.
3. `scale_clash` across all 3 `chromatic_tolerance` tiers:
   - `"strict"`: sustained/strong-beat out-of-scale note is HARD; brief weak-beat passing tone <=15% is SOFT; >15% brief passing tones is HARD and clamp keeps brief notes within allowance while snapping excess.
   - `"moderate"`: sustained (`>= 0.75`) or downbeat (`0.0/2.0`) clash is HARD even in a long track; brief weak-beat passing tone <=10% is SOFT.
   - `"chromatic"`: brief/resolving chromatic approach note passes; sustained non-resolving (`>= 1.0`) or >25% clash is HARD.
   - Borrowed/altered chart chords (`G7alt`, `Dbmaj7`, `EbMaj7`) are allowed in their bar.
4. `bass_polyphony`: simultaneous bass notes within `0.05` beats trigger HARD `bass_polyphony` and clamp keeps the chord-root/lowest valid note.
5. `genre_rhythm`: `classic_trance` bass hitting beat `0.0` in >60% of active bars triggers HARD `genre_rhythm`; `reggae_dub` chords hitting downbeats `0.0/1.0/2.0/3.0` trigger HARD `genre_rhythm` both when `role="chords"` and when `role=None` (structural chord-group detection). Tracks with <4 checked notes (e.g. sparse test fixtures) do not trigger `genre_rhythm`.
6. `register_masking` & `sparse_bars`: >60% pitch/time overlap with existing non-bass track lowers `score` as SOFT only (`hard_issues == []`); empty bars lower `score` as SOFT `sparse_bars` only.
7. `check_bar_range=(5, 8)`: hard errors in bars `1..4` are ignored by `critique_track` and left untouched verbatim by `clamp_track_violations`, while bars `5..8` are checked and clamped.
8. Calibration test: iterate all 13 `GENRES` and evaluate their C-rooted `few_shot_c_bars` (`chords`, `bass`, `melody`) against appropriate instruments (`electric_piano_1`, `synth_bass_1`/`electric_bass_finger`, `lead_2_sawtooth`) — assert **0 hard issues** for every single pack.

- [ ] **Step 2: Run test to verify it fails**

Run: `uv run --directory backend pytest tests/test_critic.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'bar1_backend.critic'`.

- [ ] **Step 3: Implement `backend/src/bar1_backend/critic.py`**

Implement `CriticIssue`, `CriticReport`, `CLAMPABLE_CATEGORIES`, `infer_role_from_instrument`, `critique_track`, and `clamp_track_violations` matching all spec rules in Section 3 & 4 (with score penalties ensuring hard issues outweigh soft issues, `score` clamped to `[0.0, 1.0]`, and concise `summary` listing bar-level hard diagnostics + soft advisories).

- [ ] **Step 4: Run test to verify it passes**

Run: `uv run --directory backend pytest tests/test_critic.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/bar1_backend/critic.py backend/tests/test_critic.py
git commit -m "feat: add music-theory critic and deterministic safety clamp"
```

---

### Task 4: Wire Implied Chords, Critic Repair, Safety Clamp & Telemetry

**Files:**
- Modify: `backend/src/bar1_backend/schemas.py:126-136`
- Modify: `backend/src/bar1_backend/genres.py:940-963`
- Modify: `backend/src/bar1_backend/prompts.py:112-233`
- Modify: `backend/src/bar1_backend/openrouter.py:144-522`
- Modify: `backend/src/bar1_backend/main.py:361-466`
- Test: `backend/tests/test_openrouter.py`
- Test: `backend/tests/test_api.py`

**Interfaces:**
- Consumes: `infer_chords_from_tracks` (`bar1_backend/theory.py`); `critique_track`, `clamp_track_violations`, `infer_role_from_instrument`, `CLAMPABLE_CATEGORIES`, `CriticReport` (`bar1_backend/critic.py`).
- Produces:
  - `UsageStats` optional fields `critic_repaired: bool = False`, `critic_clamped: int = 0`.
  - `format_chord_chart_for_prompt(chords, bars=4, inferred=False)` supporting `"Inferred {bars}-bar Chord Chart from existing tracks..."`.
  - `OpenRouterClient.generate_track`, `refine_track`, `extend_track` integrating implied chords, critic evaluation, shared 1-repair budget, and deterministic safety clamp.
  - `main.py` propagating `critic_repaired` and `critic_clamped` in `UsageStats`.

- [ ] **Step 1: Write the failing tests in `backend/tests/test_openrouter.py` and `backend/tests/test_api.py`**

In `backend/tests/test_openrouter.py`:
1. `test_critic_clean_take_uses_zero_repairs`: clean track makes 1 LLM call, `usage.critic_repaired is False`, `usage.critic_clamped == 0`.
2. `test_critic_repairs_hard_violation_and_picks_higher_score`: first take has wrong-key/out-of-range notes (`len(calls) == 2`), repair prompt mentions specific bar/issue, repaired clean take wins with `usage.critic_repaired is True`, `usage.critic_clamped == 0`.
3. `test_critic_clamps_remaining_violations_after_repair`: if repaired take still has an out-of-range or clashing pitch, deterministic clamp fixes it (`usage.critic_repaired is True`, `usage.critic_clamped > 0`, output notes valid).
4. `test_shared_single_repair_budget_skips_second_llm_call_after_json_repair`: 1st call returns broken JSON, 2nd call returns valid JSON with an out-of-range/out-of-key note — assert `len(calls) == 2` (no 3rd LLM call), `usage.critic_repaired is False`, `usage.critic_clamped > 0`, and final notes are clamped.
5. `test_critic_repair_fails_open_when_worse_or_unparseable`: if musical repair returns malformed JSON or a lower-scoring take, keep original take and apply deterministic clamp instead of raising `GenerationParseError`.
6. `test_extend_track_clamps_only_bars_5_to_8_preserving_bars_1_to_4`: bars `1..4` with an intentionally out-of-range/out-of-key note remain verbatim while bars `5..8` get repaired/clamped.
7. `test_implied_chord_inference_conditions_prompts_when_chords_blank`: `generate_track` (with `existing_tracks`), `refine_track` (with `other_tracks`, ignoring `target_track`), and `extend_track` (with `other_tracks` empty, inferring from `target_track`) inject `"Inferred "` chord chart into the user prompt when `settings.chords == []`.

In `backend/tests/test_api.py`:
- Verify `/api/tracks/generate` and `/api/tracks/refine` propagate `critic_repaired` and `critic_clamped` from `llm_usage` into the response `usage` payload.

- [ ] **Step 2: Run tests to verify they fail**

Run: `uv run --directory backend pytest tests/test_openrouter.py tests/test_api.py -v`
Expected: FAIL (`AssertionError` / missing fields / no repair triggered).

- [ ] **Step 3: Implement integration across `schemas.py`, `genres.py`, `prompts.py`, `openrouter.py`, and `main.py`**

- `schemas.py`: add `critic_repaired: bool = False` and `critic_clamped: int = 0` to `UsageStats`.
- `genres.py`: add `inferred: bool = False` to `format_chord_chart_for_prompt`.
- `prompts.py`: pass `effective_chords: list[str] | None = None` and `chords_inferred: bool = False` in `build_generate_user_prompt`, `build_refine_user_prompt`, and `build_extend_user_prompt` (falling back to `settings.chords` when `effective_chords is None`).
- `openrouter.py`:
  - Update `_merge_usage` to OR `critic_repaired` and sum `critic_clamped`.
  - Resolve `effective_chords` and `chords_inferred` before building prompts (`settings.chords` if non-empty, else `infer_chords_from_tracks`).
  - Extract a shared helper for critic evaluation + optional single-budget repair + best-score selection + safety clamp (failing open to the valid original take if musical repair fails to parse), parameterized by `check_bar_range` (`(1, loop_bars)` for generate/refine, `(5, 8)` for extend).
  - Resolve `role = jev_role or infer_role_from_instrument(instrument)` on generate, and `infer_role_from_instrument(instrument)` on refine/extend.
- `main.py`: include `critic_repaired=llm_usage.critic_repaired` and `critic_clamped=llm_usage.critic_clamped` in the combined `UsageStats` for `generate_track` and `refine_track`.

- [ ] **Step 4: Run full project check suite**

Run: `uv run scripts/check.py` (from repo root)
Expected: Exit code `0` (`ruff format --check`, `ruff check`, `pyright`, `pytest` ≥80% coverage, frontend `test`, `typecheck`, `lint`, `build` all pass).

- [ ] **Step 5: Commit**

```bash
git add backend/src/bar1_backend/schemas.py backend/src/bar1_backend/genres.py backend/src/bar1_backend/prompts.py backend/src/bar1_backend/openrouter.py backend/src/bar1_backend/main.py backend/tests/test_openrouter.py backend/tests/test_api.py
git commit -m "feat: wire music critic, implied chords, and safety clamp into generation pipeline"
```
