# Bar1 — Phase 4: Adaptive Reasoning & Concurrent Best-of-N for Melodies

Date: 2026-12-04
Status: Draft (pending User Approval)
Branch: `feat/phase3-symbolic-engines`

## Intent and why

Phase 3 moved `chords`, `pad`, `bass`, and `arp` onto pure-Python symbolic engines, leaving expressive **melodies** and **counter-melodies** on LLM note generation. Currently `openrouter.py` samples every call identically (`temperature=0.7`, `reasoning={"effort": "minimal", "exclude": True}`, `N=1`), and `critique_track` scores any two zero-violation takes identically (`1.0`). Because flash models have high variance on rhythmic phrasing, melodic arc, and harmonic landing tones, giving creative melody calls a small reasoning boost and concurrently picking the stronger of 2 takes raises musical quality with near-flat wall-clock latency while leaving non-melody calls fast and untouched.

---

## Goals

### 1. Melodic Craft Tie-Breaker (`backend/src/bar1_backend/critic.py`)
- Add `score_melodic_craft(track: TrackData, settings: LoopSettings, instrument: InstrumentSpec, effective_chords: list[str] | None = None, check_bar_range: tuple[int, int] | None = None) -> float` returning a score in `[0.0, 1.0]`.
- Keep `critique_track(...)` and `CriticReport.score` 100% backward-compatible (only used as the tie-breaker and quality ranker once critic hard issues/scores match, or alongside `(report.score, -len(report.hard_issues), melodic_craft)`).
- Evaluate 5 pure-Python melodic heuristics over `check_bar_range`:
  1. **Singable contour:** Reward stepwise & small intervals (`1..5` semitones), mildly allow `6..9`, penalize giant leaps (`>12` semitones) and flat consecutive pitch repetition (`0` semitones over `>2` notes).
  2. **Harmonic phrasing:** Reward strong-beat (`0.0`, `2.0`) chord-tone hits (when chord chart is available via `chord_pitch_classes`) and scale-tone resolution (`scale_pitch_classes`), especially on final bar endings.
  3. **Pitch & rhythmic variety:** Reward `>= 3` distinct pitch classes and mixed rhythmic durations / breathing rests rather than robotic uniform pulses or 1–2 note droning.
  4. **Dynamic velocity expression:** Reward natural velocity variation (`max(vel) - min(vel) >= 8`) vs completely flat velocities.
  5. **Balanced phrase coverage & density:** Prefer ~2–10 notes per active bar with high active-bar ratio over empty bars or over-dense 16th spam.

### 2. Environment Configuration & Usage Telemetry (`schemas.py`, `openrouter.py`, `main.py`, `.env.example`)
- Extend `OpenRouterConfig` in `backend/src/bar1_backend/openrouter.py`:
  - `melody_best_of_n: int = 2` (from `OPENROUTER_MELODY_BEST_OF_N`, clamped to `1..3`)
  - `melody_reasoning_effort: str = "low"` (from `OPENROUTER_MELODY_REASONING_EFFORT`, validated against `{"none", "minimal", "low", "medium", "high"}` with `"low"` fallback)
- Document both optional env vars cleanly in `.env.example`.
- Extend `UsageStats` in `backend/src/bar1_backend/schemas.py`:
  - `best_of_n: int = 1`
  - `reasoning_effort: str | None = None`
- Update `_merge_usage` in `openrouter.py` (`best_of_n=max(base.best_of_n, extra.best_of_n)`, `reasoning_effort=extra.reasoning_effort or base.reasoning_effort`) and forward `best_of_n=llm_usage.best_of_n, reasoning_effort=llm_usage.reasoning_effort` through both Jev-assisted `UsageStats(...)` wrappers in `backend/src/bar1_backend/main.py` (`/api/tracks/generate` and `/api/tracks/refine`).

### 3. Role-Scoped Sampling Policy & Concurrent Best-of-N (`backend/src/bar1_backend/openrouter.py`)
- Parameterize `OpenRouterClient._post_completion(..., temperature: float = 0.7, reasoning_effort: str = "minimal")`:
  - Include `body["reasoning"] = {"effort": reasoning_effort, "exclude": True}` whenever `include_reasoning=True` and `reasoning_effort != "none"`.
  - Preserve existing automatic HTTP 400 fallback retrying without `"reasoning"` and/or `"response_format"` so all custom OpenRouter models continue working.
- Add `_select_sampling_policy(role: MusicalRole | None, mode: Literal["generate", "refine", "extend"], config: OpenRouterConfig) -> tuple[int, str, tuple[float, ...]]`:
  - `role in {"melody", "counter_melody"}` and `mode in {"generate", "extend"}`:
    - `n = max(1, min(3, config.melody_best_of_n))`
    - `effort = config.melody_reasoning_effort`
    - `temperatures = (0.7,) if n == 1 else (0.65, 0.85, 0.75)[:n]`
  - `role in {"melody", "counter_melody"}` and `mode == "refine"`:
    - `(1, config.melody_reasoning_effort, (0.7,))` (smarter reasoning at `N=1` for targeted refinement).
  - All other roles (`chords`, `pad`, `bass`, `arp`, `None`):
    - `(1, "minimal", (0.7,))` (zero latency/cost change).
