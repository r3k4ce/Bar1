# Phase 5: Constrained Blueprint Composition & Arrangement-Aware Critic Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade Bar1's backend composition pipeline with an Arrangement Map, programmable symbolic compilers, a motif-first melody blueprint compiler, numeric genre profiles, an upgraded clash/motif critic, smarter MIDI reference key detection & retrieval, and an offline 13-genre eval harness.

**Architecture:** All changes are pure-Python backend modules under `backend/src/bar1_backend/` plus a standalone CLI evaluator in `scripts/eval_composition.py`. Existing tracks are analyzed once per request into an `ArrangementContext` that guides prompts, symbolic/melody compilers, and inter-track clash checks. LLMs are steered toward expressive blueprints (`symbolic` with custom rhythm grids, `melody_blueprint` with relative scale/chord motifs) while raw `"bars"` remains a first-class fallback (and `extend_track` remains raw-`"bars"`-only).

**Tech Stack:** Python 3.12, FastAPI, Pydantic v2, `pychord`, `mido`, `httpx`, `uv`, `pytest` (with branch coverage >= 80%), `ruff`, `pyright`.

**Spec:** `docs/superpowers/specs/2026-12-06-phase5-blueprint-composition-design.md`

## Global Constraints

- **Drums are explicitly out of scope:** Do not modify drum patterns, drum engine, or drum companion APIs.
- **100% API & frontend backward compatibility:** Existing request/response schemas and frontend types must continue working without frontend changes; any new `UsageStats` field must be optional with a default.
- **Zero new third-party dependencies:** Use only Python stdlib and existing dependencies in `backend/pyproject.toml`.
- **Code quality gates:** Must pass `uv run ruff format --check .`, `uv run ruff check .` (line-length 100), `uv run pyright` (`typeCheckingMode = "standard"`), `uv run pytest` (branch coverage `>= 80%`), and `uv run scripts/check.py`.
- **Parse-only half-bar chords on suggestions/inference:** `suggest_chord_progression` and `infer_chords_from_tracks` keep emitting 1 chord per bar.
- **Zero-penalty genre-profile soft advisories:** `genre_profile` soft advisories in `critique_track` deduct `0.0` from `CriticReport.score`; `score_genre_fit` influences Best-of-N inside `score_melodic_craft`.
- **`extend_track` remains raw-`"bars"`-only** (gains Arrangement Map, deduplicated references, upgraded critic, and Best-of-3 melodies).

## Review Focus

1. **Malformed half-bar chord strings** (e.g., `" | G7"`, `"Cm9 | "`, `"C | F | G"`): `parse_bar_chords` must normalize cleanly to valid `(start_beat, end_beat, symbol)` segments without crashing or returning empty beats (pinned in Task 1).
2. **Narrow-range instrument in a crowded arrangement** (e.g., `pad_2_warm` `C3-C5` overlapping chords in `C3-E4`): `analyze_arrangement` and `clamp_track_violations` must never emit notes outside `instrument.octave_range` or loop infinitely (pinned in Tasks 2 & 4).
3. **DAW-exported `.mid` with default/missing `C` key signature whose notes are in `F# minor`, plus multi-track `.mid` files**: `references.py` must infer `F#` minor from pitch-class duration profiles and select one primary pitched track instead of merging all tracks into mud (pinned in Task 7).
4. **Invalid `melody_blueprint` paired with valid `bars`, or invalid motif reference / shift inside `melody_blueprint`**: `openrouter.py` must gracefully fall back to `bars` when present, or raise `GenerationParseError` to trigger 1-shot repair when absent (pinned in Tasks 6 & 7).
5. **Intentional creative overrides** (prompt asking for `"octave synth lead"` / `"harmonized dual-voice melody"` or `"sparse ambient lead in deep house"`): `lead_polyphony` must allow harmonized leads when explicitly prompted, and `genre_profile` soft advisories must not deduct from `CriticReport.score` (pinned in Task 4).

---

## File Map

- Create: `backend/src/bar1_backend/arrangement.py` — `TrackOccupancy`, `ArrangementContext`, `analyze_arrangement`, `format_arrangement_for_prompt`
- Create: `backend/src/bar1_backend/melody_compiler.py` — `MelodyBlueprint`, `parse_melody_blueprint`, `compile_melody_blueprint`
- Create: `scripts/eval_composition.py` — offline 13-genre deterministic & optional `--live` OpenRouter evaluation CLI
- Create: `backend/tests/test_arrangement.py`, `backend/tests/test_melody_compiler.py`
- Modify: `backend/src/bar1_backend/theory.py` — half-bar `"|"` chord segment parsing (`parse_bar_chords`)
- Modify: `backend/src/bar1_backend/genres.py` — `GenreMetricsProfile`, `get_genre_metrics_profile`, `"|"` support in `describe_chord_tones`
- Modify: `backend/src/bar1_backend/genre_blueprints.py` — per-`(genre_id, role)` numeric `metrics` profiles across all 13 genres
- Modify: `backend/src/bar1_backend/critic.py` — half-bar harmony lookup, `inter_track_clash`, `register_crowding`, `lead_polyphony`, `score_genre_fit`, zero-penalty `genre_profile` soft advisories, upgraded `score_melodic_craft`, register-aware clamping
- Modify: `backend/src/bar1_backend/symbolic.py` — half-bar `"|"` support, programmable `bar_patterns` / `strum_roll` / `arp_steps`, `anticipate_next`, `ArrangementContext` register bias
- Modify: `backend/src/bar1_backend/references.py` — single primary-track selection, Krumhansl-Schmuckler + bass-weighted key/mode inference, prompt/density-aware multi-clip retrieval
- Modify: `backend/src/bar1_backend/prompts.py` — Arrangement Map injection, `few_shot_c_bars` deduplication, programmable `symbolic` + `melody_blueprint` hints
- Modify: `backend/src/bar1_backend/schemas.py` — optional `blueprint_mode` on `UsageStats`
- Modify: `backend/src/bar1_backend/openrouter.py` — `melody_blueprint` parsing/fallback, `ArrangementContext` wiring, default `melody_best_of_n = 3`
- Modify: `backend/src/bar1_backend/main.py` — pass `ArrangementContext` to `compose_symbolic_track`, pass `prompt` & `jev_density_label` into reference retrieval
- Modify: `backend/tests/test_theory.py`, `backend/tests/test_genres_and_groove.py`, `backend/tests/test_critic.py`, `backend/tests/test_symbolic.py`, `backend/tests/test_references.py`, `backend/tests/test_openrouter.py`, `backend/tests/test_api.py`

