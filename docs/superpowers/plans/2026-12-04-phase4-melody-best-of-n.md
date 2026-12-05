# Phase 4 — Adaptive Reasoning & Concurrent Best-of-N for Melodies Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (or superpowers:subagent-driven-development) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a pure-Python melodic-craft tie-breaker in `critic.py`, role-scoped adaptive reasoning + concurrent Best-of-N sampling (`N=2`) for `melody`/`counter_melody` generations and extensions in `openrouter.py`, full token/cost & telemetry propagation in `schemas.py`/`main.py`, and a subtle `best of N` pill tag in `ComposerDock.tsx`.

**Architecture:** `OpenRouterClient` derives a role-and-mode sampling policy (`_select_sampling_policy`) without changing non-melody calls. When `best_of_n > 1`, `_run_completion_with_critic` runs concurrent `_post_completion` calls via `asyncio.gather(..., return_exceptions=True)`, totals tokens/USD cost across all HTTP-completed takes, ranks parsed candidates by `(report.score, -len(report.hard_issues), score_melodic_craft(...))`, and spends at most 1 repair retry post-selection before `clamp_track_violations`.

**Tech Stack:** Python 3.12 (`asyncio`, FastAPI, Pydantic v2), `pytest`, `ruff`, `pyright`; React 19, TypeScript, Vitest + Testing Library.

