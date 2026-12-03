# Dynamic Free Prompt Suggestions & Chord Preview Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add `openrouter/free`-powered dynamic next-layer prompt suggestion chips in `ComposerDock` and a one-shot chord progression audio preview in `ChannelRack`.

**Architecture:** Part 1 adds a fail-open `POST /api/suggestions` backend endpoint using `OPENROUTER_SUGGESTIONS_MODEL` (`openrouter/free` default) and wires auto-refresh + manual refresh into `App.tsx` and `ComposerDock.tsx` with `AbortController` stale-response protection. Part 2 adds a local TypeScript chord voicer (`frontend/src/music/chords.ts`), one-shot `previewChords` / `stopPreview` scheduling in `LoopAudioEngine`, and a Play/Stop button + active-bar highlight on the `CHORDS` row in `ChannelRack.tsx`.

**Tech Stack:** FastAPI, Pydantic v2, httpx, OpenRouter Chat Completions (`openrouter/free`), React 19, TypeScript, Tailwind CSS v4, Web Audio (`smplr`), Vitest, Pytest.

**Specs:**
- [docs/superpowers/specs/2026-12-02-free-prompt-suggestions-design.md](docs/superpowers/specs/2026-12-02-free-prompt-suggestions-design.md)
- [docs/superpowers/specs/2026-12-02-chord-preview-design.md](docs/superpowers/specs/2026-12-02-chord-preview-design.md)

## Global Constraints

- `DEFAULT_SUGGESTIONS_MODEL = "openrouter/free"` in `catalog.py`, overridable via `OPENROUTER_SUGGESTIONS_MODEL`.
- `POST /api/suggestions` always validates `instrument_id` against `INSTRUMENTS_BY_ID` and fails open with curated fallback ideas (`fallback_used: true`) instead of surfacing errors to the main alert banner.
- Frontend suggestion auto-refresh triggers only when `tracks.length > 0 && config.api_key_configured` and resets immediately to `QUICK_IDEAS` when `tracks.length === 0`; stale in-flight fetches are aborted/ignored.
- Chord preview runs locally in TypeScript without network calls, mirrors bars `1–4` into blank bars `5–8` in 8-bar mode, uses `electric_piano_1` at session `BPM` and `displayBars`, and is mutually exclusive with main loop playback.

## Review Focus

1. `openrouter/free` returning HTTP 400 for `reasoning` or `response_format`, markdown-fenced JSON, invalid `instrument_id`, or `429` rate limits never breaks `POST /api/suggestions` or the UI.
2. Adding Track A then immediately resetting the loop (or adding Track B) while suggestion request A is in flight never overwrites defaults or Track B's suggestions.
3. Complex genre chord symbols from `genres.py` (`Cm9`, `Abmaj9`, `Fm11`, `Dm7b5`, `G7#9`, `G7alt`, `G/B`, `Gsus4`, `Cadd9`, `EbMaj7`) all parse cleanly into valid MIDI voicings without throwing.
4. Clicking `Stop` on chord preview while `electric_piano_1` is still loading (`preloadInstruments` pending) cancels the pending preview instead of playing after stop.
5. Starting main loop `Play`, loading an arrangement, or resetting the loop immediately stops any active chord preview and clears the active bar highlight.

---

### Task 1: Backend `POST /api/suggestions` with `openrouter/free`

**Files:**
- Modify: `backend/src/midi_comp_backend/catalog.py`
- Modify: `backend/src/midi_comp_backend/schemas.py`
- Modify: `backend/src/midi_comp_backend/prompts.py`
- Modify: `backend/src/midi_comp_backend/openrouter.py`
- Modify: `backend/src/midi_comp_backend/main.py`
- Test: `backend/tests/test_openrouter.py`
- Test: `backend/tests/test_api.py`

**Interfaces:**
- Produces:
  - `DEFAULT_SUGGESTIONS_MODEL = "openrouter/free"` and `DEFAULT_QUICK_IDEAS` in `catalog.py`
  - `QuickIdea(label, instrument_id, prompt)`, `SuggestIdeasRequest(settings, existing_tracks, exclude_labels)`, `SuggestIdeasResponse(ideas, model_used, fallback_used)` in `schemas.py`
  - `OpenRouterClient.suggest_next_ideas(settings, existing_tracks, exclude_labels, model=None) -> list[QuickIdea]` in `openrouter.py`
  - `POST /api/suggestions -> SuggestIdeasResponse` in `main.py`

