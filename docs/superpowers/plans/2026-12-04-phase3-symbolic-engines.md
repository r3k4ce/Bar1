# Phase 3 — Symbolic Composition Engines Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build pure-Python deterministic composition engines (`chords`, `pad`, `bass`, `arp`) in `symbolic.py`, wire them into single-pass hybrid LLM JSON directives on `/api/tracks/generate` & `/api/tracks/refine`, expose a zero-cost `POST /api/tracks/compose` endpoint, and add an `Instant ($0)` strip + usage telemetry to the studio UI.

**Architecture:** One shared symbolic compiler (`backend/src/bar1_backend/symbolic.py`) powers both (1) optional `"symbolic"` JSON directives emitted by LLMs in `openrouter.py` (with transparent fallback to raw `"bars"` for creative/local edits and melodies) and (2) instant `$0` studio clicks via `POST /api/tracks/compose` (no OpenRouter API key required). Every generated track emits clean straight-grid beats (letting `scheduler.ts` and `midi_compiler.py` apply swing/humanize downstream) and is validated through Phase 1's `critique_track` + clamp safety net.

**Tech Stack:** Python 3.12, FastAPI, Pydantic v2, `pychord`, pytest + ruff + pyright; React 19, TypeScript, Tailwind CSS v4, Lucide icons, Vitest + Testing Library (`uv run scripts/check.py`).