---

### Task 1: Half-Bar Chord Split Parsing (`theory.py` & `genres.py`)

**Files:**
- Modify: `backend/src/bar1_backend/theory.py`
- Modify: `backend/src/bar1_backend/genres.py`
- Test: `backend/tests/test_theory.py`, `backend/tests/test_genres_and_groove.py`

**Interfaces:**
- Consumes: `chord_pitch_classes(symbol: str)` in `theory.py`
- Produces:
  - `BarChordSegment(start_beat: float, end_beat: float, symbol: str)` frozen dataclass in `theory.py`
  - `parse_bar_chords(bar_symbol: str) -> list[BarChordSegment]` in `theory.py`
  - `chord_for_beat_in_bar(bar_symbol: str, beat_in_bar: float) -> str` in `theory.py`
  - Updated `describe_chord_tones(chords: list[str], bars: int = 8) -> list[str]` in `genres.py` handling `"|"` splits

- [ ] **Step 1: Write failing tests in `backend/tests/test_theory.py` and `backend/tests/test_genres_and_groove.py`**

```python
# In backend/tests/test_theory.py
def test_parse_bar_chords_single_and_split():
    single = parse_bar_chords("Cm9")
    assert single == [BarChordSegment(0.0, 4.0, "Cm9")]

    split = parse_bar_chords("Dm7 | G7")
    assert split == [
        BarChordSegment(0.0, 2.0, "Dm7"),
        BarChordSegment(2.0, 4.0, "G7"),
    ]
    assert chord_for_beat_in_bar("Dm7 | G7", 0.0) == "Dm7"
    assert chord_for_beat_in_bar("Dm7 | G7", 1.75) == "Dm7"
    assert chord_for_beat_in_bar("Dm7 | G7", 2.0) == "G7"
    assert chord_for_beat_in_bar("Dm7 | G7", 3.5) == "G7"


def test_parse_bar_chords_handles_malformed_pipes():
    assert parse_bar_chords(" | G7") == [BarChordSegment(0.0, 4.0, "G7")]
    assert parse_bar_chords("Cm9 | ") == [BarChordSegment(0.0, 4.0, "Cm9")]
    assert parse_bar_chords("C | F | G") == [
        BarChordSegment(0.0, 2.0, "C"),
        BarChordSegment(2.0, 4.0, "F"),
    ]
    assert parse_bar_chords("   ") == []
```

```python
# In backend/tests/test_genres_and_groove.py
def test_describe_chord_tones_supports_half_bar_splits():
    tones = describe_chord_tones(["Dm7 | G7", "Cmaj7"], bars=4)
    assert "Dm7" in tones[0] and "G7" in tones[0] and "|" in tones[0]
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `uv run pytest tests/test_theory.py::test_parse_bar_chords_single_and_split tests/test_theory.py::test_parse_bar_chords_handles_malformed_pipes tests/test_genres_and_groove.py::test_describe_chord_tones_supports_half_bar_splits -v` (cwd: `backend`)  
Expected: FAIL (`ImportError` / assertion error).

- [ ] **Step 3: Implement `BarChordSegment`, `parse_bar_chords`, `chord_for_beat_in_bar` in `theory.py` and `"|"` support in `describe_chord_tones` in `genres.py`**

Split `bar_symbol` on `"|"`, strip non-empty tokens, take at most the first 2 tokens: 0 tokens → `[]`, 1 token → `[BarChordSegment(0.0, 4.0, tok)]`, 2 tokens → `[BarChordSegment(0.0, 2.0, tok0), BarChordSegment(2.0, 4.0, tok1)]`. `chord_for_beat_in_bar` returns the segment symbol covering `beat_in_bar % 4.0` (or `""` if empty). In `genres.py`, update `describe_chord_tones` so `"|"`-split bars format both chords' tones joined by `" | "`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `uv run pytest tests/test_theory.py tests/test_genres_and_groove.py -v` (cwd: `backend`)  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/bar1_backend/theory.py backend/src/bar1_backend/genres.py backend/tests/test_theory.py backend/tests/test_genres_and_groove.py
git commit -m "feat(theory): support half-bar pipe chord splits"
```

---

### Task 2: Arrangement Context (`arrangement.py`)

**Files:**
- Create: `backend/src/bar1_backend/arrangement.py`
- Create: `backend/tests/test_arrangement.py`

**Interfaces:**
- Consumes: `LoopSettings`, `TrackData`, `NoteEvent` (`schemas.py`); `InstrumentSpec`, `MusicalRole`, `INSTRUMENTS_BY_ID` (`catalog.py`); `GenrePack` (`genres.py`); `parse_octave_range`, `midi_to_pitch`, `tile_notes_to_bars` (`theory.py`).
- Produces:
  - `TrackOccupancy(name: str, instrument_id: str, is_bass: bool, min_midi: int, max_midi: int, median_midi: float, notes_per_bar: float, active_quarter_slots: tuple[float, ...])`
  - `ArrangementContext(loop_bars: int, track_occupancies: tuple[TrackOccupancy, ...], occupied_non_bass_range: tuple[int, int] | None, open_pockets: tuple[float, ...], target_low_midi: int, target_high_midi: int, bar_active_pcs: dict[int, frozenset[int]])`
  - `analyze_arrangement(existing_tracks: list[TrackData], settings: LoopSettings, instrument: InstrumentSpec | None, genre: GenrePack | None, role: MusicalRole | None, loop_bars: int | None = None) -> ArrangementContext`
  - `format_arrangement_for_prompt(ctx: ArrangementContext, instrument: InstrumentSpec | None, role: MusicalRole | None) -> str`