- [ ] **Step 1: Write failing backend tests in `backend/tests/test_openrouter.py` and `backend/tests/test_api.py`**

Add tests covering:
- `OpenRouterClient.suggest_next_ideas` sends `openrouter/free` by default, parses 4 valid `QuickIdea` entries, skips unknown `instrument_id` entries, and retries without `reasoning` or `response_format` if HTTP 400 is returned.
- `POST /api/suggestions` returns `fallback_used=False` with LLM ideas when OpenRouter succeeds, and returns `200` with `fallback_used=True` and curated fallback `ideas` when `OPENROUTER_API_KEY` is missing or OpenRouter returns `429` / malformed output.

- [ ] **Step 2: Run backend tests to verify they fail**

Run: `uv run pytest tests/test_openrouter.py tests/test_api.py -k "suggest" -v` (in `backend/`)
Expected: FAIL (`ImportError` / `404` on `/api/suggestions`).

- [ ] **Step 3: Implement backend suggestions pipeline**

- In `catalog.py`: define `DEFAULT_SUGGESTIONS_MODEL = "openrouter/free"`.
- In `schemas.py`: define `QuickIdea`, `SuggestIdeasRequest`, `SuggestIdeasResponse`.
- In `prompts.py`: define `SUGGESTIONS_SYSTEM_PROMPT` and `build_suggestions_user_prompt(settings, existing_tracks, exclude_labels)` summarizing key/mode/BPM/bars/genre/chords and compact existing layer roles/names, asking for 4 concise `{ "ideas": [{ "label", "instrument_id", "prompt" }] }` items using valid curated `instrument_id`s.
- In `openrouter.py`: add `suggestions_model` to `OpenRouterConfig.from_env()` (`OPENROUTER_SUGGESTIONS_MODEL`, default `DEFAULT_SUGGESTIONS_MODEL`), add `include_response_format: bool = True` fallback on HTTP 400 in `_post_completion`, and implement `suggest_next_ideas(...)` returning 1–4 validated `QuickIdea` items.
- In `main.py`: add curated `DEFAULT_QUICK_IDEAS` fallback list and `POST /api/suggestions` route catching `MissingApiKeyError`, `OpenRouterRequestError`, and `GenerationParseError` to return `SuggestIdeasResponse(ideas=..., model_used=None, fallback_used=True)`.

- [ ] **Step 4: Run backend checks to verify pass**

Run: `uv run pytest` and `uv run ruff check .` and `uv run pyright` (in `backend/`)
Expected: PASS with 0 errors.

---

### Task 2: Frontend Dynamic Quick-Idea Chips (`App.tsx` & `ComposerDock.tsx`)

**Files:**
- Modify: `frontend/src/types/music.ts`
- Modify: `frontend/src/api/client.ts`
- Modify: `frontend/src/components/ComposerDock.tsx`
- Modify: `frontend/src/App.tsx`
- Test: `frontend/src/api/client.test.ts`
- Test: `frontend/src/components/ComposerDock.test.tsx`
- Test: `frontend/src/App.test.tsx`

**Interfaces:**
- Consumes: `POST /api/suggestions` -> `SuggestIdeasResponse` from Task 1
- Produces:
  - `QuickIdea` and `SuggestIdeasResponse` in `frontend/src/types/music.ts`
  - `suggestIdeas(params, signal?)` in `frontend/src/api/client.ts`
  - `ComposerDockProps` optional `ideas?: QuickIdea[]`, `isSuggestingIdeas?: boolean`, `onRefreshIdeas?: () => void` (defaulting to `QUICK_IDEAS` so existing callers/tests without the props continue working seamlessly)

- [ ] **Step 1: Write failing frontend tests**

- In `client.test.ts`: test `suggestIdeas` POST payload, AbortSignal forwarding, and response parsing.
- In `ComposerDock.test.tsx`: test rendering custom `ideas` chips (overriding `QUICK_IDEAS`), clicking `"Refresh prompt ideas"` calling `onRefreshIdeas`, and disabled/spinning state while `isSuggestingIdeas` is true.
- In `App.test.tsx`: test auto-refreshing chips after generating a track (`suggestIdeas` called with `existing_tracks`), resetting back to `QUICK_IDEAS` when the loop is cleared/last track deleted (ignoring any late response from an earlier fetch), and manual refresh passing current labels as `exclude_labels`.

- [ ] **Step 2: Run affected frontend tests to verify they fail**

Run: `npm run test -- src/api/client.test.ts src/components/ComposerDock.test.tsx src/App.test.tsx` (in `frontend/`)
Expected: FAIL.