**Spec:** [2026-12-04-phase3-symbolic-engines-design.md](file:///home/adrian/Development/BarOne/docs/superpowers/specs/2026-12-04-phase3-symbolic-engines-design.md)

## Global Constraints

- Pure Python 3.12 backend + React 19 / TypeScript frontend using existing dependencies only (zero new Python or npm dependencies).
- `symbolic.py` MUST emit clean straight-grid beats (`0.0 <= start_beat < loop_bars * 4.0`, `duration_beats >= 0.0625`) and MUST NOT call `apply_groove` internally (avoids double-swing with `scheduler.ts` and `midi_compiler.py`).
- Every `(genre_id, role, bars, variation)` across all 13 genres × 4 symbolic roles (`chords`, `pad`, `bass`, `arp`) × (4, 8) bars × variations `0..2` MUST pass Phase 1 `critique_track` with **0 hard issues** (`octave_range`, `bass_polyphony`, `chord_clash`, `scale_clash`, `genre_rhythm`).
- `SYSTEM_PROMPT` and `EXTEND_SYSTEM_PROMPT` stay unchanged; the `"symbolic"` prompt hint is emitted ONLY for `chords`, `pad`, `bass`, and `arp` roles (0 extra tokens for `melody`, `counter_melody`, or `None`).
- `POST /api/tracks/compose` MUST NOT require `OPENROUTER_API_KEY`.
- Every task follows TDD (failing test first -> minimal implementation -> passing test) and verification before claiming completion; final branch state MUST pass `uv run scripts/check.py` (ruff format/check, pyright 0 errors, pytest >= 80% coverage, vitest >= 80% coverage thresholds, tsc, eslint, vite build) with exit code `0`.

## Review Focus

1. **4-to-8 bar chord chart mirroring:** An 8-bar loop where only bars `1..4` are filled in `settings.chords` and bars `5..8` are blank MUST mirror bars `1..4` into `5..8` in `resolve_effective_bars_chords` and `POST /api/tracks/compose` (Task 1 & Task 3).
2. **Narrow-range / non-standard explicit instrument clamping:** Passing a high narrow-range instrument to Instant Compose (e.g., `lead_2_sawtooth` `C4-C6` for bass, `pad_2_warm` `C3-C5` for 2-octave arp) MUST keep 100% of notes inside `instrument.octave_range` with 0 `octave_range` critic issues (Task 1).
3. **Malformed LLM `"symbolic"` directives:** Unknown/out-of-range sub-fields inside `"symbolic"` (e.g., `voicing: "lush_11th"`, `octave_shift: 5`) MUST coerce cleanly to genre defaults rather than failing the request, while an unknown/missing `symbolic.engine` MUST fall back to `"bars"` if valid (Task 1 & Task 2).
4. **Jev-assisted `UsageStats.symbolic_engine` propagation:** When `main.py` wraps LLM usage inside `routed_via="jev_assisted_llm"` on `/api/tracks/generate` and `/api/tracks/refine`, `UsageStats.symbolic_engine` MUST be preserved (Task 3).
5. **Failed Instant Compose state safety:** A failing `composeTrack` call MUST NOT increment per-role variation counters or mutate `settings.chords`; when `chords_auto_generated` is `true`, `App.tsx` MUST stop active chord preview before calling `store.setChords` (Task 4).

---

### Task 1: Shared Symbolic Schemas & Pure-Python Composition Engines

**Files:**
- Modify: `backend/src/bar1_backend/catalog.py:17-26`
- Modify: `backend/src/bar1_backend/schemas.py:16-20,128-148`
- Create: `backend/src/bar1_backend/symbolic.py`
- Test: `backend/tests/test_symbolic.py`

**Interfaces:**
- Consumes: `theory.py` (`BEATS_PER_BAR`, `MIN_DURATION_BEATS`, `chord_pitch_classes`, `loop_beats_for_bars`, `midi_to_pitch`, `parse_octave_range`, `root_semitone`, `scale_pitch_classes`), `genres.py` (`GENRES`, `GENRES_BY_ID`, `GenrePack`, `suggest_chord_progression`), `critic.py` (`critique_track`), `schemas.py` (`LoopSettings`, `NoteEvent`, `TrackData`, `TrackGenerationResponse`, `UsageStats`).
- Produces:
  - `catalog.py`: `SymbolicRole = Literal["chords", "pad", "bass", "arp"]`, `SYMBOLIC_ROLES: tuple[SymbolicRole, ...] = ("chords", "pad", "bass", "arp")`
  - `schemas.py`: `UsageStats` (`routed_via: Literal["llm", "jev_assisted_llm", "jev_deterministic", "symbolic_engine"] = "llm"`, `symbolic_engine: SymbolicRole | None = None`), `ComposeTrackRequest`, `ComposeTrackResponse(TrackGenerationResponse)`
  - `symbolic.py`: `SymbolicDirective`, `GenreSymbolicPreset`, `GENRE_SYMBOLIC_PRESETS`, `parse_symbolic_directive(raw: dict[str, Any]) -> SymbolicDirective`, `resolve_effective_bars_chords(chords: list[str], key_root: str, key_mode: KeyMode, loop_bars: LoopBars) -> list[str]`, `compose_chords(...) -> list[NoteEvent]`, `compose_bass(...) -> list[NoteEvent]`, `compose_arp(...) -> list[NoteEvent]`, `compile_symbolic_directive(directive: SymbolicDirective, settings: LoopSettings, instrument: InstrumentSpec, genre: GenrePack | None, effective_chords: list[str], loop_bars: LoopBars) -> list[NoteEvent]`, `compose_symbolic_track(settings: LoopSettings, role: SymbolicRole, instrument: InstrumentSpec, genre: GenrePack, effective_chords: list[str], variation: int = 0) -> TrackData`

- [ ] **Step 1: Write the failing unit and matrix tests in `backend/tests/test_symbolic.py`**

Create `backend/tests/test_symbolic.py` testing:
1. `test_voice_led_chords_minimize_semitone_jump_between_bars`: Verify progression `["Am7", "Dm7", "G7", "Cmaj7"]` (`loop_bars=4`, `electric_piano_1`) produces smaller bar-to-bar voice centroid/sum movement than naive root-position stacking, keeps voices sorted inside `C3-E5`, and has non-flat velocities (`len({n.velocity for n in notes}) > 1`).
2. `test_chord_resolution_handles_slash_bass_mirroring_and_invalid_symbol`:
   - `["C", "G/B", "", "???"]` at `loop_bars=8` mirrors bars `1..4` into `5..8`, places bass/lowest tone `B` pitch class (`11`) in bar 2 (`G/B`), and synthesizes a valid diatonic triad inside `scale_pitch_classes("C", "major")` for `""` and `"???"`.
3. `test_reggae_skank_and_bass_avoid_downbeat_comply_with_genre_rules`:
   - `reggae_dub` `chords` places all chord hits on `start_beat % 4.0` in `{0.5, 1.5, 2.5, 3.5}` (`offbeat_chords_only`).
   - `deep_house` and `classic_trance` `bass` NEVER place any note within `<= 0.05` of bar beat `0.0` (including when `compile_symbolic_directive` receives `rhythm="driving_8th"`, which coerces to a downbeat-dodging pattern).
4. `test_bass_is_strictly_monophonic_and_handles_approach_notes`:
   - Assert zero overlapping intervals (`prev.start_beat + prev.duration_beats <= curr.start_beat + 1e-6`) and zero simultaneous onsets across all bass patterns; turnaround beat `3.5` approach notes stay inside `scale_pitch_classes`.
5. `test_arp_respects_rate_octaves_gate_and_narrow_instrument_clamping`:
   - `16th` rate with `gate=0.5` emits `0.125`-beat notes on `0.25` steps; `pad_2_warm` (`C3-C5`) with `octaves=2` and `lead_2_sawtooth` (`C4-C6`) with `bass` stay 100% inside `parse_octave_range(inst.octave_range)` with 0 `octave_range` critic issues; straight-grid beats (`apply_groove` NOT applied — all notes land cleanly on quantized fractions, not random millisecond humanize offsets).
6. `test_symbolic_directive_coerces_unknown_subfields_and_rejects_bad_engine`:
   - `parse_symbolic_directive({"engine": "chords", "voicing": "lush_11th", "octave_shift": 9, "gate": 5.0})` succeeds with coerced defaults; `parse_symbolic_directive({"engine": "drums"})` raises `ValueError`.
7. `test_variation_cycling_produces_distinct_patterns`:
   - Variations `0`, `1`, `2` on `classic_trance` (`arp`, `bass`, `chords`, `pad`) produce distinct note sequences.
8. `test_all_13_genres_x_4_roles_x_bars_and_variations_pass_critic_with_zero_hard_issues`:
   - Iterate `for genre in GENRES`, `for role in SYMBOLIC_ROLES`, `for bars in (4, 8)`, `for variation in (0, 1, 2)` using `suggest_chord_progression(genre.id, "A", genre.recommended_modes[0], bars=bars)` and `get_instrument(genre.role_recipes[role].preferred_instruments[0])`, build track via `compose_symbolic_track`, run `critique_track(...)`, and assert `report.hard_issues == []`.

- [ ] **Step 2: Run the new test file to verify it fails**

Run: `uv run --directory backend pytest tests/test_symbolic.py -v`
Expected: FAIL with `ImportError` / `ModuleNotFoundError` for `SymbolicRole` / `bar1_backend.symbolic`.

- [ ] **Step 3: Add `SymbolicRole` to `catalog.py` and extend `schemas.py`**

In `backend/src/bar1_backend/catalog.py`:
- Add `SymbolicRole = Literal["chords", "pad", "bass", "arp"]` and `SYMBOLIC_ROLES: tuple[SymbolicRole, ...] = ("chords", "pad", "bass", "arp")`.

In `backend/src/bar1_backend/schemas.py`:
- Import `SymbolicRole` from `bar1_backend.catalog`.
- Update `UsageStats`:
  - `routed_via: Literal["llm", "jev_assisted_llm", "jev_deterministic", "symbolic_engine"] = "llm"`
  - `symbolic_engine: SymbolicRole | None = None`
- Add `ComposeTrackRequest(BaseModel)` (`settings: LoopSettings`, `role: SymbolicRole`, `instrument_id: str | None = None`, `existing_tracks: list[TrackData] = Field(default_factory=list)`, `variation: int = Field(default=0, ge=0)`) and `ComposeTrackResponse(TrackGenerationResponse)` (`chords_used: list[str]`, `chords_auto_generated: bool = False`).

- [ ] **Step 4: Implement `backend/src/bar1_backend/symbolic.py`**

Implement clean, modular pure-Python composition engines matching the spec:
- Supported vocabularies:
  - Voicings: `"close"`, `"spread"`, `"shell"`, `"rootless"`, `"stab"`, `"pad_swell"`, `"power_triad"`
  - Chord/Pad rhythms: `"sustained"`, `"half_bar_pulse"`, `"offbeat_stab"`, `"syncopated_comp"`, `"bossa_clave"`, `"reggae_skank"`, `"trance_gate"`, `"four_on_floor"`, `"pad_breathe"`
  - Bass patterns: `"rolling_16th"`, `"offbeat_pump"`, `"driving_8th"`, `"pocket_sync"`, `"walking_quarter"`, `"bossa_root_fifth"`, `"one_drop"`, `"sub_808"`, `"acid_16th"`
  - Arp patterns: `"up"`, `"down"`, `"up_down"`, `"down_up"`, `"trance_rolling"`, `"broken_chord"`, `"chord_pulse"`
- Shortest-path bar-to-bar voice leading minimizing `sum(abs(a - b))` + light range centering penalty; clamp all output notes strictly into `parse_octave_range(instrument.octave_range)`.
- Strict monophony trim pass on bass notes; `genre.bass_avoid_downbeat` coercion so beat `0.0` is never struck in `deep_house`/`classic_trance`; `reggae_skank` strictly on `[0.5, 1.5, 2.5, 3.5]` when `genre.offbeat_chords_only` is `True`.
- `GENRE_SYMBOLIC_PRESETS` defining default + 3 distinct variations per `(genre_id, role)` across all 13 genres (`"auto"` resolves to `"lofi_neosoul"`).
- `compose_symbolic_track(...)` returning a `TrackData` with clean straight-grid notes, descriptive `name` (e.g., `f"{genre.label} {role_label}"`), natural `prompt` (for seamless later `Refine`/`Extend`/`Regenerate`), and concise `musical_summary`.

- [ ] **Step 5: Run tests, lint, and typecheck to verify Task 1 passes**

Run: `uv run --directory backend pytest tests/test_symbolic.py -v && uv run --directory backend ruff check src/bar1_backend/catalog.py src/bar1_backend/schemas.py src/bar1_backend/symbolic.py tests/test_symbolic.py && uv run --directory backend pyright src/bar1_backend/catalog.py src/bar1_backend/schemas.py src/bar1_backend/symbolic.py`
Expected: ALL PASS, 0 pyright/ruff errors, 0 hard critic issues across all `13 × 4 × 2 × 3 = 312` genre/role/bar/variation combinations.

- [ ] **Step 6: Commit Task 1**

```bash
git add backend/src/bar1_backend/catalog.py backend/src/bar1_backend/schemas.py backend/src/bar1_backend/symbolic.py backend/tests/test_symbolic.py
git commit -m "feat: add pure-Python symbolic chords, bass, and arp engines"
```

---

### Task 2: Single-Pass Hybrid LLM Directive Integration

**Files:**
- Modify: `backend/src/bar1_backend/prompts.py:182-298`
- Modify: `backend/src/bar1_backend/openrouter.py:70-80,157-172,341-379,402-680`
- Test: `backend/tests/test_openrouter.py`

**Interfaces:**
- Consumes: Task 1's `SYMBOLIC_ROLES`, `SymbolicRole`, `SymbolicDirective`, `parse_symbolic_directive`, `compile_symbolic_directive`, `GENRES_BY_ID`, `suggest_chord_progression`, `chord_pitch_classes`.
- Produces:
  - `prompts.build_symbolic_plan_hint(role: MusicalRole | None, mode: Literal["generate", "refine"]) -> str`
  - `openrouter._merge_usage(base: UsageStats, extra: UsageStats) -> UsageStats` preserving `extra.symbolic_engine`
  - Updated `_RawGeneratedTrack` / `_parse_track_response` / `_run_completion_with_critic` compiling optional `"symbolic"` JSON directives, applying chord precedence (`settings.chords` > `existing_tracks` inference > `directive.chords` > `suggest_chord_progression`), falling back to `"bars"` when invalid/absent, and propagating `symbolic_engine` into `UsageStats`.

- [ ] **Step 1: Write failing tests in `backend/tests/test_openrouter.py`**

Add tests covering:
1. `test_build_generate_and_refine_prompts_include_symbolic_hint_only_for_symbolic_roles`:
   - `chords`, `pad`, `bass`, `arp` include `"symbolic"` option in both `build_generate_user_prompt` and `build_refine_user_prompt`; refine prompt warns to keep `"bars"` for targeted bar edits.
   - `melody`, `counter_melody`, and `None` omit the `"symbolic"` block completely (`'"symbolic"' not in user_prompt`).
2. `test_generate_track_compiles_valid_symbolic_directive_and_sets_usage`:
   - Mock OpenRouter returning `{"name": "Trance Roll", "instrument_id": "synth_bass_1", "musical_summary": "Rolling 16th bass", "symbolic": {"engine": "bass", "rhythm": "rolling_16th", "velocity": 92}}` for `classic_trance`; verify compiled notes avoid beat `0.0`, match range `C1-G3`, pass with `usage.symbolic_engine == "bass"`, `usage.critic_repaired is False`, and only 1 LLM call is made.
3. `test_symbolic_chord_precedence_prefers_explicit_then_inferred_then_directive`:
   - When `settings.chords` has `["Dm7", "Gm7", "C7", "Fmaj7"]` AND LLM returns `symbolic.chords=["Am", "F", "C", "G"]`, compiled notes use `Dm7..Fmaj7`.
   - When `settings.chords` is blank, `existing_tracks` has notes, AND LLM returns `symbolic.chords`, compiled notes use inferred track chords rather than `symbolic.chords`.
   - When both `settings.chords` and `existing_tracks` are empty AND LLM returns valid `symbolic.chords=["Em7", "Am7", "D7", "Gmaj7"]`, compiled notes follow `Em7..Gmaj7`.
4. `test_invalid_symbolic_engine_falls_back_to_bars_and_repair_clears_symbolic_engine`:
   - When LLM returns `{"name": "X", "instrument_id": "electric_piano_1", "symbolic": {"engine": "invalid_engine"}, "bars": {...valid...}}`, falls back to `"bars"` with `usage.symbolic_engine is None`.
   - When initial response uses `"symbolic"` with hard violation (or simulated failure) and repair switches to `"bars"` (or vice versa), final `usage.symbolic_engine` matches the winning candidate, and `_merge_usage` preserves `extra.symbolic_engine`.

- [ ] **Step 2: Run the new tests to verify they fail**

Run: `uv run --directory backend pytest tests/test_openrouter.py -k "symbolic" -v`
Expected: FAIL because `build_symbolic_plan_hint` and `"symbolic"` parsing are not implemented yet.

- [ ] **Step 3: Update `prompts.py` and `openrouter.py`**

- In `backend/src/bar1_backend/prompts.py`:
  - Add `build_symbolic_plan_hint(role: MusicalRole | None, mode: Literal["generate", "refine"]) -> str` returning `""` unless `role in SYMBOLIC_ROLES`. Include concise role-tailored options (`voicing`, `rhythm` for chords/pad/bass; `arp_pattern`, `arp_rate`, `octaves`, `gate` for arp; optional `octave_shift`, `velocity`, `turnaround`, `chords`) and refine guidance ("Use `'bars'` for targeted bar/note edits; use `'symbolic'` only when re-voicing or changing whole-loop rhythm/pattern").
  - Call it from `build_generate_user_prompt` and `build_refine_user_prompt` (leaving `SYSTEM_PROMPT`, `EXTEND_SYSTEM_PROMPT`, and `build_extend_user_prompt` untouched).
- In `backend/src/bar1_backend/openrouter.py`:
  - Update `_RawGeneratedTrack` with `bars: dict[str, Any] | None = None` and `symbolic: dict[str, Any] | None = None`.
  - Update `_merge_usage` to carry `symbolic_engine=extra.symbolic_engine`.
  - Add helper `_resolve_directive_chords(...)` enforcing: explicit `settings.chords` / inferred chords (`effective_chords`) -> valid `directive.chords` (parsed via `chord_pitch_classes`, padded/mirrored to `loop_bars`) -> `suggest_chord_progression(...)`.
  - Update `_parse_track_response` (accepting `settings`, `genre`, `effective_chords`, `chords_locked`, `loop_bars` and returning `tuple[TrackData, SymbolicRole | None]` cleanly) and wire `symbolic_engine` through `_run_completion_with_critic` into `final_usage`.

- [ ] **Step 4: Run `test_openrouter.py` to verify Task 2 passes**

Run: `uv run --directory backend pytest tests/test_openrouter.py -v`
Expected: ALL PASS.

- [ ] **Step 5: Commit Task 2**

```bash
git add backend/src/bar1_backend/prompts.py backend/src/bar1_backend/openrouter.py backend/tests/test_openrouter.py
git commit -m "feat: add single-pass hybrid LLM symbolic directive support"
```

---

### Task 3: Instant Compose Endpoint (`POST /api/tracks/compose`) & Jev Telemetry Forwarding

**Files:**
- Modify: `backend/src/bar1_backend/main.py:46-68,400-425,500-515`
- Test: `backend/tests/test_api.py`

**Interfaces:**
- Consumes: Task 1's `ComposeTrackRequest`, `ComposeTrackResponse`, `compose_symbolic_track`, `resolve_effective_bars_chords`, `GENRES_BY_ID`, `get_genre`, `get_instrument`, `suggest_chord_progression`, `infer_chords_from_tracks`, `critique_track`, `clamp_track_violations`; Task 2's `UsageStats.symbolic_engine` output from `OpenRouterClient`.
- Produces: `POST /api/tracks/compose` route returning `ComposeTrackResponse`, plus `symbolic_engine=llm_usage.symbolic_engine` preserved in `/api/tracks/generate` & `/api/tracks/refine`.

- [ ] **Step 1: Write failing API tests in `backend/tests/test_api.py`**

Add tests in `backend/tests/test_api.py`:
1. `test_compose_endpoint_succeeds_for_all_roles_without_api_key`:
   - `monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)` and POST `/api/tracks/compose` for each `role in ("chords", "pad", "bass", "arp")` on `"classic_trance"` (plus `"auto"` genre check). Assert HTTP 200, `usage["routed_via"] == "symbolic_engine"`, `usage["model"] == "bar1-symbolic"`, `usage["total_tokens"] == 0`, `usage["cost_usd"] == 0.0`, `usage["symbolic_engine"] == role`, `usage["critic_clamped"] == 0`, valid notes.
2. `test_compose_endpoint_chord_resolution_and_mirroring`:
   - Blank chart + empty `existing_tracks` -> `chords_auto_generated is True`, `len(chords_used) == settings.bars`.
   - Explicit 4-bar `settings.chords` on `bars=8` loop -> mirrors into 8 `chords_used` with `chords_auto_generated is False`.
   - Blank `settings.chords` with non-empty `existing_tracks` -> infers chords from existing tracks and sets `chords_auto_generated is False`.
3. `test_compose_endpoint_instrument_override_validation_and_variations`:
   - Explicit `instrument_id="vibraphone"` produces a track with `instrument_id == "vibraphone"`; unknown `instrument_id="Kazoo"` returns HTTP `400`.
   - `variation=0` vs `variation=1` produces distinct note patterns.
4. `test_generate_and_refine_preserve_symbolic_engine_under_jev`:
   - Mock Jev `plan_track_intent` / `classify_refinement` + OpenRouter returning `"symbolic"` JSON; verify `POST /api/tracks/generate` and `POST /api/tracks/refine` return `routed_via == "jev_assisted_llm"` and `usage["symbolic_engine"] == "chords"` / `"bass"`.

- [ ] **Step 2: Run the failing tests**

Run: `uv run --directory backend pytest tests/test_api.py -k "compose or symbolic_engine" -v`
Expected: FAIL with 404 Not Found on `/api/tracks/compose`.

- [ ] **Step 3: Implement `POST /api/tracks/compose` and Jev `symbolic_engine` forwarding in `backend/src/bar1_backend/main.py`**

- Pass `symbolic_engine=llm_usage.symbolic_engine` inside the Jev-assisted `UsageStats(...)` wrappers in `/api/tracks/generate` and `/api/tracks/refine`.
- Implement route `@app.post("/api/tracks/compose", response_model=ComposeTrackResponse)`:
- Resolve `instrument`: validate explicit `request.instrument_id` with `get_instrument(...)` (HTTP `400` on `ValueError`), otherwise pick `genre_pack.role_recipes[request.role].preferred_instruments[0]`.
- Resolve `genre_pack`: `get_genre(request.settings.genre)` when in `GENRES_BY_ID`, else `get_genre("lofi_neosoul")` (`"auto"` fallback).
- Resolve `effective_chords` & `chords_auto_generated`:
  1. Explicit non-blank `request.settings.chords[:request.settings.bars]` -> `resolve_effective_bars_chords(..., loop_bars=request.settings.bars)`, `chords_auto_generated = False`.
  2. Non-empty `request.existing_tracks` -> `infer_chords_from_tracks(...)`, `resolve_effective_bars_chords(...)`, `chords_auto_generated = False`.
  3. Empty chart + empty tracks -> `suggest_chord_progression(genre_pack.id, request.settings.key_root, request.settings.key_mode, variation=0, bars=request.settings.bars)`, `chords_auto_generated = True`.
- Build track with `compose_symbolic_track(...)`; run `critique_track` + safety clamp if needed; return `ComposeTrackResponse(track=..., usage=UsageStats(model="bar1-symbolic", prompt_tokens=0, completion_tokens=0, total_tokens=0, cost_usd=0.0, routed_via="symbolic_engine", jev_action=request.role, symbolic_engine=request.role, critic_repaired=False, critic_clamped=clamped_count), chords_used=effective_chords, chords_auto_generated=chords_auto_generated)`.

- [ ] **Step 4: Run backend checks for Task 3**

Run: `uv run --directory backend pytest && uv run --directory backend ruff check src tests && uv run --directory backend pyright`
Expected: ALL backend tests PASS, 0 ruff/pyright errors.

- [ ] **Step 5: Commit Task 3**

```bash
git add backend/src/bar1_backend/main.py backend/tests/test_api.py
git commit -m "feat: add zero-cost POST /api/tracks/compose symbolic endpoint"
```

---

### Task 4: Frontend Studio UI Instant Strip & Usage Telemetry

**Files:**
- Modify: `frontend/src/types/music.ts:107-121`
- Modify: `frontend/src/api/client.ts:1-14,103-121`
- Modify: `frontend/src/components/ComposerDock.tsx:1,80-107,343-370,558-590`
- Modify: `frontend/src/App.tsx:160-200,600-625,780-810,879-903,1036-1063`
- Test: `frontend/src/api/client.test.ts`
- Test: `frontend/src/components/ComposerDock.test.tsx`
- Test: `frontend/src/App.test.tsx`

**Interfaces:**
- Consumes: Task 3's `POST /api/tracks/compose` contract (`ComposeTrackResponse` + `UsageStats.routed_via="symbolic_engine"` + `UsageStats.symbolic_engine`).
- Produces:
  - `music.ts`: `SymbolicRole = "chords" | "pad" | "bass" | "arp"`, `ComposeTrackResponse`, updated `UsageStats`
  - `client.ts`: `composeTrack(params: { settings: LoopSettings; role: SymbolicRole; instrument_id: string | null; existing_tracks: TrackData[]; variation: number }): Promise<ComposeTrackResponse>`
  - `ComposerDock.tsx`: optional `isComposingInstant?: boolean` & `onComposeInstant?: (role: SymbolicRole, instrumentId: string | null) => Promise<void>`, `Instant ($0)` 4-button row (`Chords`, `Pad`, `Bass`, `Arp`), updated usage pill rendering for `"symbolic_engine"` and `lastUsage.symbolic_engine`
  - `App.tsx`: `handleComposeInstant` with per-role variation cycling (reset on loop reset and arrangement load) and `chords_auto_generated` Chord Chart sync + preview stop.

- [ ] **Step 1: Write failing tests in `client.test.ts`, `ComposerDock.test.tsx`, and `App.test.tsx`**

- In `frontend/src/api/client.test.ts`:
  - `composeTrack` posts to `/api/tracks/compose` with JSON body and throws formatted `Error` on non-ok response.
- In `frontend/src/components/ComposerDock.test.tsx`:
  - Renders `Instant ($0)` label and `Chords`, `Pad`, `Bass`, `Arp` buttons in Add Layer view; clicking `Bass` calls `onComposeInstant("bass", null)` when Auto, or `onComposeInstant("bass", "synth_bass_1")` when selected; disabled when `isGenerating` or `isComposingInstant` is `true`.
  - Usage pill renders `"Symbolic Instant (arp)"` + `0 tok` + `$0.00000` when `routed_via === "symbolic_engine"`, and renders `[symbolic: chords]` when `routed_via === "jev_assisted_llm"` and `symbolic_engine === "chords"`.
- In `frontend/src/App.test.tsx`:
  - Clicking Instant `Chords` on an empty rack/chart works even when `api_key_configured: false`, adds the returned track, displays `Symbolic Instant (chords)` in the usage badge, populates Chord Chart (`store.setChords`) when `chords_auto_generated: true`, stops any active chord preview, and increments `variation` (`0 -> 1`) on the next `Chords` click.
  - Clicking Instant `Bass` when chords already exist (`chords_auto_generated: false`) does NOT overwrite Chord Chart bars; a failed `/api/tracks/compose` call shows the error banner and does NOT increment the variation counter on retry.

- [ ] **Step 2: Run frontend tests to verify failure**

Run: `npm --prefix frontend run test -- --run src/api/client.test.ts src/components/ComposerDock.test.tsx src/App.test.tsx`
Expected: FAIL because `composeTrack`, `Instant ($0)`, and symbolic usage pill formatting are not implemented yet.

- [ ] **Step 3: Implement frontend types, API client, `ComposerDock.tsx`, and `App.tsx`**

- Update `frontend/src/types/music.ts` (`SymbolicRole`, `ComposeTrackResponse`, `UsageStats`).
- Add `composeTrack` in `frontend/src/api/client.ts`.
- Update `frontend/src/components/ComposerDock.tsx`:
  - Import `Zap` from `lucide-react`.
  - Format usage pill cleanly for `routed_via === "symbolic_engine"` (`Symbolic Instant ({lastUsage.symbolic_engine ?? lastUsage.jev_action})`) and append `[symbolic: {lastUsage.symbolic_engine}]` on LLM takes when `lastUsage.symbolic_engine` is truthy.
  - Render the compact `Instant ($0)` strip directly below the Quick Ideas row in Add Layer view when `onComposeInstant` is provided, disabling buttons during `isGenerating || isComposingInstant`.
- Update `frontend/src/App.tsx`:
  - Track `isComposingInstant` boolean and `instantVariationByRole: Record<SymbolicRole, number>` state (`{ chords: 0, pad: 0, bass: 0, arp: 0 }`). Reset variations inside `handleResetLoop` and `handleLoadArrangement`.
  - Add `handleComposeInstant(role, instrumentId)`: guard against `isGenerating || isComposingInstant`, read `variation = instantVariationByRole[role]`, `await composeTrack(...)`, call `store.addTrack`, `store.setLastUsage`, conditionally stop chord preview + `store.setChords(response.chords_used)` if `response.chords_auto_generated`, and increment `instantVariationByRole[role]` only on success.
  - Wire `isComposingInstant` and `onComposeInstant={handleComposeInstant}` to `<ComposerDock />`.

- [ ] **Step 4: Run full project verification suite**

Run: `uv run scripts/check.py`
Expected: Exit code `0` — `ruff format --check .`, `ruff check .`, `pyright`, `pytest` (>= 80% cov), `npm run test` (all files pass, >= 80% cov), `npm run typecheck`, `npm run lint`, and `npm run build` all pass cleanly.

- [ ] **Step 5: Commit Task 4**

```bash
git add frontend/src/types/music.ts frontend/src/api/client.ts frontend/src/components/ComposerDock.tsx frontend/src/App.tsx frontend/src/api/client.test.ts frontend/src/components/ComposerDock.test.tsx frontend/src/App.test.tsx
git commit -m "feat: add instant $0 symbolic compose strip and usage telemetry to UI"
```
