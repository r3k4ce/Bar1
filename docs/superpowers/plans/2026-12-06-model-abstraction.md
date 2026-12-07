# Model Routing & UI Abstraction Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lock Bar1's main composer LLM to `minimax/minimax-m3.1-flash`, keep Jev (`typesafe/jev-latest`) and `openrouter/free` for quick-idea suggestions, add `deepseek/deepseek-v4.1-flash` as the automatic LLM fallback when `openrouter/free` fails (before falling back to static curated ideas), and abstract all model selectors, token/cost readouts, `$0` badges, and Jev mentions out of the studio UI while preserving backend `UsageStats` / config schemas for logs and API debugging.

**Architecture:** Make the backend `OPENROUTER_DEFAULT_MODEL` the single source of truth by removing `model` from frontend API calls and `localStorage` state, adding a deduplicated candidate-model fallback loop in `/api/suggestions`, and stripping all LLM/Jev/cost UI copy from React components.

**Tech Stack:** Python 3.12+, FastAPI, Pydantic, React 19, TypeScript 5.9, Vitest, Pytest.

**Spec:** `docs/superpowers/specs/2026-12-06-model-abstraction-design.md`

## Global Constraints
- Main composer model default: `minimax/minimax-m3.1-flash` (`DEFAULT_MODEL`, `.env`, `.env.example`).
- `MODEL_PRESETS` contains only `minimax/minimax-m3.1-flash` (remove DeepSeek, Qwen, GLM, Mistral presets).
- Keep Jev (`typesafe/jev-latest`) and `DEFAULT_SUGGESTIONS_MODEL = "openrouter/free"` unchanged.
- Suggestions fallback model: `DEFAULT_SUGGESTIONS_FALLBACK_MODEL = "deepseek/deepseek-v4.1-flash"` (configurable via `OPENROUTER_SUGGESTIONS_FALLBACK_MODEL`).
- Suggestions fallback chain in `/api/suggestions`: `openrouter/free` -> `deepseek/deepseek-v4.1-flash` -> static `_fallback_quick_ideas`. If `OPENROUTER_API_KEY` is missing, skip the fallback LLM call and return static curated ideas immediately.
- Frontend must NOT send `model` in API requests.
- Frontend UI must NOT render model selectors, custom model inputs, token counts (`tok`), USD costs, `$0` labels, or `Jev` strings.
- Inline missing-key copy in `ChordDrawer.tsx` and `ChannelRack.tsx` uses generic `"AI is not configured — ..."` wording; keep the top local dev setup banner in `App.tsx` (shown only when `!config.api_key_configured`).
- NEVER read, print, log, or stage/commit `OPENROUTER_API_KEY` or `.env`. Edit only the non-secret model lines in `.env`.

---

### Task 1: Save Approved Design Doc & Plan Doc
- [x] Write `docs/superpowers/specs/2026-12-06-model-abstraction-design.md`
- [x] Write `docs/superpowers/plans/2026-12-06-model-abstraction.md`

### Task 2: Backend Model Defaults & Suggestions Fallback Chain (TDD)
- [x] Update `backend/tests/test_health.py`, `backend/tests/test_openrouter.py`, and `backend/tests/test_api.py` with failing tests first
- [x] Run targeted pytest and verify failures
- [x] Update `backend/src/bar1_backend/catalog.py`, `backend/src/bar1_backend/openrouter.py`, `backend/src/bar1_backend/main.py`, `.env.example`, `.env`, and `README.md`
- [x] Run full `uv --directory backend run pytest` and verify pass

### Task 3: Frontend API Client & Store Cleanup (TDD)
- [x] Update `frontend/src/api/client.test.ts` and `frontend/src/state/useLoopStore.test.ts` with failing tests first
- [x] Run targeted vitest and verify failures
- [x] Update `frontend/src/api/client.ts` and `frontend/src/state/useLoopStore.ts`
- [x] Run targeted vitest and verify pass

### Task 4: Abstract Models, Cost/Tokens, and Jev Out of Studio UI (TDD)
- [x] Update `ComposerDock.test.tsx`, `Toolbar.test.tsx`, `ChannelRack.test.tsx`, `ChordDrawer.test.tsx`, and `App.test.tsx` with failing tests first
- [x] Run `npm --prefix frontend run test` and verify failures
- [x] Update `ComposerDock.tsx`, `Toolbar.tsx`, `ChannelRack.tsx`, `ChordDrawer.tsx`, and `App.tsx`
- [x] Run `npm --prefix frontend run test`, `typecheck`, `lint`, and `build`

### Task 5: Full Verification & Final Audit
- [x] Audit frontend components for leaked Jev/model/cost/tok UI copy
- [x] Run `uv run scripts/check.py` and verify exit code 0 across all 8 checks
- [x] Verify `git status` does not include `.env` and commit docs, backend, and frontend changes cleanly