**Spec:** [2026-12-04-phase4-melody-best-of-n-design.md](file:///home/adrian/Development/BarOne/docs/superpowers/specs/2026-12-04-phase4-melody-best-of-n-design.md)

## Global Constraints

- Zero new Python or npm dependencies.
- `critique_track` and `CriticReport.score` MUST remain 100% backward-compatible.
- Best-of-N (`N=2`, paired temperatures `(0.65, 0.85)`, `reasoning.effort="low"`) applies ONLY to `melody` / `counter_melody` on `generate_track` and `extend_track`; `refine_track` on `melody` / `counter_melody` stays `N=1` with `reasoning.effort="low"`; all other roles (`chords`, `pad`, `bass`, `arp`, `None`, `/api/suggestions`) stay `N=1`, `reasoning.effort="minimal"`, and `temperature=0.7`.
- Token counts and `cost_usd` MUST sum across ALL HTTP-completed concurrent candidates (no hiding discarded take costs).
- Single shared repair budget: run at most 1 JSON or musical repair retry post-selection ONLY on the winning candidate (never per-candidate repair loops inside `asyncio.gather`).
- Full `uv run scripts/check.py` (ruff format/check, pyright, pytest >= 80% cov, vitest >= 80% cov, tsc, eslint, vite build) MUST exit `0`.

## Review Focus

1. Empty or 1-note melody track or missing chord chart passed to `score_melodic_craft` returns a bounded float in `[0.0, 1.0]` without division-by-zero (Task 1).
2. Partial failure in `asyncio.gather` (1 HTTP failure or 1 malformed JSON + 1 valid melody) succeeds with the valid candidate, sums available tokens/cost, and skips JSON repair (Task 2).
3. All-N malformed JSON falls back to 1-shot JSON repair against the first raw candidate (`json_repair_used=True`); all-N HTTP/API key failures re-raise the first error (Task 2).
4. Custom OpenRouter model rejecting `reasoning` with HTTP 400 under `reasoning_effort="low"` retries cleanly without `"reasoning"` per candidate (Task 2).
5. Jev-assisted `/api/tracks/generate` and `/api/tracks/refine` in `main.py` forward `best_of_n` and `reasoning_effort` into the Jev-wrapped `UsageStats` (Task 2).

---

### Task 1: Melodic Craft Tie-Breaker & Usage Telemetry Schema

**Files:**
- Modify: `backend/src/bar1_backend/critic.py:25-65,785-792`
- Modify: `backend/src/bar1_backend/schemas.py:128-145`
- Modify: `.env.example:1-8`
- Test: `backend/tests/test_critic.py`

**Interfaces:**
- Consumes: `critic.py` (`_build_bar_harmonies`, `_resolve_bar_window`, `_note_bar`, `_beat_in_bar`, `parse_octave_range`), `theory.py` (`BEATS_PER_BAR`), `schemas.py` (`LoopSettings`, `NoteEvent`, `TrackData`, `UsageStats`).
- Produces:
  - `critic.score_melodic_craft(track: TrackData, settings: LoopSettings, instrument: InstrumentSpec, effective_chords: list[str] | None = None, check_bar_range: tuple[int, int] | None = None) -> float`
  - `schemas.UsageStats`: adds `best_of_n: int = Field(default=1, ge=1)` and `reasoning_effort: str | None = None`
  - `.env.example`: documents `OPENROUTER_MELODY_BEST_OF_N=2` and `OPENROUTER_MELODY_REASONING_EFFORT=low`

- [ ] **Step 1: Write failing tests in `backend/tests/test_critic.py`**

Add tests to `backend/tests/test_critic.py`:
1. `test_score_melodic_craft_prefers_singable_phrasing_over_monotone_and_giant_leaps`:
   - Build 3 `lead_2_sawtooth` tracks on `LoopSettings(key_root="A", key_mode="minor", bars=4, chords=["Am7", "Fmaj7", "Dm7", "E7"])`, all having `hard_issues == []`:
     - `singable`: stepwise/3rd scalar motif, chord tones on strong beats, varied durations/rests, dynamic velocities `[76..102]`, 4 active bars.
     - `monotone`: flat `A4` repeated at uniform `0.5`-beat grid and flat velocity `80`.
     - `leapy`: repeated `>12`-semitone octave jumps with 1-beat robotic pattern and flat velocity `80`.
   - Assert `0.0 <= s <= 1.0` for all three and `score(singable) > score(monotone)` and `score(singable) > score(leapy)`.
2. `test_score_melodic_craft_handles_edge_inputs_without_errors`:
   - Empty notes list (`[]`), 1-note track (`["A4", 0.0, 1.0, 80]`), and blank chord chart `chords=[]` on both 4-bar and `check_bar_range=(5, 8)` 8-bar windows all return a finite float in `[0.0, 1.0]` (empty notes returns `0.0`).
   - Also verify `critique_track(...).score` on `singable` vs `monotone` remains unchanged (`1.0` for clean takes), confirming backward compatibility.

- [ ] **Step 2: Run `test_critic.py` to verify failure**

Run: `uv run --directory backend pytest tests/test_critic.py -k "melodic_craft" -v --no-cov`
Expected: FAIL with `ImportError: cannot import name 'score_melodic_craft' from 'bar1_backend.critic'`.

- [ ] **Step 3: Implement `score_melodic_craft`, `UsageStats` fields, and `.env.example`**

- In `backend/src/bar1_backend/critic.py`:
  - Implement `score_melodic_craft(track: TrackData, settings: LoopSettings, instrument: InstrumentSpec, effective_chords: list[str] | None = None, check_bar_range: tuple[int, int] | None = None) -> float` over notes in `start_bar..end_bar` (returning `0.0` if empty), combining 5 normalized components weighted to `[0.0, 1.0]`:
    1. *Singable contour (0.28)*: fraction of adjacent intervals in `1..5` semitones (mild credit for `6..9`, penalty for `>12` leaps or >50% consecutive `0`-semitone repeats; neutral `0.5` if fewer than 2 intervals).
    2. *Harmonic phrasing (0.24)*: strong-beat (`beat_in_bar % 2.0 < 0.08`) hit rate on bar chord tones (or scale tones if no chord) plus final active bar ending on chord/scale tone.
    3. *Pitch & rhythmic variety (0.20)*: distinct pitch classes (`min(1.0, len(pcs) / 4.0)`) and distinct rounded durations / inter-onset gaps (`len(durations) >= 2` or breathing rests).
    4. *Dynamic velocity expression (0.14)*: `min(1.0, (max_vel - min_vel) / 16.0)`.
    5. *Phrase coverage & balanced density (0.14)*: active bar ratio across `start_bar..end_bar` paired with target density `2.0..10.0` notes per active bar (soft taper outside `[1.5, 12.0]`).
- In `backend/src/bar1_backend/schemas.py`:
  - Add `best_of_n: int = Field(default=1, ge=1)` and `reasoning_effort: str | None = None` to `UsageStats`.
- In `.env.example`:
  - Append `OPENROUTER_MELODY_BEST_OF_N=2` and `OPENROUTER_MELODY_REASONING_EFFORT=low`.

- [ ] **Step 4: Run `test_critic.py` and backend static checks**

Run: `uv run --directory backend pytest tests/test_critic.py -v --no-cov && uv run --directory backend ruff check src/bar1_backend/critic.py src/bar1_backend/schemas.py tests/test_critic.py && uv run --directory backend pyright src/bar1_backend/critic.py src/bar1_backend/schemas.py`
Expected: ALL PASS, 0 ruff/pyright errors.

- [ ] **Step 5: Commit Task 1**

```bash
git add backend/src/bar1_backend/critic.py backend/src/bar1_backend/schemas.py .env.example backend/tests/test_critic.py
git commit -m "feat: add melodic craft tie-breaker and best-of-N usage schema"
```

---

### Task 2: Adaptive Reasoning, Concurrent Best-of-N & Jev Forwarding

**Files:**
- Modify: `backend/src/bar1_backend/openrouter.py:91-178,317-390,517-875`
- Modify: `backend/src/bar1_backend/main.py:412-425,507-520`
- Test: `backend/tests/test_openrouter.py`
- Test: `backend/tests/test_api.py`

**Interfaces:**
- Consumes: Task 1's `critic.score_melodic_craft`, `UsageStats.best_of_n`, `UsageStats.reasoning_effort`.
- Produces:
  - `openrouter.OpenRouterConfig` fields `melody_best_of_n: int = 2` and `melody_reasoning_effort: str = "low"` (parsed from env cleanly).
  - `openrouter._select_sampling_policy(role: MusicalRole | None, mode: Literal["generate", "refine", "extend"], config: OpenRouterConfig) -> tuple[int, str, tuple[float, ...]]`.
  - Updated `OpenRouterClient._post_completion(..., temperature: float = 0.7, reasoning_effort: str = "minimal")` & concurrent `_run_completion_with_critic(..., mode: Literal["generate", "refine", "extend"] = "generate")`.
  - `main.py` Jev-assisted `UsageStats` forwarding `best_of_n=llm_usage.best_of_n, reasoning_effort=llm_usage.reasoning_effort`.

- [ ] **Step 1: Write failing tests in `backend/tests/test_openrouter.py` and `backend/tests/test_api.py`**

Add to `backend/tests/test_openrouter.py`:
1. `test_openrouter_config_parses_melody_best_of_n_and_reasoning_effort(monkeypatch)`:
   - Verifies defaults (`2`, `"low"`), clamping (`0 -> 1`, `99 -> 3`), and invalid effort (`"extreme" -> "low"`), plus `"none"` allowed.
2. `test_generate_melody_runs_concurrent_best_of_2_picks_higher_craft_and_sums_cost`:
   - `melody` prompt returning two zero-violation takes at paired temperatures `0.65` and `0.85` with `reasoning={"effort": "low", "exclude": True}`: candidate 0 is monotone flat velocity `80`, candidate 1 is expressive stepwise contour. Assert winner is candidate 1, `len(calls) == 2`, total tokens/cost equals sum of both takes, `usage.best_of_n == 2`, `usage.reasoning_effort == "low"`, `usage.critic_repaired is False`.
   - Also check `chords` / `bass` keeps `len(calls) == 1`, `temperature == 0.7`, `reasoning.effort == "minimal"`, `best_of_n == 1`.
3. `test_refine_melody_elevates_reasoning_with_single_take_and_extend_uses_best_of_2`:
   - `refine_track` on `melody` uses `N=1`, `effort="low"`; `extend_track` on `melody` uses `N=2`, `effort="low"`, selecting the better bars 5–8 continuation.
4. `test_best_of_2_partial_failure_all_malformed_repair_and_400_reasoning_fallback`:
   - Subcase A: candidate 0 returns HTTP 500, candidate 1 returns valid melody -> succeeds with candidate 1, no repair retry, `usage.best_of_n == 2`.
   - Subcase B: both candidates return broken JSON -> runs 1-shot JSON repair on candidate 0 (`len(calls) == 3`), succeeds, sums tokens across all 3 calls.
   - Subcase C: candidate 0 has hard `octave_range` issue & candidate 1 also has hard issue -> runs at most 1 musical repair on winning candidate (`len(calls) == 3`).
   - Subcase D: HTTP 400 rejecting `"reasoning"` under `effort="low"` falls back cleanly without `"reasoning"`.
5. Add to `backend/tests/test_api.py`:
   - `test_generate_melody_under_jev_preserves_best_of_n_and_reasoning_effort`: mock Jev planning `musical_role="melody"` + 2 OpenRouter melody responses -> `POST /api/tracks/generate` returns `routed_via == "jev_assisted_llm"`, `usage["best_of_n"] == 2`, `usage["reasoning_effort"] == "low"`.

- [ ] **Step 2: Run the new tests to verify failure**

Run: `uv run --directory backend pytest tests/test_openrouter.py tests/test_api.py -k "best_of or sampling or melody_under_jev" -v --no-cov`
Expected: FAIL because `melody_best_of_n` / concurrent Best-of-N / telemetry forwarding are not implemented yet.

- [ ] **Step 3: Implement adaptive sampling policy & concurrent Best-of-N in `openrouter.py` and forwarding in `main.py`**

- In `backend/src/bar1_backend/openrouter.py`:
  - Import `asyncio`, `score_melodic_craft` from `bar1_backend.critic`.
  - Add `melody_best_of_n: int = 2` and `melody_reasoning_effort: str = "low"` to `OpenRouterConfig` and `from_env()`.
  - Update `_merge_usage`: `best_of_n=max(base.best_of_n, extra.best_of_n)` and `reasoning_effort=extra.reasoning_effort or base.reasoning_effort`.
  - Update `_post_completion(..., temperature: float = 0.7, reasoning_effort: str = "minimal")`: include `"reasoning"` only when `include_reasoning and reasoning_effort != "none"`, and forward `temperature` / `reasoning_effort` in HTTP 400 retries.
  - Add `_select_sampling_policy(role, mode, config) -> tuple[int, str, tuple[float, ...]]`.
  - Add helper `_candidate_rank(track, report, settings, instrument, existing_tracks, effective_chords, check_bar_range)` returning `(report.score, -len(report.hard_issues), score_melodic_craft(...))`.
  - In `_run_completion_with_critic(..., mode: Literal["generate", "refine", "extend"] = "generate")`:
    - When `best_of_n == 1`: single call with `(temperature=0.7, reasoning_effort=effort)`, keeping identical JSON repair -> musical repair -> clamp flow (pass `raw_text` of winning take to `critic_messages`!).
    - When `best_of_n > 1`: `asyncio.gather(*(self._post_completion(model, messages, temperature=t, reasoning_effort=effort) for t in temps), return_exceptions=True)`, accumulate tokens/cost across all non-exception dict payloads, parse each payload independently, select highest-ranking valid candidate (carrying its `raw_text`, `symbolic_engine`, `effective_chords`), or fall back to 1-shot JSON repair on first raw text if 0 parsed cleanly, or re-raise first HTTP/API-key exception if zero HTTP responses succeeded. Apply at most 1 post-selection musical repair if `active_report.hard_issues` and `not json_repair_used` (comparing repaired vs selected via `_candidate_rank`), then clamp if needed, then stamp `best_of_n` & `reasoning_effort` on `final_usage`.
  - Pass `mode="generate"`, `mode="refine"`, `mode="extend"` cleanly into `_complete_with_repair` / `_run_completion_with_critic`.
- In `backend/src/bar1_backend/main.py`:
  - Preserve `best_of_n=llm_usage.best_of_n` and `reasoning_effort=llm_usage.reasoning_effort` inside both Jev-assisted `UsageStats(...)` blocks (`/api/tracks/generate` and `/api/tracks/refine`).

- [ ] **Step 4: Run full backend test suite, ruff, and pyright**

Run: `uv run --directory backend pytest && uv run --directory backend ruff check src tests && uv run --directory backend pyright`
Expected: ALL backend tests pass (`>= 80%` cov), 0 ruff/pyright errors.

- [ ] **Step 5: Commit Task 2**

```bash
git add backend/src/bar1_backend/openrouter.py backend/src/bar1_backend/main.py backend/tests/test_openrouter.py backend/tests/test_api.py
git commit -m "feat: add adaptive reasoning and concurrent best-of-N for melodies"
```

---

### Task 3: Frontend Usage Pill Telemetry

**Files:**
- Modify: `frontend/src/types/music.ts:107-121`
- Modify: `frontend/src/components/ComposerDock.tsx:356-387`
- Test: `frontend/src/components/ComposerDock.test.tsx`

**Interfaces:**
- Consumes: Task 1 & 2's `UsageStats.best_of_n` and `UsageStats.reasoning_effort` returned by `/api/tracks/generate`, `/api/tracks/refine`, and `/api/tracks/extend`.
- Produces:
  - `music.ts`: optional `best_of_n?: number;` and `reasoning_effort?: string | null;` on `UsageStats`
  - `ComposerDock.tsx`: usage pill appends ` · best of ${lastUsage.best_of_n}` when `lastUsage.routed_via` is an LLM mode and `lastUsage.best_of_n > 1`

- [ ] **Step 1: Write failing tests in `frontend/src/components/ComposerDock.test.tsx`**

Add assertions verifying:
1. When `lastUsage` has `routed_via: "llm"` or `"jev_assisted_llm"` and `best_of_n: 2`, the usage pill text contains `"best of 2"`.
2. When `best_of_n` is `1` or omitted (and on `"symbolic_engine"` / `"jev_deterministic"`), `"best of"` does NOT appear.

- [ ] **Step 2: Run `ComposerDock.test.tsx` to verify failure**

Run: `npm --prefix frontend run test -- --run src/components/ComposerDock.test.tsx`
Expected: FAIL because `best of 2` is not rendered in `ComposerDock.tsx`.

- [ ] **Step 3: Update `frontend/src/types/music.ts` and `frontend/src/components/ComposerDock.tsx`**

- In `frontend/src/types/music.ts`, add `best_of_n?: number;` and `reasoning_effort?: string | null;` to `UsageStats`.
- In `frontend/src/components/ComposerDock.tsx`, inside the non-instant LLM usage branch, render `{lastUsage.best_of_n && lastUsage.best_of_n > 1 ? ` · best of ${lastUsage.best_of_n}` : ""}` cleanly after token/cost or inside the model readout.

- [ ] **Step 4: Run full repository check suite (`uv run scripts/check.py`)**

Run: `uv run scripts/check.py`
Expected: Exit code `0` across `ruff format --check`, `ruff check`, `pyright`, `pytest`, `npm run test` (14 files, >= 80% cov), `npm run typecheck`, `npm run lint`, and `npm run build`.

- [ ] **Step 5: Commit Task 3**

```bash
git add frontend/src/types/music.ts frontend/src/components/ComposerDock.tsx frontend/src/components/ComposerDock.test.tsx
git commit -m "feat: display best-of-N indicator in composer usage pill"
```