- [ ] **Step 3: Implement frontend dynamic suggestions**

- Add `QuickIdea` and `SuggestIdeasResponse` in `types/music.ts` and `suggestIdeas` in `api/client.ts`.
- Export `QUICK_IDEAS: QuickIdea[]` (using `instrumentId` or `instrument_id` — standardize on `instrument_id: string` in `QuickIdea` across backend/frontend!) in `ComposerDock.tsx`, render `ideas ?? QUICK_IDEAS`, and add a compact `RefreshCw` button (`aria-label="Refresh prompt ideas"`) next to the chips when `onRefreshIdeas` is provided.
- In `App.tsx`, maintain `quickIdeas` (initialized to `QUICK_IDEAS`), `isSuggestingIdeas`, and a `suggestionRequestIdRef` + `AbortController`:
  - `useEffect` watches `trackSignature` (`store.tracks.map((t) => t.id).join(",")`) and `configLoaded && config.api_key_configured`: if `store.tracks.length === 0`, immediately cancel pending fetch and reset `quickIdeas` to `QUICK_IDEAS`; otherwise fetch `suggestIdeas` in the background (failing open silently).
  - `handleRefreshIdeas` fetches `suggestIdeas` on demand even when `store.tracks.length === 0`, passing `quickIdeas.map((item) => item.label)` as `exclude_labels`.

- [ ] **Step 4: Run affected frontend tests to verify pass**

Run: `npm run test -- src/api/client.test.ts src/components/ComposerDock.test.tsx src/App.test.tsx` (in `frontend/`)
Expected: PASS.

---

### Task 3: TypeScript Chord Symbol Parser & Voicer (`frontend/src/music/chords.ts`)

**Files:**
- Create: `frontend/src/music/chords.ts`
- Test: `frontend/src/music/chords.test.ts`

**Interfaces:**
- Produces:
  - `expandChordChart(chords: readonly string[], bars: LoopBars): string[]`
  - `parseChordToMidiVoicing(symbol: string): number[]`
  - `buildChordPreviewNotes(chords: readonly string[], bars: LoopBars): Array<{ barIndex: number; symbol: string; midiNotes: number[] }>`

- [ ] **Step 1: Write failing unit tests in `frontend/src/music/chords.test.ts`**

Test:
- `expandChordChart(["Am9", "Fmaj7", "", ""], 8)` mirrors bars `1–4` into blank bars `5–8` while respecting explicit bars `5–8`.
- `parseChordToMidiVoicing` returns sorted valid MIDI note numbers (`12..127`) for `Cm9`, `Abmaj9`, `Fm11`, `Dm7b5`, `G7#9`, `G7b9`, `G7alt`, `G/B` (lowest note is `B`), `Gsus4`, `Cadd9`, `Cm7`, `Cdim7`, `Caug`, and returns `[]` for `""`, `"   "`, or `"not-a-chord"`.
- `buildChordPreviewNotes` returns one entry per bar `0..bars-1` with mirrored 8-bar entries.

- [ ] **Step 2: Run `chords.test.ts` to verify it fails**

Run: `npm run test -- src/music/chords.test.ts` (in `frontend/`)
Expected: FAIL (`Cannot find module './chords'`).

- [ ] **Step 3: Implement `frontend/src/music/chords.ts`**