- Upgrade `_run_completion_with_critic` when `best_of_n > 1`:
  1. Launch `best_of_n` concurrent `_post_completion` calls via `asyncio.gather(..., return_exceptions=True)` using the paired `temperatures` and `reasoning_effort`.
  2. Sum `prompt_tokens`, `completion_tokens`, `total_tokens`, and `cost_usd` across ALL candidates that returned an HTTP response (full cost transparency).
  3. **Partial-failure resilience:**
     - Parse every HTTP-successful response independently with `parse_initial`.
     - If **>= 1** candidate parses validly, evaluate `critique_track` + `score_melodic_craft` for each valid candidate and select the winner maximizing `(report.score, -len(report.hard_issues), melodic_craft)` (deterministic tie-break favoring earlier candidate index).
     - If **0** candidates parse validly, fall back to the existing 1-shot JSON repair retry on the first candidate that returned raw text (raising if HTTP calls all failed; re-raising first `MissingApiKeyError` / `OpenRouterRequestError` when zero HTTP payloads succeeded).
  4. **Single shared repair budget:** Run at most ONE musical critic repair call on the winning candidate ONLY if `active_report.hard_issues` is non-empty and `not json_repair_used`, keeping whichever is better by `(score, -len(hard_issues), melodic_craft)`, followed by `clamp_track_violations` if clampable hard issues remain.
  5. Set `best_of_n=best_of_n` and `reasoning_effort=reasoning_effort` on `final_usage`.

### 4. Frontend Usage Pill Telemetry (`frontend/src/types/music.ts`, `ComposerDock.tsx`)
- Extend `UsageStats` in `frontend/src/types/music.ts` with optional `best_of_n?: number` and `reasoning_effort?: string | null`.
- In `frontend/src/components/ComposerDock.tsx`, render ` · best of ${lastUsage.best_of_n}` inside the usage pill for LLM takes when `lastUsage.best_of_n !== undefined && lastUsage.best_of_n > 1`. Keep all other Dock controls unchanged.

---

## Non-goals / Anti-goals

### Non-goals
- No new UI controls, toggles, or Best-of-N selector in `ComposerDock`.
- No Best-of-N or elevated reasoning on `chords`, `pad`, `bass`, `arp`, `None`, or `/api/suggestions`.
- No parallel critic-repair loops inside `asyncio.gather` (repair runs at most once after candidate selection).

### Anti-goals
- Never discard token counts or cost from losing/unselected Best-of-N takes.
- Never abort the whole `generate`/`extend` request when 1 of 2 concurrent candidates fails HTTP or returns malformed JSON while the other succeeds cleanly.
- Never break OpenRouter models that reject `reasoning` (HTTP 400 fallback strips `reasoning` cleanly).

---

## Constraints

- Pure Python 3.12 backend + React 19 / TypeScript frontend with zero new dependencies.
- Maintain 100% compatibility with existing tests and `uv run scripts/check.py` (ruff, pyright, pytest >= 80% cov, vitest >= 80% cov, tsc, eslint, vite build).

---

## Approaches Considered

1. **Automatic Role-Scoped Best-of-N + Adaptive Reasoning + Env Vars + Melodic Tie-Breaker (Chosen):** Improves `melody`/`counter_melody` quality automatically with zero UI clutter, full cost transparency, and env configurability (`OPENROUTER_MELODY_BEST_OF_N`, `OPENROUTER_MELODY_REASONING_EFFORT`).
2. **Explicit UI `Fast` / `Best-of-2` Toggle in `ComposerDock` (Rejected):** Adds unnecessary control chrome for an optimization users want automatically on creative melody leads.

---

## Planner Decisions Made (For User Review)

1. **`refine_track` on melodies stays `N=1` with elevated reasoning:** Refinements edit an existing line, so `effort="low"` improves surgical adherence without doubling refine cost; `generate_track` & `extend_track` use `N=2`.
2. **Paired temperatures `(0.65, 0.85)`:** Gives genuine variety across parallel takes (anchored take vs. exploratory take) while staying musically coherent.
3. **Full token/cost attribution:** `UsageStats` sums tokens and USD cost across all completed concurrent calls so telemetry matches actual OpenRouter billing.
4. **Separate `score_melodic_craft` helper:** Keeping melodic craft separate from `CriticReport.score` preserves all existing critic thresholds and tests while breaking ties reliably between clean melodies.

---

## Left to the Builder

- Exact numeric sub-weights and normalization inside `score_melodic_craft` (calibrated cleanly in `backend/tests/test_critic.py`).
- Internal candidate dataclass/helper organization in `openrouter.py` and exact test fixtures across `test_critic.py`, `test_openrouter.py`, `test_api.py`, and `ComposerDock.test.tsx`.