- [ ] **Step 1: Write failing tests in `backend/tests/test_arrangement.py`**

Test cases to assert:
1. `test_analyze_arrangement_shifts_melody_above_occupied_chords`: Existing piano chords occupy `C3-E4` (`48..64`); target `melody` on `acoustic_grand_piano` (`C2-C6`) gets `target_low_midi >= 65` and `target_high_midi <= 84`, and `occupied_non_bass_range == (48, 64)`.
2. `test_analyze_arrangement_identifies_open_rhythmic_pockets`: Existing chords hit only on beats `0.0` and `2.0`; `ctx.open_pockets` includes off-beat/empty windows (e.g., `1.0`, `3.0`).
3. `test_analyze_arrangement_narrow_instrument_stays_within_octave_range`: Existing chords occupy `C3-E4` (`48..64`); target `pad` on `pad_2_warm` (`C3-C5`, `48..72`) stays strictly inside `48 <= target_low_midi < target_high_midi <= 72` with at least 12 semitones of span (Review Focus #2).
4. `test_format_arrangement_for_prompt_empty_vs_populated`: Empty `existing_tracks` returns `""`; populated tracks render a concise summary naming each track's pitch range, open rhythmic pockets, and the recommended target register band.

- [ ] **Step 2: Run tests to verify they fail**

Run: `uv run pytest tests/test_arrangement.py -v` (cwd: `backend`)  
Expected: FAIL (`ModuleNotFoundError: No module named 'bar1_backend.arrangement'`).

- [ ] **Step 3: Implement `backend/src/bar1_backend/arrangement.py`**

Compute tiled notes across `loop_bars` for non-muted `existing_tracks` (ignore muted tracks if any, or include all non-empty if all muted). Build `TrackOccupancy` per track, aggregate non-bass `[occ_low, occ_high]` and 16th/8th beat density to find `open_pockets` (quarter/eighth beats with lowest hit count across bars). For target register: parse `genre.role_recipes[role].register_hint` when present, intersect with `instrument.octave_range` (fallback to full instrument range if disjoint or `instrument is None`). If non-bass tracks overlap >60% of the candidate window and the instrument has room above (preferred for `melody`/`counter_melody`/`arp`) or below (preferred for `chords`/`pad`), shift the window into the clearest unoccupied band of width `>= min(12, span)` clamped strictly to `[inst_low, inst_high]`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `uv run pytest tests/test_arrangement.py -v` (cwd: `backend`)  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/bar1_backend/arrangement.py backend/tests/test_arrangement.py
git commit -m "feat(arrangement): add arrangement occupancy and register-lane analyzer"
```

---

### Task 3: Numeric Genre Profiles (`genre_blueprints.py` & `genres.py`)

**Files:**
- Modify: `backend/src/bar1_backend/genres.py`
- Modify: `backend/src/bar1_backend/genre_blueprints.py`
- Test: `backend/tests/test_genres_and_groove.py`

**Interfaces:**
- Consumes: `GENRES`, `GENRES_BY_ID`, `GenrePack` (`genres.py`); `GENRE_BLUEPRINTS` (`genre_blueprints.py`); `STARTER_SPECS` (`reference_starters.py`).
- Produces:
  - `GenreMetricsProfile(notes_per_bar_range: tuple[float, float], syncopation_range: tuple[float, float], median_duration_range: tuple[float, float], register_band: str)` Pydantic `BaseModel` in `genres.py`
  - `GenrePack.metrics_profiles: dict[MusicalRole, GenreMetricsProfile]` field (default empty dict, populated from `GENRE_BLUEPRINTS` + role defaults)
  - `get_genre_metrics_profile(genre: GenrePack | None, role: MusicalRole | None) -> GenreMetricsProfile | None` in `genres.py`

- [ ] **Step 1: Write failing tests in `backend/tests/test_genres_and_groove.py`**

```python
def test_all_13_genres_have_valid_metrics_profiles_for_all_roles():
    for genre in GENRES:
        for role in MUSICAL_ROLES:
            profile = get_genre_metrics_profile(genre, role)
            assert profile is not None
            lo_n, hi_n = profile.notes_per_bar_range
            assert 0.5 <= lo_n < hi_n
            lo_s, hi_s = profile.syncopation_range
            assert 0.0 <= lo_s <= hi_s <= 1.0
            lo_d, hi_d = profile.median_duration_range
            assert 0.1 <= lo_d <= hi_d <= 4.0
            low_m, high_m = parse_octave_range(profile.register_band)
            assert low_m < high_m
```

- [ ] **Step 2: Run test to verify it fails**

Run: `uv run pytest tests/test_genres_and_groove.py::test_all_13_genres_have_valid_metrics_profiles_for_all_roles -v` (cwd: `backend`)  
Expected: FAIL (`ImportError` for `get_genre_metrics_profile`).

- [ ] **Step 3: Implement `GenreMetricsProfile`, per-genre overrides in `genre_blueprints.py`, and `get_genre_metrics_profile` in `genres.py`**

Define sensible role defaults + genre-specific overrides (e.g., `reggae_dub` chords high syncopation `0.75..1.0` & short duration `0.15..0.5`; `cinematic_ambient` low density `1.0..6.0` & long duration `1.5..4.0`; `deep_house` bass high syncopation `0.50..1.0`; `synthwave` bass high density `6.0..16.0` & straight rhythm; `jazz_swing` / `lofi_neosoul` moderate-to-high syncopation; `classic_trance` / `techno_acid` dense 16th arps/bass). Derive `register_band` automatically from `genre.role_recipes[role].register_hint` when present.

- [ ] **Step 4: Run tests to verify they pass**

Run: `uv run pytest tests/test_genres_and_groove.py -v` (cwd: `backend`)  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/bar1_backend/genres.py backend/src/bar1_backend/genre_blueprints.py backend/tests/test_genres_and_groove.py
git commit -m "feat(genres): add numeric genre metrics profiles for all 13 genres"
```

---

### Task 4: Upgraded Critic — Inter-Track Clashes, Register Crowding, Lead Monophony, Genre Fit & Motif Craft (`critic.py`)

**Files:**
- Modify: `backend/src/bar1_backend/critic.py`
- Test: `backend/tests/test_critic.py`

**Interfaces:**
- Consumes: `parse_bar_chords`, `chord_for_beat_in_bar` (`theory.py`); `get_genre_metrics_profile` (`genres.py`); `ArrangementContext`, `analyze_arrangement` (`arrangement.py`).
- Produces:
  - Updated `CLAMPABLE_CATEGORIES`: `frozenset({"octave_range", "bass_polyphony", "lead_polyphony", "scale_clash", "chord_clash", "inter_track_clash", "register_crowding"})`
  - `score_genre_fit(track: TrackData, genre: GenrePack | None, role: MusicalRole | None, check_bar_range: tuple[int, int] | None = None) -> float`
  - Updated `critique_track(..., prompt: str = "") -> CriticReport` (backward-compatible optional `prompt` param for detecting explicit harmonized/octave lead requests; `genre_profile` soft advisories carry `0.0` weight in `_SOFT_CATEGORY_WEIGHTS`)
  - Updated `clamp_track_violations(..., existing_tracks: list[TrackData] | None = None, prompt: str = "") -> tuple[TrackData, int]`
  - Upgraded `score_melodic_craft(..., genre: GenrePack | None = None, role: MusicalRole | None = None) -> float` incorporating motivic self-similarity + variation (`0.24`), contour & leap recovery (`0.20`), harmonic phrasing (`0.20`), phrase breathing & rhythmic variety (`0.16`), and velocity expression + `score_genre_fit` (`0.20`).

- [ ] **Step 1: Write failing tests in `backend/tests/test_critic.py`**

Add focused unit tests covering:
1. `test_critic_flags_and_clamps_inter_track_minor2nd_clash`: Existing chords hold `Eb4` (`63`) and `G4` (`67`) in bar 1 (`Cm7`); candidate melody holds `E4` (`64`, major-vs-minor 3rd rub) for `1.0` beat → `inter_track_clash` hard issue raised; `clamp_track_violations(..., existing_tracks=...)` snaps `E4` to a non-clashing chord tone and clears the hard issue.
2. `test_critic_promotes_severe_register_crowding_and_clamps_by_octave`: Existing chords occupy `C4-G4` (`60..67`); candidate melody on `acoustic_grand_piano` (`C2-C6`) overlaps >70% within `±3` semitones → `register_crowding` hard issue raised; clamping shifts melody by `±12` into open space while staying inside `C2-C6`.
3. `test_critic_narrow_instrument_register_clamp_stays_in_range`: Same overlap test on `pad_2_warm` (`C3-C5`) — never raises or leaves `C3-C5` (Review Focus #2).
4. `test_critic_flags_lead_polyphony_unless_prompt_asks_for_harmonized`: Simultaneous notes in a `melody` track raise `lead_polyphony` hard issue and clamp to top voice; when `prompt="harmonized octave synth lead"`, `lead_polyphony` is NOT raised (Review Focus #5).
5. `test_genre_profile_soft_advisory_has_zero_score_penalty`: A sparse ambient lead in `deep_house` emits a `genre_profile` soft advisory, yet `report.score == 1.0` when there are no other issues (Review Focus #5).
6. `test_score_melodic_craft_rewards_motivic_recurrence_over_wandering_and_verbatim_copy`: Three clean 4-bar melodies in `Am`: (a) bar 1–2 motif echoed with variation in bars 3–4, (b) random non-repeating scale notes, (c) bar 1 copied verbatim 4 times → assert `score(motivic) > score(random)` and `score(motivic) > score(verbatim)`.
7. `test_critic_respects_half_bar_chord_splits`: Bar 1 `"Dm7 | G7"` accepts `F4` on beat `0.0` (`Dm7`) and `B4` on beat `2.0` (`G7`) with zero clashes.
8. `test_bundled_starter_clips_score_well_on_genre_fit`: All 52 `STARTER_SPECS` clips achieve `score_genre_fit >= 0.55` against their own genre & role.

- [ ] **Step 2: Run new tests to verify they fail**

Run: `uv run pytest tests/test_critic.py -k "inter_track or register_crowding or lead_polyphony or genre_profile or motivic_recurrence or half_bar or starter_clips" -v` (cwd: `backend`)  
Expected: FAIL.

- [ ] **Step 3: Implement the critic & clamper upgrades in `backend/src/bar1_backend/critic.py`**

Key implementation details:
- Replace single-chord bar harmony lookup with half-bar-aware `_BarHarmony` (storing segments from `parse_bar_chords`) so `_harmony_at(bar_num, beat_in_bar)` resolves the active chord at any beat.
- Add `_SOFT_CATEGORY_WEIGHTS["genre_profile"] = 0.0` so genre-profile advisories never penalize `CriticReport.score`.
- For `inter_track_clash`: check overlaps `>= 0.25` beats where candidate note is on a strong beat or `duration >= 0.5`, and `abs(note.midi - other.midi) in (1, 13)` OR `(note.midi % 12)` and `(other.midi % 12)` are minor/major 3rd against the active chord root — skipping brief `< 0.5` beat stepwise-resolving passing tones and skipping tones explicitly belonging to the active bar chord.
- For `register_crowding`: when `ratio > 0.65` and `(max_midi - min_midi) >= 24`, emit hard `register_crowding`; clamp by evaluating shifts `(+12, -12)` (choosing whichever minimizes overlap while keeping 100% of notes inside `[min_midi, max_midi]`).
- For `lead_polyphony`: regex-check `prompt` for `\b(harmoniz\w*|octave|octaves|double[- ]?stop|chord|chords|dyad|thirds|sixths|unison)\b`; if absent, flag simultaneous onset clusters (`<= 0.05` beats) on `role in ("melody", "counter_melody")` and clamp keeping highest MIDI (tie-break highest velocity) + trim overlapping tails.
- For `score_melodic_craft`: add `_score_motif_coherence(ordered, start_bar, end_bar)` comparing per-bar onset-position & interval-sign fingerprints across bar pairs (bars 1↔3, 2↔4, 1↔5, 2↔6, etc.), peaking for `0.40..0.85` similarity and penalizing `< 0.15` (aimless) or `> 0.97` (verbatim copy); add phrase-breathing ratio (`15%..45%` rest beats) and leap-recovery bonus (`delta >= 5` followed by opposite-direction `1..3` semitones).

- [ ] **Step 4: Run full critic test suite to verify all existing & new tests pass**

Run: `uv run pytest tests/test_critic.py -v` (cwd: `backend`)  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/bar1_backend/critic.py backend/tests/test_critic.py
git commit -m "feat(critic): add inter-track clash, register crowding, monophony, genre fit, and motif craft"
```

---

### Task 5: Programmable Symbolic Compilers (`symbolic.py`)

**Files:**
- Modify: `backend/src/bar1_backend/symbolic.py`
- Test: `backend/tests/test_symbolic.py`

**Interfaces:**
- Consumes: `parse_bar_chords`, `chord_for_beat_in_bar` (`theory.py`); `ArrangementContext` (`arrangement.py`).
- Produces:
  - Extended `SymbolicDirective`: adds optional `bar_patterns: dict[str, list[list[Any]]] | None = None`, `strum_roll: float | None = Field(default=None, ge=0.0, le=0.08)`, `arp_steps: list[int | str] | None = None`
  - Updated `compile_symbolic_directive(..., arrangement: ArrangementContext | None = None) -> list[NoteEvent]`
  - Updated `compose_symbolic_track(..., arrangement: ArrangementContext | None = None) -> TrackData`
  - Half-bar `"|"` chord split support in `compose_chords`, `compose_bass`, `compose_arp`

- [ ] **Step 1: Write failing tests in `backend/tests/test_symbolic.py`**

Add tests covering:
1. `test_symbolic_chords_custom_bar_patterns_with_anticipation_and_roll`: `SymbolicDirective(engine="chords", voicing="rootless", strum_roll=0.03, bar_patterns={"1": [[0.0, 2.0, "normal"], [3.5, 0.5, "accent", True]], "2": [[1.5, 1.5, "soft"]]})` compiles staggered roll onsets (`+0.03` per voice), voices the beat-`3.5` anticipation slot using **bar 2's chord**, and tiles 2-bar `bar_patterns` across a 4-bar loop cleanly.
2. `test_symbolic_bass_custom_bar_patterns_with_tone_tokens`: `SymbolicDirective(engine="bass", bar_patterns={"1": [[0.75, 0.5, "root", "accent"], [2.5, 0.5, "fifth", "normal"], [3.5, 0.5, "approach", "soft"]]})` compiles strictly monophonic bass notes dodging beat `0.0` with exact chord tones and approach into bar 2.
3. `test_symbolic_arp_custom_steps_with_rests`: `SymbolicDirective(engine="arp", arp_rate="16th", arp_steps=[0, ".", 2, 1, ".", 3])` emits chord-tone plucks skipping `"."` rest positions.
4. `test_symbolic_half_bar_chord_split_changes_voicing_at_beat_2`: `chords=["Dm7 | G7", "Cmaj7", "Am7", "Fmaj7"]` produces `Dm7` tones on beat `0.0` and `G7` tones on beat `2.0` in bar 1.
5. `test_symbolic_chords_respect_arrangement_register_window`: When `ArrangementContext` specifies `target_low_midi=64, target_high_midi=81`, `compile_symbolic_directive` places chord voicings inside that band instead of colliding with `C3-E4`.

- [ ] **Step 2: Run new tests to verify they fail**

Run: `uv run pytest tests/test_symbolic.py -k "custom_bar_patterns or custom_steps or half_bar or arrangement_register" -v` (cwd: `backend`)  
Expected: FAIL.

- [ ] **Step 3: Implement programmable symbolic extensions in `backend/src/bar1_backend/symbolic.py`**

- Update `parse_symbolic_directive` to resiliently parse optional `bar_patterns`, `strum_roll`, and `arp_steps` (invalid entries ignored cleanly rather than crashing).
- Update `compose_chords`: support half-bar `"|"` segments (solving smooth voice-leading across all chord segments in order), custom `bar_patterns` (cycling 1- or 2-bar patterns across `loop_bars`), `anticipate_next` (voicing the next bar's first chord segment), `strum_roll` (staggering voice `v_idx` by `v_idx * strum_roll`, clamped inside loop bounds; also default subtle `0.02` roll for `lofi_neosoul`/`bossa_nova` when `strum_roll` is unset and `role == "chords"`), and `arrangement` register targeting (`target_low_midi..target_high_midi`).
- Update `compose_bass`: support half-bar `"|"` chord segments and custom `bar_patterns` with tone tokens (`"root"`, `"fifth"`, `"third"`, `"seventh"`, `"octave"`, `"approach"`, `"passing"`), still respecting `genre.bass_avoid_downbeat` and `_enforce_strict_monophony`.
- Update `compose_arp`: support half-bar `"|"` chord segments, custom `arp_steps` (`int` indices into pool + `"."` rests), and `arrangement` register targeting.

- [ ] **Step 4: Run full symbolic test suite to verify all existing & new tests pass**

Run: `uv run pytest tests/test_symbolic.py -v` (cwd: `backend`)  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/bar1_backend/symbolic.py backend/tests/test_symbolic.py
git commit -m "feat(symbolic): add programmable rhythm grids, half-bar chords, rolls, and arrangement targeting"
```

---

### Task 6: Motif-First Melody Blueprint Compiler (`melody_compiler.py`)

**Files:**
- Create: `backend/src/bar1_backend/melody_compiler.py`
- Create: `backend/tests/test_melody_compiler.py`

**Interfaces:**
- Consumes: `LoopSettings`, `NoteEvent`, `TrackData` (`schemas.py`); `InstrumentSpec`, `LoopBars` (`catalog.py`); `GenrePack` (`genres.py`); `ArrangementContext` (`arrangement.py`); `parse_bar_chords`, `chord_for_beat_in_bar`, `chord_pitch_classes`, `scale_pitch_classes`, `midi_to_pitch`, `parse_octave_range`, `tile_notes_to_bars` (`theory.py`).
- Produces:
  - `MelodyBarPlan(bar: int, motif: str, op: Literal["state", "repeat", "sequence", "answer", "embellish", "turnaround", "rest"], shift: int = 0, resolve: str | None = None)`
  - `MelodyBlueprint(register: Literal["low", "mid", "high"] = "mid", motifs: dict[str, list[list[Any]]], bars: list[MelodyBarPlan], chords: list[str] | None = None, base_velocity: int = 84)`
  - `parse_melody_blueprint(raw: dict[str, Any]) -> MelodyBlueprint`
  - `compile_melody_blueprint(blueprint: MelodyBlueprint, settings: LoopSettings, instrument: InstrumentSpec, genre: GenrePack | None, effective_chords: list[str], loop_bars: LoopBars, existing_tracks: list[TrackData] | None = None, arrangement: ArrangementContext | None = None) -> list[NoteEvent]`

- [ ] **Step 1: Write failing tests in `backend/tests/test_melody_compiler.py`**

Test cases to assert:
1. `test_parse_and_compile_4bar_motif_blueprint`: Valid 2-motif (`A`, `B`) 4-bar blueprint (`state`, `answer`, `sequence` +1, `turnaround` resolve `"5"`) compiles to non-empty, strictly monophonic `NoteEvent`s inside `instrument.octave_range`, with zero hard issues from `critique_track` and `score_melodic_craft >= 0.70`.
2. `test_compile_melody_blueprint_avoids_existing_track_register_and_clashes`: Existing chords hold `Cm7` in `C3-E4` (`48..64`); `compile_melody_blueprint` places notes cleanly in the unoccupied `ArrangementContext` band and avoids minor-2nd/minor-9th clashes against `existing_tracks`, yielding `0` `inter_track_clash` and `0` `register_crowding` issues.
3. `test_compile_melody_blueprint_handles_half_bar_chords_and_approach_tones`: Bar 1 `"Dm7 | G7"` resolves `"3"` on beat `0.0` to `F` (`Dm7`) and `"3"` on beat `2.0` to `B` (`G7`); `"approach"` lands 1–2 semitones from the following note without violating strict chromatic tolerance.
4. `test_compile_melody_blueprint_rest_op_and_counter_melody`: `op="rest"` emits zero notes for that bar while other bars populate cleanly.
5. `test_parse_melody_blueprint_rejects_invalid_motif_reference`: Unknown motif name or empty motifs dict raises `ValueError` cleanly (Review Focus #4).

- [ ] **Step 2: Run tests to verify they fail**

Run: `uv run pytest tests/test_melody_compiler.py -v` (cwd: `backend`)  
Expected: FAIL (`ModuleNotFoundError`).

- [ ] **Step 3: Implement `backend/src/bar1_backend/melody_compiler.py`**

Key implementation details:
- Build ordered scale MIDI ladder inside `[target_low, target_high]` (derived from `ArrangementContext` + `blueprint.register` bias `"low"|"mid"|"high"`, strictly clamped to `instrument.octave_range`).
- Resolve each motif note `[beat_in_bar, duration, token, accent?]`:
  - Chord tokens (`"1"`, `"3"`, `"5"`, `"7"`, `"9"`, `"11"`, `"13"`): pick the chord's actual pitch class for that degree (falling back to nearest scale degree) closest to the previous pitch (or target register center on the first note).
  - Relative tokens (`"step+1"`, `"step-1"`, `"step+2"`, `"step-2"`, `"leap+3"`, `"leap-3"`, `"same"`): move by N steps along the active scale ladder from the previous realized note.
  - `"approach"`: defer until the next note is resolved, then place 1 semitone (for `chromatic` tolerance) or 1 scale step (for `strict`/`moderate`) below/above the next note.
- Apply bar `op`:
  - `"sequence"`: shift scale index by `shift` (`-3..+3`) and snap strong beats (`0.0, 2.0`) to nearest chord tone.
  - `"answer"`: bias final note downward toward `"1"`, `"3"`, or `"5"` and leave breathing space at bar end.
  - `"embellish"`: add a gentle 16th/8th passing pickup before the strongest mid-bar accent if gap permits.
  - `"turnaround"`: resolve the final note onto `resolve` (default `"5"` or `"1"` of bar 1's chord) to lead smoothly back to bar 1.
- Clash guard: before finalizing each note, check tiled `existing_tracks` overlapping notes; if a minor-2nd/minor-9th or wrong-3rd rub occurs, pick the nearest non-clashing chord/scale tone inside `[target_low, target_high]`.
- Finish with strict monophony trimming (minimum 0.01 beat gap between consecutive notes) and expressive velocity shaping (`"ghost"`: -18, `"soft"`: -10, `"normal"`: 0, `"accent"`: +12, plus phrase-arc contour).

- [ ] **Step 4: Run tests to verify they pass**

Run: `uv run pytest tests/test_melody_compiler.py -v` (cwd: `backend`)  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/bar1_backend/melody_compiler.py backend/tests/test_melody_compiler.py
git commit -m "feat(melody): add motif-first relative melody blueprint compiler"
```

---

### Task 7: Reference RAG Key Inference & Retrieval + Prompt/OpenRouter/Main Wiring

**Files:**
- Modify: `backend/src/bar1_backend/references.py`
- Modify: `backend/src/bar1_backend/prompts.py`
- Modify: `backend/src/bar1_backend/schemas.py`
- Modify: `backend/src/bar1_backend/openrouter.py`
- Modify: `backend/src/bar1_backend/main.py`
- Test: `backend/tests/test_references.py`, `backend/tests/test_openrouter.py`, `backend/tests/test_api.py`

**Interfaces:**
- Consumes: `ArrangementContext`, `analyze_arrangement`, `format_arrangement_for_prompt` (`arrangement.py`); `parse_melody_blueprint`, `compile_melody_blueprint` (`melody_compiler.py`); updated `critique_track`, `clamp_track_violations`, `score_melodic_craft` (`critic.py`); updated `compile_symbolic_directive`, `compose_symbolic_track` (`symbolic.py`).
- Produces:
  - `detect_midi_key_and_mode(events: list[tuple[float, int, float, int]], meta_root: str, has_key_sig: bool, meta_is_minor: bool) -> tuple[str, ModeFamily]` in `references.py`
  - Updated `ReferenceLibrary.retrieve_reference_context(..., prompt: str = "", density_label: str | None = None) -> tuple[str | None, str | None]`
  - Optional `UsageStats.blueprint_mode: Literal["symbolic", "melody_blueprint", "raw_bars"] | None = None` in `schemas.py`
  - Updated `OpenRouterConfig.melody_best_of_n: int = 3` default in `openrouter.py`

- [ ] **Step 1: Write failing tests in `backend/tests/test_references.py`, `backend/tests/test_openrouter.py`, and `backend/tests/test_api.py`**

Add tests covering:
1. `test_detect_midi_key_overrides_bogus_default_c_tag` (in `test_references.py`): A DAW-exported `.mid` in `F# minor` with a default `"C"` `key_signature` meta tag (or no tag at all) is inferred as `("F#", "minor")` (Review Focus #3).
2. `test_extract_midi_notes_selects_primary_pitched_track_on_multitrack_upload` (in `test_references.py`): Multi-track `.mid` with drums (ch 9), sparse metadata track, a 16-note chord track, and a 4-note tag track extracts only the primary pitched track instead of merging everything (Review Focus #3).
3. `test_retrieve_reference_context_diversifies_across_multiple_matching_clips` (in `test_references.py`): Two uploaded clips in the same `(genre, role)` with different densities/names are both selected across different density labels / prompts instead of always returning clip #1.
4. `test_prompts_deduplicate_few_shot_when_reference_present_and_include_arrangement_map` (in `test_openrouter.py`): `build_generate_user_prompt` includes the Arrangement Map block when `existing_tracks` is non-empty, omits the redundant `"2-bar idiom anchor"` when `reference_bars_json` is provided, and includes `"melody_blueprint"` guidance for melody roles.
5. `test_openrouter_compiles_melody_blueprint_and_falls_back_on_invalid_blueprint` (in `test_openrouter.py`):
   - Valid `melody_blueprint` response compiles to notes and sets `usage.blueprint_mode == "melody_blueprint"`.
   - Invalid `melody_blueprint` paired with valid `bars` falls back cleanly to `bars` and sets `usage.blueprint_mode == "raw_bars"` (Review Focus #4).
   - Default `OpenRouterConfig.from_env().melody_best_of_n == 3` when env var unset.
6. `test_compose_endpoint_passes_arrangement_context_to_avoid_existing_register` (in `test_api.py`): Calling `/api/tracks/compose` for `arp` or `chords` with an existing track occupying `C3-E4` returns a clean track with `0` `register_crowding` issues.

- [ ] **Step 2: Run new tests to verify they fail**

Run: `uv run pytest tests/test_references.py tests/test_openrouter.py tests/test_api.py -k "bogus_default_c or multitrack_upload or diversifies or deduplicate_few_shot or compiles_melody_blueprint or passes_arrangement_context" -v` (cwd: `backend`)  
Expected: FAIL.

- [ ] **Step 3: Implement the upgrades across `references.py`, `prompts.py`, `schemas.py`, `openrouter.py`, and `main.py`**

- **`references.py`**:
  - In `_extract_midi_notes`: group pitched notes per `midi_file.tracks` index (skipping channel 9); if >1 track has pitched notes, select the primary pitched track with the most notes within `max_bars` (tie-break: earliest first note).
  - Add `detect_midi_key_and_mode`: compute Krumhansl-Schmuckler major/minor correlation on duration-weighted pitch classes + `1.5x` weight on lowest/bass notes. If `has_key_sig` is False OR `(meta_root == "C" and not meta_is_minor)` and the top inferred key beats C-major correlation by `>= 0.20`, return the inferred `(root, mode_family)`.
  - In `retrieve_reference_context`: accept optional `prompt: str = ""` and `density_label: str | None = None`; score candidates by `(source == "upload", exact_role, mode_family_match, density_match)` and break ties across equally-scored clips via `hashlib.md5(f"{prompt}:{target_key_root}".encode())` so multiple clips in a genre/role are actually rotated.
- **`prompts.py`**:
  - Add `arrangement: ArrangementContext | None = None` to `build_generate_user_prompt`, `build_refine_user_prompt`, `build_extend_user_prompt` and inject `format_arrangement_for_prompt(...)`.
  - In `_genre_guidance_block(..., include_few_shot: bool = True)`: omit `few_shot_c_bars` when `reference_bars_json` is present.
  - Update `build_symbolic_plan_hint` to document custom `bar_patterns`, `strum_roll`, `arp_steps`, and `"|"` half-bar chord splits; add `build_melody_blueprint_hint(role, mode)` for `melody`/`counter_melody` (generate & refine only, NOT extend).
- **`schemas.py`**: Add `blueprint_mode: Literal["symbolic", "melody_blueprint", "raw_bars"] | None = None` to `UsageStats`.
- **`openrouter.py`**:
  - Add `melody_blueprint: dict[str, Any] | None = None` to `_RawGeneratedTrack`.
  - Update `_parse_track_response_with_chords` to compile `melody_blueprint` (with fallback to `bars`, setting `blueprint_mode`), pass `ArrangementContext` to both `compile_symbolic_directive` and `compile_melody_blueprint`, pass `prompt` and `existing_tracks` to `critique_track` / `clamp_track_violations`, and pass `genre` & `role` to `score_melodic_craft`.
  - Update default `OpenRouterConfig.melody_best_of_n` from `2` to `3` (and env default `"3"`).
- **`main.py`**:
  - Pass `prompt=request.prompt` and `density_label=jev_plan.density_label` into `_resolve_genre_and_reference`.
  - In `compose_track`: compute `ArrangementContext` from `request.existing_tracks` and pass it into `compose_symbolic_track` and `clamp_track_violations`.

- [ ] **Step 4: Run backend test suite & static checks**

Run: `uv run pytest && uv run ruff check . && uv run pyright` (cwd: `backend`)  
Expected: All tests PASS (update any existing test that specifically asserted `melody_best_of_n == 2` default to expect `3`), `ruff` and `pyright` exit 0.

- [ ] **Step 5: Commit**

```bash
git add backend/src/bar1_backend/references.py backend/src/bar1_backend/prompts.py backend/src/bar1_backend/schemas.py backend/src/bar1_backend/openrouter.py backend/src/bar1_backend/main.py backend/tests/test_references.py backend/tests/test_openrouter.py backend/tests/test_api.py
git commit -m "feat(pipeline): wire melody blueprints, arrangement context, key inference, and Best-of-3"
```

---

### Task 8: Offline Composition Eval Harness & Full Project Verification

**Files:**
- Create: `scripts/eval_composition.py`
- Test: `backend/tests/test_eval_script.py` (lightweight smoke test importing/running offline eval)

**Interfaces:**
- Consumes: `GENRES` (`genres.py`), `compose_symbolic_track` (`symbolic.py`), `compile_melody_blueprint` (`melody_compiler.py`), `analyze_arrangement` (`arrangement.py`), `critique_track`, `score_melodic_craft`, `score_genre_fit` (`critic.py`), `OpenRouterClient` (`openrouter.py`, `--live` mode only).
- Produces: CLI `uv run --directory backend python ../scripts/eval_composition.py [--live] [--model MODEL] [--genres g1,g2]` returning exit code `0` when all offline genre stacks pass hard-issue checks.

- [ ] **Step 1: Write failing smoke test in `backend/tests/test_eval_script.py`**

```python
def test_eval_composition_offline_passes_all_13_genres():
    proc = subprocess.run(
        [sys.executable, str(ROOT / "scripts" / "eval_composition.py")],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert "13/13 genres passed" in proc.stdout
```

- [ ] **Step 2: Run test to verify it fails**

Run: `uv run pytest tests/test_eval_script.py -v` (cwd: `backend`)  
Expected: FAIL (`No such file or directory: scripts/eval_composition.py`).

- [ ] **Step 3: Implement `scripts/eval_composition.py`**

For each of the 13 genres in `GENRES`, build a 4-track layered stack in order (`chords` → `bass` → `melody` via representative `MelodyBlueprint` → `counter_melody` via sparse answering `MelodyBlueprint`), passing `existing_tracks` and `ArrangementContext` at each layer, and evaluate every track with `critique_track`, `score_melodic_craft`, and `score_genre_fit`. Print a clean table (genre, hard issues, inter-track clashes, avg motif craft, avg genre fit) and exit `0` iff all 13 genres have `0` hard issues. When `--live` is passed, run the same genre subset through `OpenRouterClient.generate_track` and report blueprint adoption, repair, clamp, clash, motif, and genre-fit rates.

- [ ] **Step 4: Run full project checks and eval script**

Run:
1. `uv run --directory backend python ../scripts/eval_composition.py` → Expected: `13/13 genres passed`, 0 hard issues, 0 inter-track clashes.
2. `uv run scripts/check.py` (cwd: repo root) → Expected: ruff format, ruff check, pyright, pytest (coverage >= 80%), frontend test/typecheck/lint/build all exit 0.

- [ ] **Step 5: Commit**

```bash
git add scripts/eval_composition.py backend/tests/test_eval_script.py docs/superpowers/specs/2026-12-06-phase5-blueprint-composition-design.md docs/superpowers/plans/2026-12-06-phase5-blueprint-composition.md
git commit -m "feat(eval): add 13-genre offline/live composition evaluator and Phase 5 docs"
```