Implement clean root parsing (`C..B` + `#`/`b`), optional `/bass` parsing, quality/extension interval lookup (major/minor/dim/aug/sus2/sus4 + 6/7/maj7/9/11/13/#9/b9/#11/b13/alt/add9), octave placement (bass in octave 3, upper chord tones voiced compactly in octaves 4–5), and `expandChordChart`.

- [ ] **Step 4: Run `chords.test.ts` to verify pass**

Run: `npm run test -- src/music/chords.test.ts` (in `frontend/`)
Expected: PASS.

---

### Task 4: One-Shot Chord Progression Preview in `LoopAudioEngine`

**Files:**
- Modify: `frontend/src/audio/engine.ts`
- Test: `frontend/src/audio/engine.test.ts`

**Interfaces:**
- Consumes: `buildChordPreviewNotes` from Task 3
- Produces:
  - `previewChords(chords: readonly string[], options: { bars: LoopBars; bpm: number; onBarChange?: (barIndex: number | null) => void; onComplete?: () => void }): Promise<boolean>` (returns `false` if no playable chords exist)
  - `stopPreview(): void` on `LoopAudioEngine`

- [ ] **Step 1: Write failing tests in `frontend/src/audio/engine.test.ts`**

Test:
- `previewChords` resumes `AudioContext`, preloads `electric_piano_1`, schedules chord notes across 4 (or mirrored 8) bars with rolled onsets, fires `onBarChange(0..3)` as bars advance, and fires `onBarChange(null)` + `onComplete()` at the end of the pass.
- `stopPreview()` (and `start()` / `stop()` / `dispose()`) stops the soundfont, clears scheduled timers, and cancels a pending `previewChords` if `stopPreview()` was called while soundfonts were still loading.
- Returns `false` cleanly when all bars are blank or unparseable.

- [ ] **Step 2: Run `engine.test.ts` to verify it fails**

Run: `npm run test -- src/audio/engine.test.ts` (in `frontend/`)
Expected: FAIL (`previewChords is not a function`).

- [ ] **Step 3: Implement `previewChords` and `stopPreview` in `frontend/src/audio/engine.ts`**

- Track `previewToken` (incremented on every `previewChords` and `stopPreview`), `previewTimerIds: number[]`.
- `previewChords`: parse via `buildChordPreviewNotes`, return `false` if none have notes; call `this.stop()` (which calls `this.stopPreview()`), resume `AudioContext`, preload `["electric_piano_1"]`, check `token === this.previewToken`, schedule each bar's rolled chord notes (`+0.015s` per voice, `3.85` beats duration, velocity `74..82`), schedule `onBarChange(barIndex)` timeouts per bar and final `onBarChange(null)` + `onComplete()` timeout after `bars * 4` beats.
- `stopPreview()`: increment `previewToken`, clear `previewTimerIds`, stop `electric_piano_1` soundfont if not main-playing (or `sf.stop()` inside `stop()`).

- [ ] **Step 4: Run `engine.test.ts` to verify pass**

Run: `npm run test -- src/audio/engine.test.ts` (in `frontend/`)
Expected: PASS.

---

### Task 5: `CHORDS` Row Preview Control, Active Bar Highlight, and `App.tsx` Wiring

**Files:**
- Modify: `frontend/src/components/ChannelRack.tsx`
- Modify: `frontend/src/App.tsx`
- Test: `frontend/src/components/ChannelRack.test.tsx`
- Test: `frontend/src/App.test.tsx`

**Interfaces:**
- Consumes: `previewChords` and `stopPreview` from Task 4
- Produces:
  - Optional `isPreviewingChords?: boolean`, `previewChordBarIndex?: number | null`, `onToggleChordPreview?: () => void` on `ChannelRackProps`

- [ ] **Step 1: Write failing UI & integration tests**

- In `ChannelRack.test.tsx`: test `Preview chord progression` button inside the `CHORDS` label cell (disabled when `hasChords` is false, enabled when chords exist, flips to `Stop chord preview` when `isPreviewingChords` is true, highlights active bar cell when `previewChordBarIndex` is set).
- In `App.test.tsx`: test clicking `Preview chord progression` triggers `engineMocks.previewChords`, flips to `Stop chord preview`, stops when clicked again or when main `Play` / `New Loop` / arrangement load runs.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm run test -- src/components/ChannelRack.test.tsx src/App.test.tsx` (in `frontend/`)
Expected: FAIL.

- [ ] **Step 3: Implement `ChannelRack.tsx` preview button/highlight and `App.tsx` wiring**

- In `ChannelRack.tsx`: make the `CHORDS` label cell `justify-between` with `"CHORDS"` and a compact `Play`/`Square` icon button (`aria-label={isPreviewingChords ? "Stop chord preview" : "Preview chord progression"}`, `disabled={!isPreviewingChords && !hasChords}`), and apply `border-[var(--mc-orange)] ring-1 ring-[var(--mc-orange)]/40` to the active chord `<input>` when `previewChordBarIndex === idx`.
- In `App.tsx`: manage `isPreviewingChords` and `previewChordBarIndex`, wire `handleToggleChordPreview` to `engine.previewChords` / `engine.stopPreview` (stopping main playback first if `isPlaying`), and stop chord preview in `handlePlay`, `handleResetLoop`, `handleLoadArrangement`, and when all chords are cleared (`store.setChords([])`).

- [ ] **Step 4: Run full project checks (`uv run scripts/check.py`)**

Run:
- `uv run scripts/check.py` (or backend `ruff` + `pyright` + `pytest` and frontend `test` + `typecheck` + `lint` + `build`)
Expected: All backend and frontend tests, typechecks, linters, and production build pass with 0 errors.
